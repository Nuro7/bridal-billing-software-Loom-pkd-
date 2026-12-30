import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { pool, withTransaction } from "../../shared/db/client.js";
import { isOwner, requireAuth, requireRole } from "../../shared/auth/index.js";
import { asyncHandler, getIdempotencyKey } from "../../shared/http/asyncHandler.js";
import { withIdempotency } from "../../shared/http/idempotency.js";
import { writeAudit } from "../../shared/audit/index.js";
import { enqueueOutboxEvent } from "../../shared/outbox/index.js";
import { BadRequestError } from "../../shared/errors/index.js";

export const inventoryRouter = Router();
inventoryRouter.use(requireAuth,requireRole("owner","counter"));

export async function applyStockMovement(
  client: import("../../shared/db/client.js").DbClient,
  input: {
    variantId?: string | null;
    materialId?: string | null;
    signedQty: number;
    unit: string;
    unitCostPaise?: number | null;
    movementType:
      | "opening_receipt"
      | "purchase_receipt"
      | "sale"
      | "sale_return"
      | "material_issue"
      | "adjustment";
    sourceKey: string;
    sourceId?: string | null;
    reason?: string;
    actorId: string;
  },
): Promise<{ movementId: string; newQty: number }> {
  if ((input.variantId ? 1 : 0) + (input.materialId ? 1 : 0) !== 1) {
    throw new BadRequestError("Exactly one of variantId or materialId is required");
  }

  if (input.variantId && !Number.isInteger(input.signedQty)) throw new BadRequestError("Dress quantities must be whole units");
  if (input.materialId) {
    const { rows } = await client.query("SELECT base_unit FROM materials WHERE id=$1", [input.materialId]);
    if (!rows[0] || rows[0].base_unit !== input.unit) throw new BadRequestError("Material unit must match its registered base unit");
  }
  // Ensure balance row exists and lock it for update
  if (input.variantId) {
    await client.query(
      `INSERT INTO stock_balances (variant_id, quantity) VALUES ($1, 0)
       ON CONFLICT (variant_id) DO NOTHING`,
      [input.variantId],
    );
    const { rows: bal } = await client.query<{ id: string; quantity: string }>(
      `SELECT id, quantity FROM stock_balances WHERE variant_id = $1 FOR UPDATE`,
      [input.variantId],
    );
    const current = Number(bal[0]!.quantity);
    const next = Number((current + input.signedQty).toFixed(4));
    if (next < 0) {
      throw new BadRequestError(`Insufficient stock (available: ${current}, requested: ${Math.abs(input.signedQty)})`);
    }
    const { rows: mv } = await client.query<{ id: string }>(
      `INSERT INTO stock_movements (
         variant_id, signed_qty, unit, unit_cost_paise, movement_type,
         source_key, source_id, reason, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING id`,
      [
        input.variantId,
        input.signedQty,
        input.unit,
        input.unitCostPaise ?? null,
        input.movementType,
        input.sourceKey,
        input.sourceId ?? null,
        input.reason ?? "",
        input.actorId,
      ],
    );
    await client.query(
      `UPDATE stock_balances SET quantity = $2, updated_at = now(), version = version + 1 WHERE id = $1`,
      [bal[0]!.id, next],
    );

    // Emit low-stock check event if crossing threshold
    const { rows: varRow } = await client.query<{ reorder_level_qty: string; sku: string }>(
      `SELECT reorder_level_qty, sku FROM variants WHERE id = $1`,
      [input.variantId],
    );
    if (varRow[0] && next <= Number(varRow[0].reorder_level_qty) && Number(varRow[0].reorder_level_qty) > 0) {
      await enqueueOutboxEvent(client, {
        eventKey: `stock_low:variant:${input.variantId}:${mv[0]!.id}`,
        eventType: "stock_low",
        sourceTable: "variants",
        sourceId: input.variantId,
        payload: { sku: varRow[0].sku, quantity: next, reorderLevel: Number(varRow[0].reorder_level_qty) },
      });
    }
    return { movementId: mv[0]!.id, newQty: next };
  }

  // Material movement
  await client.query(
    `INSERT INTO stock_balances (material_id, quantity) VALUES ($1, 0)
     ON CONFLICT (material_id) DO NOTHING`,
    [input.materialId],
  );
  const { rows: bal } = await client.query<{ id: string; quantity: string }>(
    `SELECT id, quantity FROM stock_balances WHERE material_id = $1 FOR UPDATE`,
    [input.materialId],
  );
  const current = Number(bal[0]!.quantity);
  const next = Number((current + input.signedQty).toFixed(4));
  if (next < 0) {
    throw new BadRequestError(`Insufficient material stock (available: ${current}, requested: ${Math.abs(input.signedQty)})`);
  }
  const { rows: mv } = await client.query<{ id: string }>(
    `INSERT INTO stock_movements (
       material_id, signed_qty, unit, unit_cost_paise, movement_type,
       source_key, source_id, reason, created_by
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     RETURNING id`,
    [
      input.materialId,
      input.signedQty,
      input.unit,
      input.unitCostPaise ?? null,
      input.movementType,
      input.sourceKey,
      input.sourceId ?? null,
      input.reason ?? "",
      input.actorId,
    ],
  );
  await client.query(
    `UPDATE stock_balances SET quantity = $2, updated_at = now(), version = version + 1 WHERE id = $1`,
    [bal[0]!.id, next],
  );

  const { rows: matRow } = await client.query<{ reorder_level_qty: string; material_code: string }>(
    `SELECT reorder_level_qty, material_code FROM materials WHERE id = $1`,
    [input.materialId],
  );
  if (matRow[0] && next <= Number(matRow[0].reorder_level_qty) && Number(matRow[0].reorder_level_qty) > 0) {
    await enqueueOutboxEvent(client, {
      eventKey: `stock_low:material:${input.materialId}:${mv[0]!.id}`,
      eventType: "stock_low",
      sourceTable: "materials",
      sourceId: input.materialId!,
      payload: { materialCode: matRow[0].material_code, quantity: next, reorderLevel: Number(matRow[0].reorder_level_qty) },
    });
  }
  return { movementId: mv[0]!.id, newQty: next };
}

