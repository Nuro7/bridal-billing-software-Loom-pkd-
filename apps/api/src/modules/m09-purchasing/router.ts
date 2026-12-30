import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { pool, withTransaction } from "../../shared/db/client.js";
import { requireAuth, requireRole } from "../../shared/auth/index.js";
import { asyncHandler, getIdempotencyKey } from "../../shared/http/asyncHandler.js";
import { withIdempotency } from "../../shared/http/idempotency.js";
import { applyStockMovement } from "../m04-inventory/router.js";
import { writeAudit } from "../../shared/audit/index.js";
import { BadRequestError, NotFoundError } from "../../shared/errors/index.js";

export const purchasingRouter = Router();
purchasingRouter.use(requireAuth, requireRole("owner"));

purchasingRouter.get(
  "/suppliers",
  asyncHandler(async (_req, res) => {
    const { rows } = await pool.query(
      `WITH purch AS (
         SELECT supplier_id, COALESCE(SUM(total_paise), 0)::bigint AS total_billed_paise
         FROM purchases WHERE status = 'confirmed' GROUP BY supplier_id
       ),
       paid AS (
         SELECT p.supplier_id, COALESCE(SUM(sa.amount_paise), 0)::bigint AS total_paid_paise
         FROM supplier_allocations sa
         JOIN purchases p ON p.id = sa.purchase_id
         GROUP BY p.supplier_id
       )
       SELECT s.*,
              COALESCE(purch.total_billed_paise, 0)::bigint AS total_billed_paise,
              COALESCE(paid.total_paid_paise, 0)::bigint AS total_paid_paise,
              GREATEST(COALESCE(purch.total_billed_paise, 0) - COALESCE(paid.total_paid_paise, 0), 0)::bigint AS balance_due_paise
       FROM suppliers s
       LEFT JOIN purch ON purch.supplier_id = s.id
       LEFT JOIN paid ON paid.supplier_id = s.id
       ORDER BY s.name ASC`,
    );
    res.json({ suppliers: rows });
  }),
);

purchasingRouter.post(
  "/suppliers",
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        name: z.string().min(1).max(160),
        phone: z.string().max(40).default(""),
        address: z.string().max(400).default(""),
        notes: z.string().max(500).default(""),
      })
      .parse(req.body);
    const { rows } = await pool.query(
      `INSERT INTO suppliers (name, phone, address, notes, created_by)
       VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [body.name.trim(), body.phone, body.address, body.notes, req.staff!.id],
    );
    res.status(201).json({ supplier: rows[0] });
  }),
);

purchasingRouter.get(
  "/purchases",
  asyncHandler(async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT p.*, s.name AS supplier_name,
              COALESCE((SELECT SUM(sa.amount_paise) FROM supplier_allocations sa WHERE sa.purchase_id = p.id), 0)::bigint AS paid_paise,
              GREATEST(p.total_paise - COALESCE((SELECT SUM(sa.amount_paise) FROM supplier_allocations sa WHERE sa.purchase_id = p.id), 0), 0)::bigint AS due_paise
       FROM purchases p
       JOIN suppliers s ON s.id = p.supplier_id
       ORDER BY p.invoice_date DESC, p.created_at DESC
       LIMIT 100`,
    );
    res.json({ purchases: rows });
  }),
);

const receivePurchaseSchema = z.object({
  supplierId: z.string().uuid(),
  invoiceNumber: z.string().min(1).max(80),
  invoiceDate: z.string().min(10).max(10),
  extraChargesPaise: z.number().int().min(0).default(0),
  taxPaise: z.number().int().min(0).default(0),
  paidNowPaise: z.number().int().min(0).default(0),
  paymentMethod: z.enum(["cash", "upi", "bank_other"]).default("bank_other"),
  paymentReference: z.string().max(120).default(""),
  paymentDueAt: z.string().datetime().nullable().optional(),
  lines: z
    .array(
      z.object({
        stockType: z.enum(["retail","material","rental","untracked"]).optional(),
        pieceCodes: z.array(z.string().trim().min(1).max(60)).default([]),
        variantId: z.string().uuid().optional(),
        materialId: z.string().uuid().optional(),
        description: z.string().min(1).max(200),
        quantity: z.number().positive(),
        unit: z.string().min(1).max(20).default("unit"),
        unitCostPaise: z.number().int().min(0),
        allocatedAcqChargesPaise: z.number().int().min(0).default(0),
      }),
    )
    .min(1),
});

