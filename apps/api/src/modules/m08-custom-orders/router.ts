import { priceWithConfiguredTax } from "../../shared/money/tax.js";
import { recordSourcePayment } from "../../shared/money/balances.js";
import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { CUSTOM_ORDER_ALLOWED_TRANSITIONS, CUSTOM_ORDER_STAGES } from "@boutique/shared";
import { pool, withTransaction } from "../../shared/db/client.js";
import { requireAuth, requireRole } from "../../shared/auth/index.js";
import { asyncHandler, getIdempotencyKey } from "../../shared/http/asyncHandler.js";
import { withIdempotency } from "../../shared/http/idempotency.js";
import { applyStockMovement } from "../m04-inventory/router.js";
import { createImmutableDocument, nextDocumentNumber } from "../../shared/money/documents.js";
import { writeAudit } from "../../shared/audit/index.js";
import { enqueueOutboxEvent } from "../../shared/outbox/index.js";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../../shared/errors/index.js";

export const customOrdersRouter = Router();
customOrdersRouter.use(requireAuth);

customOrdersRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const isTailor = req.staff!.role === "tailor";
    const { rows } = await pool.query(
      `SELECT co.id, co.order_number, co.stage, co.design_notes, co.trial_due_at, co.delivery_due_at,
              co.delivered_at, co.assigned_tailor_id, co.reference_file_id, co.customer_id, cu.full_name AS customer_name,
              s.full_name AS tailor_name,
              (SELECT json_agg(json_build_object('stage',h.to_stage,'note',h.note,'at',h.occurred_at) ORDER BY h.occurred_at) FROM order_stage_history h WHERE h.custom_order_id=co.id) AS history,
              (SELECT json_agg(json_build_object('name',m.name,'quantity',i.quantity,'unit',i.unit)) FROM material_issues i JOIN materials m ON m.id=i.material_id WHERE i.custom_order_id=co.id) AS materials_used,
              (SELECT json_agg(json_build_object('field_name', m.field_name, 'value_decimal', m.value_decimal, 'unit', m.unit))
               FROM order_measurements m WHERE m.custom_order_id = co.id) AS measurements
              ${
                !isTailor
                  ? `, co.estimate_paise, co.final_price_paise, co.payment_due_at,
                       COALESCE((SELECT SUM(c.amount_paise) FROM charges c WHERE c.custom_order_id = co.id), 0)::bigint AS charged_paise,
                       COALESCE((SELECT SUM(CASE WHEN cp.direction = 'receipt' THEN pa.amount_paise ELSE -pa.amount_paise END)
                                 FROM payment_allocations pa JOIN charges c ON c.id = pa.charge_id
                                 JOIN customer_payments cp ON cp.id = pa.customer_payment_id
                                 WHERE c.custom_order_id = co.id), 0)::bigint AS paid_paise`
                  : ``
              }
       FROM custom_orders co
       JOIN customers cu ON cu.id = co.customer_id
       LEFT JOIN staff s ON s.id = co.assigned_tailor_id
       WHERE ($1::boolean = FALSE OR co.assigned_tailor_id = $2)
       ORDER BY co.delivery_due_at ASC NULLS LAST, co.created_at DESC`,
      [isTailor, req.staff!.id],
    );
    res.json({ orders: rows });
  }),
);

const createCustomOrderSchema = z.object({
  customerId: z.string().uuid(),
  designNotes: z.string().max(1500).default(""),
  estimatePaise: z.number().int().min(0),
  advancePaise: z.number().int().min(0).default(0),
  paymentMethod: z.enum(["cash", "upi", "bank_other"]).default("cash"),
  paymentReference: z.string().max(120).default(""),
  referenceFileId: z.string().uuid().nullable().optional(),
  assignedTailorId: z.string().uuid().nullable().optional(),
  trialDueAt: z.string().datetime().nullable().optional(),
  deliveryDueAt: z.string().datetime().nullable().optional(),
  paymentDueAt: z.string().datetime().nullable().optional(),
  measurements: z
    .array(
      z.object({
        fieldName: z.string().min(1).max(60),
        value: z.number().min(0),
        unit: z.enum(["inch", "cm"]).default("inch"),
      }),
    )
    .default([]),
});