inventoryRouter.get(
  "/balances",
  asyncHandler(async (_req, res) => {
    const [variants, materials] = await Promise.all([
      pool.query(
        `SELECT v.id, v.sku, v.size_label, v.colour_label, v.reorder_level_qty,
                COALESCE(v.sale_price_paise,p.default_sale_paise) AS sale_price_paise,
                COALESCE(v.rental_fee_paise,p.default_rental_paise) AS rental_fee_paise,
                p.can_sell,p.can_rent,
                p.id AS product_id, p.style_code, p.name AS product_name,
                COALESCE(sb.quantity, 0) AS quantity
         FROM variants v
         JOIN products p ON p.id = v.product_id
         LEFT JOIN stock_balances sb ON sb.variant_id = v.id
         ORDER BY p.name, v.sku`,
      ),
      pool.query(
        `SELECT m.id, m.material_code, m.name, m.base_unit, m.reorder_level_qty,
                COALESCE(sb.quantity, 0) AS quantity
         FROM materials m
         LEFT JOIN stock_balances sb ON sb.material_id = m.id
         ORDER BY m.name`,
      ),
    ]);
    res.json({ variants: variants.rows, materials: materials.rows });
  }),
);

inventoryRouter.get(
  "/movements",
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT sm.*, v.sku, m.material_code, s.full_name AS actor_name
       FROM stock_movements sm
       LEFT JOIN variants v ON v.id = sm.variant_id
       LEFT JOIN materials m ON m.id = sm.material_id
       JOIN staff s ON s.id = sm.created_by
       ORDER BY sm.occurred_at DESC
       LIMIT 200`,
    );
    res.json({ movements: isOwner(req)?rows:rows.map(({unit_cost_paise,...row})=>row) });
  }),
);

const openingStockSchema = z.object({
  variantId: z.string().uuid().optional(),
  materialId: z.string().uuid().optional(),
  quantity: z.number().positive(),
  unit: z.string().min(1).max(20).default("unit"),
  unitCostPaise: z.number().int().min(0).nullable().optional(),
  reason: z.string().max(300).default("Opening stock"),
});

inventoryRouter.post(
  "/opening-stock",
  requireRole("owner"),
  asyncHandler(async (req, res) => {
    const body = openingStockSchema.parse(req.body);
    const idempKey = getIdempotencyKey(req);
    const outcome = await withTransaction(async (client) =>
      withIdempotency(
        client,
        { scope: "inventory.opening_stock", key: idempKey, payload: body, actorId: req.staff!.id },
        async (actionId) => {
          const mv = await applyStockMovement(client, {
            variantId: body.variantId ?? null,
            materialId: body.materialId ?? null,
            signedQty: body.quantity,
            unit: body.unit,
            unitCostPaise: body.unitCostPaise ?? null,
            movementType: "opening_receipt",
            sourceKey: `opening:${actionId ?? crypto.randomUUID()}`,
            reason: body.reason,
            actorId: req.staff!.id,
          });
          await writeAudit(client, {
            actorId: req.staff!.id,
            module: "m04",
            action: "receive_opening_stock",
            sourceTable: "stock_movements",
            sourceId: mv.movementId,
            changes: body,
          });
          return { id: mv.movementId, ...mv };
        },
      ),
    );
    res.status(outcome.replayed ? 200 : 201).json(outcome);
  }),
);

const adjustSchema = z.object({
  variantId: z.string().uuid().optional(),
  materialId: z.string().uuid().optional(),
  signedQty: z.number().refine((v) => v !== 0, "Adjustment quantity must be non-zero"),
  unit: z.string().min(1).max(20).default("unit"),
  reason: z.string().min(3).max(300),
});

inventoryRouter.post(
  "/adjust",
  requireRole("owner"),
  asyncHandler(async (req, res) => {
    const body = adjustSchema.parse(req.body);
    const idempKey = getIdempotencyKey(req);
    const outcome = await withTransaction(async (client) =>
      withIdempotency(
        client,
        { scope: "inventory.adjust", key: idempKey, payload: body, actorId: req.staff!.id },
        async (actionId) => {
          const mv = await applyStockMovement(client, {
            variantId: body.variantId ?? null,
            materialId: body.materialId ?? null,
            signedQty: body.signedQty,
            unit: body.unit,
            movementType: "adjustment",
            sourceKey: `adjust:${actionId ?? crypto.randomUUID()}`,
            reason: body.reason,
            actorId: req.staff!.id,
          });
          await writeAudit(client, {
            actorId: req.staff!.id,
            module: "m04",
            action: "adjust_stock",
            sourceTable: "stock_movements",
            sourceId: mv.movementId,
            changes: body,
          });
          return { id: mv.movementId, ...mv };
        },
      ),
    );
    res.status(outcome.replayed ? 200 : 201).json(outcome);
  }),
);

inventoryRouter.get(
  "/pieces",
  asyncHandler(async (req, res) => {
    const owner = isOwner(req);
    const { rows } = await pool.query(
      `SELECT EXISTS(SELECT 1 FROM rentals active WHERE active.piece_id=rp.id AND active.status='picked_up') AS is_out,EXISTS(SELECT 1 FROM rentals active WHERE active.piece_id=rp.id AND active.status='picked_up' AND active.scheduled_return_at<now()) AS is_overdue, rp.id, rp.piece_code, rp.maintenance_state, rp.condition_notes, rp.accessories_json,
              v.id AS variant_id, v.sku, v.size_label, v.colour_label, COALESCE(v.rental_fee_paise,p.default_rental_paise) AS rental_fee_paise, COALESCE(v.deposit_paise,p.default_deposit_paise) AS deposit_paise,
              p.id AS product_id, p.style_code, p.name AS product_name,
              EXISTS (
                SELECT 1 FROM rentals r
                WHERE r.piece_id = rp.id AND r.status = 'picked_up'
              ) AS is_currently_out,
              (SELECT COUNT(*)::int FROM rental_piece_events rpe
               WHERE rpe.piece_id = rp.id AND rpe.event_type = 'handover'
                 AND NOT EXISTS (
                   SELECT 1 FROM rental_piece_events rev
                   WHERE rev.reverses_event_id = rpe.id AND rev.event_type = 'handover_reversal'
                 )
              ) AS times_rented
              ${
                owner
                  ? `, pa.allocated_cost_paise, pa.cost_completeness, pa.payment_allocation_status`
                  : ``
              }
       FROM rental_pieces rp
       JOIN variants v ON v.id = rp.variant_id
       JOIN products p ON p.id = v.product_id
       ${owner ? `LEFT JOIN piece_acquisitions pa ON pa.piece_id = rp.id` : ``}
       ORDER BY rp.piece_code ASC`,
    );
    res.json({ pieces: rows });
  }),
);

const registerPieceSchema = z.object({
  variantId: z.string().uuid(),
  pieceCode: z.string().min(1).max(60),
  conditionNotes: z.string().max(500).default("Good"),
  accessories: z.array(z.string()).default([]),
  acquisitionDate: z.string().optional(),
  allocatedCostPaise: z.number().int().min(0).nullable().optional(),
  costCompleteness: z.enum(["complete", "partial", "unknown"]).default("unknown"),
  paymentAllocationStatus: z
    .enum(["allocated", "partially_allocated", "unallocated", "unknown", "not_applicable"])
    .default("unknown"),
});

inventoryRouter.post(
  "/pieces",
  requireRole("owner"),
  asyncHandler(async (req, res) => {
    const body = registerPieceSchema.parse(req.body);
    const piece = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO rental_pieces (variant_id, piece_code, maintenance_state, condition_notes, accessories_json, created_by)
         VALUES ($1,$2,'available',$3,$4::jsonb,$5)
         RETURNING *`,
        [
          body.variantId,
          body.pieceCode.trim().toUpperCase(),
          body.conditionNotes,
          JSON.stringify(body.accessories),
          req.staff!.id,
        ],
      );
      const created = rows[0];
      await client.query(
        `INSERT INTO piece_acquisitions (
           piece_id, source_type, acquisition_date, allocated_cost_paise,
           cost_completeness, payment_allocation_status, created_by
         ) VALUES ($1, 'opening_stock', COALESCE($2::date, CURRENT_DATE), $3, $4, $5, $6)`,
        [
          created.id,
          body.acquisitionDate ?? null,
          body.allocatedCostPaise ?? null,
          body.costCompleteness,
          body.paymentAllocationStatus,
          req.staff!.id,
        ],
      );
      await client.query(
        `INSERT INTO rental_piece_events (piece_id, event_type, note, created_by)
         VALUES ($1, 'registered', 'Physical rental piece registered', $2)`,
        [created.id, req.staff!.id],
      );
      await writeAudit(client, {
        actorId: req.staff!.id,
        module: "m04",
        action: "register_rental_piece",
        sourceTable: "rental_pieces",
        sourceId: created.id,
        changes: { pieceCode: created.piece_code },
      });
      return created;
    });
    res.status(201).json({ piece });
  }),
);