purchasingRouter.post(
  "/purchases",
  asyncHandler(async (req, res) => {
    const body = receivePurchaseSchema.parse(req.body);
    const allocatedExtra=body.lines.reduce((s,l)=>s+l.allocatedAcqChargesPaise,0);
    if(allocatedExtra>body.extraChargesPaise)throw new BadRequestError("Allocated acquisition charges exceed the invoice's extra charges");
    for(const line of body.lines){
      if(line.variantId&&line.materialId)throw new BadRequestError("A purchase line cannot be retail and material stock simultaneously");
      if(line.stockType==="material"&&!line.materialId)throw new BadRequestError("Choose a material");
      if(["retail","rental"].includes(line.stockType??"")&&!line.variantId)throw new BadRequestError("Choose a product variant");
      if(line.stockType==="rental"&&(!Number.isInteger(line.quantity)||line.pieceCodes.length!==line.quantity||new Set(line.pieceCodes.map(s=>s.toUpperCase())).size!==line.pieceCodes.length))throw new BadRequestError("Provide one unique dress code per received rental piece");
    }
    const idempKey = getIdempotencyKey(req);

    const outcome = await withTransaction(async (client) =>
      withIdempotency(
        client,
        { scope: "purchasing.receive", key: idempKey, payload: body, actorId: req.staff!.id },
        async () => {
          const subtotalPaise = body.lines.reduce(
            (acc, l) => acc + Math.round(l.unitCostPaise * l.quantity),
            0,
          );
          const totalPaise = subtotalPaise + body.extraChargesPaise + body.taxPaise;
          if (body.paidNowPaise > totalPaise) {
            throw new BadRequestError("Paid-now amount cannot exceed purchase total");
          }

          const { rows: pRows } = await client.query<{ id: string }>(
            `INSERT INTO purchases (
               supplier_id, invoice_number, invoice_date, subtotal_paise, extra_charges_paise,
               tax_paise, total_paise, payment_due_at, status, created_by
             ) VALUES ($1,$2,$3::date,$4,$5,$6,$7,$8,'confirmed',$9)
             RETURNING id`,
            [
              body.supplierId,
              body.invoiceNumber.trim(),
              body.invoiceDate,
              subtotalPaise,
              body.extraChargesPaise,
              body.taxPaise,
              totalPaise,
              body.paymentDueAt ?? null,
              req.staff!.id,
            ],
          );
          const purchaseId = pRows[0]!.id;

          for (const line of body.lines) {
            const lineTotal = Math.round(line.unitCostPaise * line.quantity) + line.allocatedAcqChargesPaise;
            const { rows: lineRow } = await client.query<{ id: string }>(
              `INSERT INTO purchase_lines (
                 purchase_id, variant_id, material_id, description, quantity, unit,
                 unit_cost_paise, allocated_acq_charges_paise, line_total_paise
               ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
               RETURNING id`,
              [
                purchaseId,
                line.variantId ?? null,
                line.materialId ?? null,
                line.description,
                line.quantity,
                line.unit,
                line.unitCostPaise,
                line.allocatedAcqChargesPaise,
                lineTotal,
              ],
            );

            if(line.stockType==="rental"){
              for(let i=0;i<line.pieceCodes.length;i++){
                const cost=line.unitCostPaise+Math.floor(line.allocatedAcqChargesPaise/line.quantity)+(i<line.allocatedAcqChargesPaise%line.quantity?1:0);
                const piece=(await client.query("INSERT INTO rental_pieces(variant_id,piece_code,created_by) VALUES($1,$2,$3) RETURNING id",[line.variantId,line.pieceCodes[i]!.toUpperCase(),req.staff!.id])).rows[0].id;
                await client.query("INSERT INTO piece_acquisitions(piece_id,source_type,purchase_line_id,acquisition_date,allocated_cost_paise,cost_completeness,payment_allocation_status,created_by) VALUES($1,'purchase_line',$2,$3,$4,'complete','unallocated',$5)",[piece,lineRow[0]!.id,body.invoiceDate,cost,req.staff!.id]);
                await client.query("INSERT INTO rental_piece_events(piece_id,event_type,note,created_by) VALUES($1,'registered',$2,$3)",[piece,`Received on ${body.invoiceNumber}`,req.staff!.id]);
              }
            } else if (line.stockType!=="untracked" && (line.variantId || line.materialId)) {
              await applyStockMovement(client, {
                variantId: line.variantId ?? null,
                materialId: line.materialId ?? null,
                signedQty: line.quantity,
                unit: line.unit,
                unitCostPaise: line.unitCostPaise,
                movementType: "purchase_receipt",
                sourceKey: `purchase:${purchaseId}:line:${lineRow[0]!.id}`,
                sourceId: purchaseId,
                reason: `Supplier invoice ${body.invoiceNumber}`,
                actorId: req.staff!.id,
              });
            }
          }

          if (body.paidNowPaise > 0) {
            const { rows: pay } = await client.query<{ id: string }>(
              `INSERT INTO supplier_payments (supplier_id, method, reference_text, amount_paise, created_by)
               VALUES ($1,$2,$3,$4,$5) RETURNING id`,
              [
                body.supplierId,
                body.paymentMethod,
                body.paymentReference || `Invoice ${body.invoiceNumber}`,
                body.paidNowPaise,
                req.staff!.id,
              ],
            );
            await client.query(
              `INSERT INTO supplier_allocations (supplier_payment_id, purchase_id, amount_paise, created_by)
               VALUES ($1,$2,$3,$4)`,
              [pay[0]!.id, purchaseId, body.paidNowPaise, req.staff!.id],
            );
          }

          await writeAudit(client, {
            actorId: req.staff!.id,
            module: "m09",
            action: "receive_purchase",
            sourceTable: "purchases",
            sourceId: purchaseId,
            changes: { invoiceNumber: body.invoiceNumber, totalPaise, paidNowPaise: body.paidNowPaise },
          });

          return {
            id: purchaseId,
            totalPaise,
            paidNowPaise: body.paidNowPaise,
            supplierDuePaise: totalPaise - body.paidNowPaise,
          };
        },
      ),
    );
    res.status(outcome.replayed ? 200 : 201).json(outcome);
  }),
);