customOrdersRouter.post(
  "/",
  requireRole("owner", "counter"),
  asyncHandler(async (req, res) => {
    const body = createCustomOrderSchema.parse(req.body);
    if (body.trialDueAt && body.deliveryDueAt && new Date(body.trialDueAt) > new Date(body.deliveryDueAt)) {
      throw new BadRequestError("Trial date must be on or before delivery");
    }
    if (body.assignedTailorId) {
      const { rows } = await pool.query("SELECT id FROM staff WHERE id=$1 AND role='tailor' AND is_active", [body.assignedTailorId]);
      if (!rows[0]) throw new BadRequestError("Choose an active tailor");
    }
    if (body.referenceFileId) {
      const { rows } = await pool.query("SELECT id FROM files WHERE id=$1 AND access_policy <> 'owner_only'", [body.referenceFileId]);
      if (!rows[0]) throw new BadRequestError("Choose an accessible reference image");
    }
    const idempKey = getIdempotencyKey(req);

    const outcome = await withTransaction(async (client) =>
      withIdempotency(
        client,
        { scope: "custom_orders.create", key: idempKey, payload: body, actorId: req.staff!.id },
        async (actionRequestId) => {
          const priced=await priceWithConfiguredTax(client,body.estimatePaise);
          if(body.advancePaise>priced.totalPaise)throw new BadRequestError("Advance exceeds the bill total");
          const orderNumber = await nextDocumentNumber(client, "custom_order");
          const { rows } = await client.query<{ id: string }>(
            `INSERT INTO custom_orders (
               order_number, customer_id, design_notes, stage, estimate_paise, final_price_paise,
               assigned_tailor_id, trial_due_at, delivery_due_at, payment_due_at, created_by
             ) VALUES ($1,$2,$3,'confirmed',$4,$4,$5,$6,$7,$8,$9)
             RETURNING id`,
            [
              orderNumber,
              body.customerId,
              body.designNotes,
              body.estimatePaise,
              body.assignedTailorId ?? null,
              body.trialDueAt ?? null,
              body.deliveryDueAt ?? null,
              body.paymentDueAt ?? body.deliveryDueAt ?? null,
              req.staff!.id,
            ],
          );
          const orderId = rows[0]!.id;
          await client.query("UPDATE custom_orders SET final_price_paise=$2,tax_paise=$3 WHERE id=$1",[orderId,priced.totalPaise,priced.taxPaise]);
          if(priced.taxPaise>0)await client.query("INSERT INTO charges(customer_id,custom_order_id,charge_category,amount_paise,description,created_by) VALUES($1,$2,'tax',$3,'Configured tailoring tax',$4)",[body.customerId,orderId,priced.taxPaise,req.staff!.id]);
          if (body.referenceFileId) await client.query("UPDATE custom_orders SET reference_file_id=$2 WHERE id=$1", [orderId,body.referenceFileId]);

          for (const m of body.measurements) {
            await client.query(
              `INSERT INTO order_measurements (custom_order_id, field_name, value_decimal, unit)
               VALUES ($1,$2,$3,$4)`,
              [orderId, m.fieldName.trim(), m.value, m.unit],
            );
          }

          await client.query(
            `INSERT INTO order_stage_history (custom_order_id, from_stage, to_stage, note, created_by)
             VALUES ($1,NULL,'confirmed','Order created',$2)`,
            [orderId, req.staff!.id],
          );

          const { rows: charge } = await client.query<{ id: string }>(
            `INSERT INTO charges (customer_id, custom_order_id, charge_category, amount_paise, description, created_by)
             VALUES ($1,$2,'custom_order',$3,$4,$5)
             RETURNING id`,
            [body.customerId, orderId, priced.basePaise, `Custom order ${orderNumber}`, req.staff!.id],
          );

          if(body.advancePaise>0)await recordSourcePayment(client,{source:"custom_order_id",sourceId:orderId,customerId:body.customerId,
            amountPaise:body.advancePaise,method:body.paymentMethod,reference:body.paymentReference||`Advance ${orderNumber}`,actorId:req.staff!.id,actionId:actionRequestId});

          const doc = await createImmutableDocument(client, {
            documentType: "custom_order_receipt",
            customerId: body.customerId,
            sourceId: orderId,
            lines: [{ description: `Custom tailoring ${orderNumber}`, estimatePaise: body.estimatePaise }],
            totals: {
              estimatePaise: body.estimatePaise,
              advancePaise: body.advancePaise,
              duePaise: priced.totalPaise-body.advancePaise,totalPaise:priced.totalPaise,taxPaise:priced.taxPaise,
            },
            createdBy: req.staff!.id,
          });

          await enqueueOutboxEvent(client, {
            eventKey: `custom_order_created:${orderId}:v1`,
            eventType: "custom_order_created",
            sourceTable: "custom_orders",
            sourceId: orderId,
            payload: { orderNumber, trialDueAt: body.trialDueAt, deliveryDueAt: body.deliveryDueAt },
          });

          await writeAudit(client, {
            actorId: req.staff!.id,
            module: "m08",
            action: "create_custom_order",
            sourceTable: "custom_orders",
            sourceId: orderId,
            changes: { orderNumber, estimatePaise: body.estimatePaise },
          });

          return { id: orderId, orderNumber, documentId: doc.id, documentNumber: doc.documentNumber };
        },
      ),
    );

    res.status(outcome.replayed ? 200 : 201).json(outcome);
  }),
);

customOrdersRouter.post(
  "/:id/stage",
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        toStage: z.enum(CUSTOM_ORDER_STAGES),
        note: z.string().max(500).default(""),
      })
      .parse(req.body);

    const updated = await withTransaction(async (client) => {
      const { rows } = await client.query(`SELECT * FROM custom_orders WHERE id = $1 FOR UPDATE`, [
        req.params.id,
      ]);
      const order = rows[0];
      if (!order) throw new NotFoundError("Custom order not found");

      if (req.staff!.role === "tailor") {
        if (order.assigned_tailor_id !== req.staff!.id) {
          throw new ForbiddenError("You can only update orders assigned to you");
        }
        if (["ready", "delivered", "cancelled"].includes(body.toStage)) {
          throw new ForbiddenError("Tailor cannot mark an order ready, delivered, or cancelled");
        }
      }

      if (["delivered", "cancelled"].includes(body.toStage)) {
        throw new BadRequestError("Use the dedicated delivery or cancellation action to settle the order");
      }

      const allowed = CUSTOM_ORDER_ALLOWED_TRANSITIONS[order.stage as keyof typeof CUSTOM_ORDER_ALLOWED_TRANSITIONS];
      if (!allowed.includes(body.toStage)) {
        throw new ConflictError(`Cannot transition order from '${order.stage}' to '${body.toStage}'`);
      }

      const { rows: upd } = await client.query(
        `UPDATE custom_orders SET stage = $2, updated_at = now(), version = version + 1 WHERE id = $1 RETURNING *`,
        [order.id, body.toStage],
      );
      await client.query(
        `INSERT INTO order_stage_history (custom_order_id, from_stage, to_stage, note, created_by)
         VALUES ($1,$2,$3,$4,$5)`,
        [order.id, order.stage, body.toStage, body.note, req.staff!.id],
      );
      await writeAudit(client, {
        actorId: req.staff!.id,
        module: "m08",
        action: "change_stage",
        sourceTable: "custom_orders",
        sourceId: order.id,
        changes: { from: order.stage, to: body.toStage },
      });
      return upd[0];
    });
    res.json({ order: req.staff!.role === "tailor" ? { id: updated.id, order_number: updated.order_number, stage: updated.stage } : updated });
  }),
);