purchasingRouter.post(
  "/allocate-payment-to-piece",
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        supplierAllocationId: z.string().uuid(),
        pieceAcquisitionId: z.string().uuid(),
        amountPaise: z.number().int().positive(),
        allocationBasis: z.string().min(2).max(200),
      })
      .parse(req.body);

    const outcome = await withTransaction(client => withIdempotency(client, {scope:"purchase.allocate",key:getIdempotencyKey(req),payload:body,actorId:req.staff!.id}, async () => {
      const { rows: sa } = await client.query<{ amount_paise: string; purchase_id: string }>(
        `SELECT amount_paise, purchase_id FROM supplier_allocations WHERE id = $1 FOR UPDATE`,
        [body.supplierAllocationId],
      );
      if (!sa[0]) throw new NotFoundError("Supplier allocation not found");

      const { rows: pa } = await client.query<{ id: string; allocated_cost_paise: string | null }>(
        `SELECT id, allocated_cost_paise FROM piece_acquisitions WHERE id = $1 FOR UPDATE`,
        [body.pieceAcquisitionId],
      );
      if (!pa[0]) throw new NotFoundError("Piece acquisition record not found");
      const matching=(await client.query("SELECT 1 FROM piece_acquisitions a JOIN purchase_lines l ON l.id=a.purchase_line_id WHERE a.id=$1 AND l.purchase_id=$2",[body.pieceAcquisitionId,sa[0].purchase_id])).rows[0];
      if(!matching)throw new BadRequestError("The dress must belong to the same supplier invoice as this payment allocation");

      const { rows: usedOnSa } = await client.query<{ used: string }>(
        `SELECT COALESCE(SUM(amount_paise), 0)::bigint AS used
         FROM piece_purchase_payment_allocations WHERE supplier_allocation_id = $1`,
        [body.supplierAllocationId],
      );
      const remainingSa = Number(sa[0].amount_paise) - Number(usedOnSa[0]!.used);
      if (body.amountPaise > remainingSa) {
        throw new BadRequestError(`Amount exceeds remaining supplier allocation (${remainingSa} paise)`);
      }

      const { rows: usedOnAcq } = await client.query<{ used: string }>(
        `SELECT COALESCE(SUM(amount_paise), 0)::bigint AS used
         FROM piece_purchase_payment_allocations WHERE piece_acquisition_id = $1`,
        [body.pieceAcquisitionId],
      );
      const newAcqPaid = Number(usedOnAcq[0]!.used) + body.amountPaise;
      const acqCost = pa[0].allocated_cost_paise === null ? null : Number(pa[0].allocated_cost_paise);
      if (acqCost !== null && newAcqPaid > acqCost) {
        throw new BadRequestError(`Allocated payment exceeds piece acquisition cost (${acqCost} paise)`);
      }

      const { rows: created } = await client.query(
        `INSERT INTO piece_purchase_payment_allocations (
           supplier_allocation_id, piece_acquisition_id, amount_paise, allocation_basis, created_by
         ) VALUES ($1,$2,$3,$4,$5)
         RETURNING *`,
        [
          body.supplierAllocationId,
          body.pieceAcquisitionId,
          body.amountPaise,
          body.allocationBasis,
          req.staff!.id,
        ],
      );

      const nextStatus =
        acqCost !== null && newAcqPaid >= acqCost ? "allocated" : "partially_allocated";
      await client.query(
        `UPDATE piece_acquisitions SET payment_allocation_status = $2, updated_at = now(), version = version + 1 WHERE id = $1`,
        [body.pieceAcquisitionId, nextStatus],
      );

      return { id: crypto.randomUUID(), value: created[0] };
    }));
    res.status(outcome.replayed?200:201).json({ allocation: outcome.result.value });
  }),
);