customOrdersRouter.post(
  "/:id/materials",
  requireRole("owner", "counter"),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        materialId: z.string().uuid(),
        quantity: z.number().positive(),
        unit: z.string().min(1).max(20).default("metre"),
      })
      .parse(req.body);
    const idempKey = getIdempotencyKey(req);

    const outcome = await withTransaction(async (client) =>
      withIdempotency(
        client,
        { scope: "custom_orders.issue_material", key: idempKey, payload: { id: req.params.id, ...body }, actorId: req.staff!.id },
        async (actionId) => {
          const { rows: order } = await client.query("SELECT stage FROM custom_orders WHERE id=$1 FOR UPDATE", [req.params.id]);
          if (!order[0]) throw new NotFoundError("Custom order not found");
          if (["delivered","cancelled"].includes(order[0].stage)) throw new ConflictError("Cannot issue materials to a closed order");
          const mv = await applyStockMovement(client, {
            materialId: body.materialId,
            signedQty: -body.quantity,
            unit: body.unit,
            movementType: "material_issue",
            sourceKey: `mat_issue:${actionId ?? crypto.randomUUID()}`,
            sourceId: String(req.params.id),
            reason: "Issued to custom order",
            actorId: req.staff!.id,
          });
          const { rows } = await client.query<{ id: string }>(
            `INSERT INTO material_issues (custom_order_id, material_id, quantity, unit, stock_movement_id, created_by)
             VALUES ($1,$2,$3,$4,$5,$6)
             RETURNING id`,
            [req.params.id, body.materialId, body.quantity, body.unit, mv.movementId, req.staff!.id],
          );
          return { id: rows[0]!.id, stockMovementId: mv.movementId, remainingQty: mv.newQty };
        },
      ),
    );
    res.status(outcome.replayed ? 200 : 201).json(outcome);
  }),
);

customOrdersRouter.post(
  "/:id/deliver",
  requireRole("owner", "counter"),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        collectNowPaise: z.number().int().min(0).default(0),
        paymentMethod: z.enum(["cash", "upi", "bank_other"]).default("cash"),
        paymentReference: z.string().max(120).default(""),
      })
      .parse(req.body);
    const idempKey = getIdempotencyKey(req);

    const outcome = await withTransaction(async (client) =>
      withIdempotency(
        client,
        { scope: "custom_orders.deliver", key: idempKey, payload: { id: req.params.id, ...body }, actorId: req.staff!.id },
        async (actionRequestId) => {
          const { rows } = await client.query(`SELECT * FROM custom_orders WHERE id = $1 FOR UPDATE`, [
            req.params.id,
          ]);
          const order = rows[0];
          if (!order) throw new NotFoundError("Custom order not found");
          if (order.stage !== "ready") {
            throw new ConflictError(`Order must be 'ready' before delivery (current: '${order.stage}')`);
          }

          const source=(await client.query("SELECT * FROM source_balances WHERE custom_order_id=$1",[order.id])).rows[0];
          if(!source)throw new ConflictError("Order charge is missing");
          const alreadyPaid=Number(source.settled_paise);
          const remaining=Number(source.due_paise);
          const finalTotal=Number(source.charged_paise);
          if(body.collectNowPaise!==remaining)throw new BadRequestError(`Collect the remaining balance (${remaining} paise) before delivery`);
          if(body.collectNowPaise>0)await recordSourcePayment(client,{source:"custom_order_id",sourceId:order.id,customerId:order.customer_id,
            amountPaise:body.collectNowPaise,method:body.paymentMethod,reference:body.paymentReference||`Delivery ${order.order_number}`,actorId:req.staff!.id,actionId:actionRequestId});

          await client.query(
            `UPDATE custom_orders SET stage = 'delivered', delivered_at = now(), updated_at = now(), version = version + 1
             WHERE id = $1`,
            [order.id],
          );
          await client.query(
            `INSERT INTO order_stage_history (custom_order_id, from_stage, to_stage, note, created_by)
             VALUES ($1,'ready','delivered','Delivered to customer',$2)`,
            [order.id, req.staff!.id],
          );

          const doc = await createImmutableDocument(client, {
            documentType: "custom_final_invoice",
            customerId: order.customer_id,
            sourceId: order.id,
            lines: [{ description: `Custom order ${order.order_number}`, totalPaise: finalTotal }],
            totals: {
              totalPaise: finalTotal,
              priorAdvancePaise: alreadyPaid,
              collectedAtDeliveryPaise: body.collectNowPaise,
              duePaise: remaining - body.collectNowPaise,
            },
            createdBy: req.staff!.id,
          });

          await enqueueOutboxEvent(client, {
            eventKey: `custom_order_delivered:${order.id}:v${order.schedule_revision}`,
            eventType: "custom_order_delivered",
            sourceTable: "custom_orders",
            sourceId: order.id,
            sourceRevision: Number(order.schedule_revision),
          });

          return {
            id: order.id,
            stage: "delivered",
            documentId: doc.id,
            documentNumber: doc.documentNumber,
            duePaise: remaining - body.collectNowPaise,
          };
        },
      ),
    );

    res.json(outcome);
  }),
);
