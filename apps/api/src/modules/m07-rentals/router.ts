import { Router } from "express";
import { z } from "zod";
import { priceWithConfiguredTax } from "../../shared/money/tax.js";
import { recordSourcePayment, lockedChargeBalance } from "../../shared/money/balances.js";
import { addHours } from "@boutique/shared";
import { pool, withTransaction } from "../../shared/db/client.js";
import { requireAuth, requireRole } from "../../shared/auth/index.js";
import { asyncHandler, getIdempotencyKey } from "../../shared/http/asyncHandler.js";
import { withIdempotency } from "../../shared/http/idempotency.js";
import { createImmutableDocument, nextDocumentNumber } from "../../shared/money/documents.js";
import { writeAudit } from "../../shared/audit/index.js";
import { enqueueOutboxEvent } from "../../shared/outbox/index.js";
import { BadRequestError, ConflictError, NotFoundError } from "../../shared/errors/index.js";

export const rentalsRouter = Router();
rentalsRouter.use(requireAuth);

rentalsRouter.get(
  "/",
  requireRole("owner", "counter"),
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === "string" ? req.query.status : "";
    const { rows } = await pool.query(
      `WITH fee_charges AS (
         SELECT rental_id,
                COALESCE(SUM(CASE WHEN charge_category IN ('rental_fee','credit_reversal') THEN amount_paise ELSE 0 END), 0)::bigint AS net_fee_paise,
                COALESCE(SUM(CASE WHEN charge_category IN ('rental_extra_damage','rental_extra_late') THEN amount_paise ELSE 0 END), 0)::bigint AS extra_charges_paise
         FROM charges WHERE rental_id IS NOT NULL GROUP BY rental_id
       ),
       fee_paid AS (
         SELECT c.rental_id,
                COALESCE(SUM(CASE WHEN cp.direction = 'receipt' THEN pa.amount_paise ELSE -pa.amount_paise END), 0)::bigint AS paid_paise
         FROM payment_allocations pa
         JOIN charges c ON c.id = pa.charge_id
         JOIN customer_payments cp ON cp.id = pa.customer_payment_id
         WHERE c.rental_id IS NOT NULL GROUP BY c.rental_id
       ),
       dep AS (
         SELECT rental_id,
                COALESCE(SUM(CASE WHEN entry_type = 'receipt' THEN amount_paise ELSE -amount_paise END), 0)::bigint AS deposit_held_paise
         FROM deposit_entries GROUP BY rental_id
       )
       SELECT r.*, cu.full_name AS customer_name, cu.phone_raw AS customer_phone,
              rp.piece_code, rp.maintenance_state, p.name AS product_name,
              COALESCE(fc.net_fee_paise, 0)::bigint AS net_fee_paise,
              COALESCE(fc.extra_charges_paise, 0)::bigint AS extra_charges_paise,
              COALESCE(sb.settled_paise, 0)::bigint AS total_paid_paise,
              COALESCE(sb.due_paise, 0)::bigint AS customer_due_paise,
              COALESCE(dep.deposit_held_paise, 0)::bigint AS deposit_held_paise
       FROM rentals r
       JOIN customers cu ON cu.id = r.customer_id
       JOIN rental_pieces rp ON rp.id = r.piece_id
       JOIN variants v ON v.id = rp.variant_id
       JOIN products p ON p.id = v.product_id
       LEFT JOIN fee_charges fc ON fc.rental_id = r.id
       LEFT JOIN fee_paid fp ON fp.rental_id = r.id
       LEFT JOIN source_balances sb ON sb.rental_id=r.id
       LEFT JOIN dep ON dep.rental_id = r.id
       WHERE ($1 = '' OR r.status = $1)
       ORDER BY r.scheduled_pickup_at DESC
       LIMIT 200`,
      [status],
    );
    res.json({ rentals: rows });
  }),
);

rentalsRouter.get(
  "/availability",
  requireRole("owner", "counter"),
  asyncHandler(async (req, res) => {
    const pieceId = typeof req.query.pieceId === "string" ? req.query.pieceId : "";
    const pickup = typeof req.query.pickup === "string" ? new Date(req.query.pickup) : null;
    const ret = typeof req.query.return === "string" ? new Date(req.query.return) : null;
    if (!pieceId || !pickup || !ret || Number.isNaN(pickup.getTime()) || Number.isNaN(ret.getTime())) {
      throw new BadRequestError("pieceId, pickup and return ISO timestamps are required");
    }

    const { rows: settings } = await pool.query<{ rental_cleaning_buffer_hours: number }>(
      "SELECT rental_cleaning_buffer_hours FROM business_settings WHERE id = 1",
    );
    const bufferHours = settings[0]?.rental_cleaning_buffer_hours ?? 24;
    if (ret <= pickup) throw new BadRequestError("Return must be after pickup");
    const blockedUntil = addHours(ret, bufferHours);

    const { rows: piece } = await pool.query<{ maintenance_state: string }>(
      "SELECT maintenance_state FROM rental_pieces WHERE id = $1",
      [pieceId],
    );
    if (!piece[0]) throw new NotFoundError("Rental piece not found");

    const { rows: conflicts } = await pool.query(
      `SELECT id, booking_number, status, scheduled_pickup_at, scheduled_return_at, blocked_until_at
       FROM rentals
       WHERE piece_id = $1
         AND status IN ('reserved', 'picked_up')
         AND tstzrange(scheduled_pickup_at, blocked_until_at, '[)') && tstzrange($2::timestamptz, $3::timestamptz, '[)')`,
      [pieceId, pickup.toISOString(), blockedUntil.toISOString()],
    );

    res.json({
      available: conflicts.length === 0 && piece[0].maintenance_state !== "retired",
      maintenanceState: piece[0].maintenance_state,
      cleaningBufferHours: bufferHours,
      blockedUntilAt: blockedUntil.toISOString(),
      conflicts,
    });
  }),
);

const reserveSchema = z.object({
  customerId: z.string().uuid(),
  pieceId: z.string().uuid(),
  scheduledPickupAt: z.string().datetime(),
  scheduledReturnAt: z.string().datetime(),
  agreedRentalFeePaise: z.number().int().min(0),
  advancePaise: z.number().int().min(0).default(0),
  depositPaise: z.number().int().min(0).default(0),
  paymentMethod: z.enum(["cash", "upi", "bank_other"]).default("cash"),
  paymentReference: z.string().max(120).default(""),
  paymentDueAt: z.string().datetime().nullable().optional(),
  notes: z.string().max(1000).default(""),
});

rentalsRouter.post(
  "/reserve",
  requireRole("owner", "counter"),
  asyncHandler(async (req, res) => {
    const body = reserveSchema.parse(req.body);
    const pickup = new Date(body.scheduledPickupAt);
    const ret = new Date(body.scheduledReturnAt);
    if (ret.getTime() <= pickup.getTime()) {
      throw new BadRequestError("Scheduled return must be after scheduled pickup");
    }
    const idempKey = getIdempotencyKey(req);

    const outcome = await withTransaction(async (client) =>
      withIdempotency(
        client,
        { scope: "rentals.reserve", key: idempKey, payload: body, actorId: req.staff!.id },
        async (actionRequestId) => {
          // Serialize reservation writes per physical piece
          const { rows: pieceRows } = await client.query<{
            id: string;
            piece_code: string;
            maintenance_state: string;
          }>(
            `SELECT id, piece_code, maintenance_state FROM rental_pieces WHERE id = $1 FOR UPDATE`,
            [body.pieceId],
          );
          const piece = pieceRows[0];
          if (!piece) throw new NotFoundError("Rental piece not found");
          const offer=(await client.query("SELECT p.can_rent,p.is_active FROM products p JOIN variants v ON v.product_id=p.id JOIN rental_pieces rp ON rp.variant_id=v.id WHERE rp.id=$1",[piece.id])).rows[0];
          if(!offer?.can_rent||!offer.is_active)throw new ConflictError("This style is not currently offered for rental");
          if (piece.maintenance_state === "retired") {
            throw new ConflictError(`Dress ${piece.piece_code} is retired and cannot be booked`);
          }

          const { rows: settings } = await client.query<{ rental_cleaning_buffer_hours: number }>(
            "SELECT rental_cleaning_buffer_hours FROM business_settings WHERE id = 1",
          );
          const bufferHours = settings[0]?.rental_cleaning_buffer_hours ?? 24;
          const blockedUntil = addHours(ret, bufferHours);

          const priced=await priceWithConfiguredTax(client,body.agreedRentalFeePaise);
          if(body.advancePaise>priced.totalPaise)throw new BadRequestError("Advance exceeds the tax-inclusive bill total");
          const bookingNumber = await nextDocumentNumber(client, "rental_booking");

          // DB GiST EXCLUDE constraint guarantees zero overlap even under concurrency
          const { rows: rentalRows } = await client.query<{ id: string }>(
            `INSERT INTO rentals (
               booking_number, customer_id, piece_id, status,
               scheduled_pickup_at, scheduled_return_at, cleaning_buffer_hours, blocked_until_at,
               agreed_rental_fee_paise, deposit_target_paise, payment_due_at, notes, created_by
             ) VALUES ($1,$2,$3,'reserved',$4,$5,$6,$7,$8,$9,$10,$11,$12)
             RETURNING id`,
            [
              bookingNumber,
              body.customerId,
              body.pieceId,
              pickup.toISOString(),
              ret.toISOString(),
              bufferHours,
              blockedUntil.toISOString(),
              body.agreedRentalFeePaise,
              body.depositPaise,
              body.paymentDueAt ?? pickup.toISOString(),
              body.notes,
              req.staff!.id,
            ],
          );
          const rentalId = rentalRows[0]!.id;
          await client.query("UPDATE rentals SET tax_paise=$2 WHERE id=$1",[rentalId,priced.taxPaise]);
          if(priced.taxPaise>0)await client.query("INSERT INTO charges(customer_id,rental_id,charge_category,amount_paise,description,created_by) VALUES($1,$2,'tax',$3,'Configured rental tax',$4)",[body.customerId,rentalId,priced.taxPaise,req.staff!.id]);

          const { rows: chargeRows } = await client.query<{ id: string }>(
            `INSERT INTO charges (customer_id, rental_id, charge_category, amount_paise, description, created_by)
             VALUES ($1,$2,'rental_fee',$3,$4,$5)
             RETURNING id`,
            [
              body.customerId,
              rentalId,
              priced.basePaise,
              `Rental fee for ${piece.piece_code} (${bookingNumber})`,
              req.staff!.id,
            ],
          );

          if(body.advancePaise>0)await recordSourcePayment(client,{source:"rental_id",sourceId:rentalId,customerId:body.customerId,
            amountPaise:body.advancePaise,method:body.paymentMethod,reference:body.paymentReference||`Advance ${bookingNumber}`,actorId:req.staff!.id,actionId:actionRequestId});

          if (body.depositPaise > 0) {
            await client.query(
              `INSERT INTO deposit_entries (rental_id, entry_type, method, reference_text, amount_paise, created_by)
               VALUES ($1,'receipt',$2,$3,$4,$5)`,
              [
                rentalId,
                body.paymentMethod,
                body.paymentReference || `Deposit ${bookingNumber}`,
                body.depositPaise,
                req.staff!.id,
              ],
            );
          }

          await client.query(
            `INSERT INTO rental_piece_events (piece_id, rental_id, event_type, note, created_by)
             VALUES ($1,$2,'reserved',$3,$4)`,
            [body.pieceId, rentalId, `Reserved ${bookingNumber}`, req.staff!.id],
          );

          const doc = await createImmutableDocument(client, {
            documentType: "rental_reservation_receipt",
            customerId: body.customerId,
            sourceId: rentalId,
            lines: [
              {
                description: `Rental reservation ${piece.piece_code}`,
                pickupAt: pickup.toISOString(),
                returnAt: ret.toISOString(),
                agreedRentalFeePaise: body.agreedRentalFeePaise,
                depositTargetPaise: body.depositPaise,
              },
            ],
            totals: {
              agreedRentalFeePaise: body.agreedRentalFeePaise,
              advancePaise: body.advancePaise,
              depositHeldPaise: body.depositPaise,
              feeBalanceDuePaise: priced.totalPaise-body.advancePaise,
              totalPaise:priced.totalPaise,taxPaise:priced.taxPaise,baseFeePaise:priced.basePaise,
            },
            createdBy: req.staff!.id,
          });

          await enqueueOutboxEvent(client, {
            eventKey: `rental_booked:${rentalId}:v1`,
            eventType: "rental_booked",
            sourceTable: "rentals",
            sourceId: rentalId,
            sourceRevision: 1,
            payload: {
              bookingNumber,
              pieceCode: piece.piece_code,
              scheduledPickupAt: pickup.toISOString(),
              scheduledReturnAt: ret.toISOString(),
            },
          });

          await writeAudit(client, {
            actorId: req.staff!.id,
            module: "m07",
            action: "reserve_rental",
            sourceTable: "rentals",
            sourceId: rentalId,
            changes: { bookingNumber, pieceCode: piece.piece_code, fee: body.agreedRentalFeePaise },
          });

          return { id: rentalId, bookingNumber, documentId: doc.id, documentNumber: doc.documentNumber };
        },
      ),
    );

    res.status(outcome.replayed ? 200 : 201).json(outcome);
  }),
);

const rescheduleSchema = z.object({
  scheduledPickupAt: z.string().datetime(),
  scheduledReturnAt: z.string().datetime(),
  reason: z.string().max(400).default("Rescheduled by staff"),
});

rentalsRouter.post(
  "/:id/reschedule",
  requireRole("owner", "counter"),
  asyncHandler(async (req, res) => {
    const body = rescheduleSchema.parse(req.body);
    const pickup = new Date(body.scheduledPickupAt);
    const ret = new Date(body.scheduledReturnAt);
    if (ret.getTime() <= pickup.getTime()) {
      throw new BadRequestError("Scheduled return must be after scheduled pickup");
    }

    const updated = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `SELECT * FROM rentals WHERE id = $1 FOR UPDATE`,
        [req.params.id],
      );
      const r = rows[0];
      if (!r) throw new NotFoundError("Rental not found");
      if (!["reserved", "picked_up"].includes(r.status)) {
        throw new BadRequestError(`Cannot reschedule a rental in state '${r.status}'`);
      }

      if(r.status==="picked_up"&&pickup.getTime()!==new Date(r.scheduled_pickup_at).getTime())throw new BadRequestError("An extension must preserve the original pickup date");
      const blockedUntil = addHours(ret, Number(r.cleaning_buffer_hours));
      const newRev = Number(r.schedule_revision) + 1;

      const { rows: updRows } = await client.query(
        `UPDATE rentals
         SET scheduled_pickup_at = $2, scheduled_return_at = $3, blocked_until_at = $4,
             schedule_revision = $5, updated_at = now(), version = version + 1
         WHERE id = $1
         RETURNING *`,
        [r.id, pickup.toISOString(), ret.toISOString(), blockedUntil.toISOString(), newRev],
      );

      await client.query(
        `INSERT INTO rental_piece_events (piece_id, rental_id, event_type, note, created_by)
         VALUES ($1,$2,'rescheduled',$3,$4)`,
        [r.piece_id, r.id, body.reason, req.staff!.id],
      );

      await enqueueOutboxEvent(client, {
        eventKey: `rental_rescheduled:${r.id}:v${newRev}`,
        eventType: "rental_rescheduled",
        sourceTable: "rentals",
        sourceId: r.id,
        sourceRevision: newRev,
        payload: {
          bookingNumber: r.booking_number,
          scheduledPickupAt: pickup.toISOString(),
          scheduledReturnAt: ret.toISOString(),
        },
      });

      await writeAudit(client, {
        actorId: req.staff!.id,
        module: "m07",
        action: "reschedule_rental",
        sourceTable: "rentals",
        sourceId: r.id,
        changes: { newRevision: newRev, pickup: body.scheduledPickupAt, return: body.scheduledReturnAt },
      });

      return updRows[0];
    });

    res.json({ rental: updated });
  }),
);

const pickupSchema = z.object({
  collectFeePaise: z.number().int().min(0).default(0),
  paymentMethod: z.enum(["cash", "upi", "bank_other"]).default("cash"),
  paymentReference: z.string().max(120).default(""),
  conditionSummary: z.string().min(1).max(300).default("Inspected — good condition"),
  accessories: z.array(z.string()).default([]),
  photoFileIds:z.array(z.string().uuid()).max(10).default([]),
});

rentalsRouter.post(
  "/:id/pickup",
  requireRole("owner", "counter"),
  asyncHandler(async (req, res) => {
    const body = pickupSchema.parse(req.body);
    const idempKey = getIdempotencyKey(req);

    const outcome = await withTransaction(async (client) =>
      withIdempotency(
        client,
        { scope: "rentals.pickup", key: idempKey, payload: { id: req.params.id, ...body }, actorId: req.staff!.id },
        async (actionRequestId) => {
          const { rows: rentalRows } = await client.query(
            `SELECT * FROM rentals WHERE id = $1 FOR UPDATE`,
            [req.params.id],
          );
          const r = rentalRows[0];
          if (!r) throw new NotFoundError("Rental not found");
          if (r.status !== "reserved") {
            throw new ConflictError(`Cannot pick up booking in state '${r.status}'`);
          }

          const { rows: pieceRows } = await client.query<{
            piece_code: string;
            maintenance_state: string;
          }>(`SELECT piece_code, maintenance_state FROM rental_pieces WHERE id = $1 FOR UPDATE`, [
            r.piece_id,
          ]);
          const piece = pieceRows[0]!;
          if (piece.maintenance_state !== "available") {
            throw new ConflictError(
              `Dress ${piece.piece_code} is currently '${piece.maintenance_state}' and cannot be handed over`,
            );
          }

          // Block unsafe handover if another booking for this piece is still out
          const { rows: outRows } = await client.query(
            `SELECT booking_number FROM rentals WHERE piece_id = $1 AND status = 'picked_up' AND id <> $2`,
            [r.piece_id, r.id],
          );
          if (outRows[0]) {
            throw new ConflictError(
              `Dress ${piece.piece_code} is still out on booking ${outRows[0].booking_number}`,
            );
          }

          const { rows: feeRows } = await client.query("SELECT id FROM charges WHERE rental_id=$1 AND charge_category='rental_fee' LIMIT 1", [r.id]);
          if (!feeRows[0]) throw new ConflictError("Rental fee charge is missing");
          const feeBalance = await lockedChargeBalance(client, feeRows[0].id);
          const remainingFee = Number((await client.query("SELECT due_paise FROM source_balances WHERE rental_id=$1",[r.id])).rows[0].due_paise);
          if (body.collectFeePaise !== remainingFee) {
            throw new BadRequestError(`Collect the remaining rental fee (${remainingFee} paise) before pickup`);
          }
          if(body.collectFeePaise>0)await recordSourcePayment(client,{source:"rental_id",sourceId:r.id,customerId:r.customer_id,
            amountPaise:body.collectFeePaise,method:body.paymentMethod,reference:body.paymentReference||`Pickup ${r.booking_number}`,actorId:req.staff!.id,actionId:actionRequestId});

          await client.query(
            `INSERT INTO rental_inspections (rental_id, inspection_type, condition_summary, accessories_json, created_by,photo_file_ids)
             VALUES ($1,'pickup',$2,$3::jsonb,$4,$5::uuid[])`,
            [r.id, body.conditionSummary, JSON.stringify(body.accessories), req.staff!.id,body.photoFileIds],
          );

          await client.query(
            `UPDATE rentals SET status = 'picked_up', actual_pickup_at = now(), updated_at = now(), version = version + 1
             WHERE id = $1`,
            [r.id],
          );

          // Unique partial index on (rental_id) WHERE event_type = 'handover' guarantees count increments once
          await client.query(
            `INSERT INTO rental_piece_events (piece_id, rental_id, event_type, note, created_by)
             VALUES ($1,$2,'handover',$3,$4)
             ON CONFLICT (rental_id) WHERE event_type = 'handover' DO NOTHING`,
            [r.piece_id, r.id, `Handed over ${r.booking_number}`, req.staff!.id],
          );

          await enqueueOutboxEvent(client, {
            eventKey: `rental_picked_up:${r.id}:v${r.schedule_revision}`,
            eventType: "rental_picked_up",
            sourceTable: "rentals",
            sourceId: r.id,
            sourceRevision: Number(r.schedule_revision),
          });

          await writeAudit(client, {
            actorId: req.staff!.id,
            module: "m07",
            action: "pickup_rental",
            sourceTable: "rentals",
            sourceId: r.id,
            changes: { collectedAtPickupPaise: body.collectFeePaise },
          });

          const doc=await createImmutableDocument(client,{documentType:"rental_pickup_receipt",customerId:r.customer_id,sourceId:r.id,
            lines:[{description:`Handed over ${piece.piece_code}; ${body.conditionSummary}`}],totals:{collectedAtPickupPaise:body.collectFeePaise,taxPaise:Number(r.tax_paise)},createdBy:req.staff!.id});
          return { id: r.id, status: "picked_up", bookingNumber: r.booking_number,documentId:doc.id };
        },
      ),
    );

    res.status(outcome.replayed ? 200 : 200).json(outcome);
  }),
);

const returnSchema = z.object({
  conditionSummary: z.string().min(1).max(300).default("Returned for inspection"),
  damageNotes: z.string().max(500).default(""),
  photoFileIds:z.array(z.string().uuid()).max(10).default([]),
  startCleaning: z.boolean().default(true),
  expectedReadyAt: z.string().datetime().nullable().optional(),
});

rentalsRouter.post(
  "/:id/return",
  requireRole("owner", "counter"),
  asyncHandler(async (req, res) => {
    const body = returnSchema.parse(req.body);
    const idempKey = getIdempotencyKey(req);

    const outcome = await withTransaction(async (client) =>
      withIdempotency(
        client,
        { scope: "rentals.return", key: idempKey, payload: { id: req.params.id, ...body }, actorId: req.staff!.id },
        async () => {
          const { rows } = await client.query(`SELECT * FROM rentals WHERE id = $1 FOR UPDATE`, [
            req.params.id,
          ]);
          const r = rows[0];
          if (!r) throw new NotFoundError("Rental not found");
          if (r.status !== "picked_up") {
            throw new ConflictError(`Cannot record return for booking in state '${r.status}'`);
          }

          await client.query(
            `UPDATE rentals SET status = 'returned', actual_return_at = now(), updated_at = now(), version = version + 1
             WHERE id = $1`,
            [r.id],
          );

          await client.query(
            `INSERT INTO rental_inspections (rental_id, inspection_type, condition_summary, damage_notes, created_by,photo_file_ids)
             VALUES ($1,'return',$2,$3,$4,$5::uuid[])`,
            [r.id, body.conditionSummary, body.damageNotes, req.staff!.id,body.photoFileIds],
          );

          await client.query(
            `INSERT INTO rental_piece_events (piece_id, rental_id, event_type, note, created_by)
             VALUES ($1,$2,'returned',$3,$4)`,
            [r.piece_id, r.id, body.conditionSummary, req.staff!.id],
          );

          if (body.startCleaning) {
            await client.query(
              `UPDATE rental_pieces SET maintenance_state = 'cleaning', updated_at = now(), version = version + 1
               WHERE id = $1`,
              [r.piece_id],
            );
            await client.query(
              `INSERT INTO piece_care_records (piece_id, rental_id, care_type, state, expected_ready_at, notes, created_by)
               VALUES ($1,$2,'cleaning','in_progress',$3,'Post-rental cleaning',$4)`,
              [r.piece_id, r.id, body.expectedReadyAt ?? new Date(Date.now()+Number(r.cleaning_buffer_hours)*3600000).toISOString(), req.staff!.id],
            );
            await client.query(
              `INSERT INTO rental_piece_events (piece_id, rental_id, event_type, note, created_by)
               VALUES ($1,$2,'care_started','Post-rental cleaning started',$3)`,
              [r.piece_id, r.id, req.staff!.id],
            );
          }

          // Resolves return-overdue alert while deposit settlement stays a separate pending task
          await enqueueOutboxEvent(client, {
            eventKey: `rental_returned:${r.id}:v${r.schedule_revision}`,
            eventType: "rental_returned",
            sourceTable: "rentals",
            sourceId: r.id,
            sourceRevision: Number(r.schedule_revision),
          });

          await writeAudit(client, {
            actorId: req.staff!.id,
            module: "m07",
            action: "return_rental",
            sourceTable: "rentals",
            sourceId: r.id,
            changes: { startCleaning: body.startCleaning },
          });

          return { id: r.id, status: "returned", bookingNumber: r.booking_number };
        },
      ),
    );

    res.json(outcome);
  }),
);

const settleSchema = z.object({
  damageChargePaise: z.number().int().min(0).default(0),
  damageReason: z.string().max(300).default("Approved damage/late charge"),
  depositDeductPaise: z.number().int().min(0).default(0),
  depositRefundPaise: z.number().int().min(0).default(0),
  refundMethod: z.enum(["cash", "upi", "bank_other"]).default("cash"),
});

rentalsRouter.post(
  "/:id/settle",
  requireRole("owner", "counter"),
  asyncHandler(async (req, res) => {
    const body = settleSchema.parse(req.body);
    if (body.damageChargePaise > 0 && req.staff!.role !== "owner") throw new BadRequestError("Owner approval is required for a damage charge");
    const idempKey = getIdempotencyKey(req);

    const outcome = await withTransaction(async (client) =>
      withIdempotency(
        client,
        { scope: "rentals.settle", key: idempKey, payload: { id: req.params.id, ...body }, actorId: req.staff!.id },
        async () => {
          const { rows } = await client.query(`SELECT * FROM rentals WHERE id = $1 FOR UPDATE`, [
            req.params.id,
          ]);
          const r = rows[0];
          if (!r) throw new NotFoundError("Rental not found");
          if (r.status !== "returned") {
            throw new ConflictError(`Booking must be 'returned' before settling (current: '${r.status}')`);
          }

          const { rows: depBalRows } = await client.query<{ held: string }>(
            `SELECT COALESCE(SUM(CASE WHEN entry_type = 'receipt' THEN amount_paise ELSE -amount_paise END), 0)::bigint AS held
             FROM deposit_entries WHERE rental_id = $1`,
            [r.id],
          );
          const depositHeld = Number(depBalRows[0]!.held);

          if (body.depositDeductPaise + body.depositRefundPaise !== depositHeld) {
            throw new BadRequestError(
              `Settle the entire held deposit (${depositHeld} paise) through an approved deduction and refund`,
            );
          }
          if (body.depositDeductPaise > body.damageChargePaise) {
            throw new BadRequestError("Deposit deduction cannot exceed approved damage charge");
          }

          let damageChargeId: string | null = null;
          if (body.damageChargePaise > 0) {
            const { rows: ch } = await client.query<{ id: string }>(
              `INSERT INTO charges (customer_id, rental_id, charge_category, amount_paise, description, created_by)
               VALUES ($1,$2,'rental_extra_damage',$3,$4,$5)
               RETURNING id`,
              [r.customer_id, r.id, body.damageChargePaise, body.damageReason, req.staff!.id],
            );
            damageChargeId = ch[0]!.id;
          }

          // Linked deposit deduction settles the charge without creating a duplicate cash receipt
          if (body.depositDeductPaise > 0 && damageChargeId) {
            await client.query(
              `INSERT INTO deposit_entries (rental_id, entry_type, amount_paise, linked_charge_id, reference_text, created_by)
               VALUES ($1,'deduction',$2,$3,$4,$5)`,
              [r.id, body.depositDeductPaise, damageChargeId, body.damageReason, req.staff!.id],
            );
          }

          if (body.depositRefundPaise > 0) {
            await client.query(
              `INSERT INTO deposit_entries (rental_id, entry_type, method, amount_paise, reference_text, created_by)
               VALUES ($1,'refund',$2,$3,$4,$5)`,
              [r.id, body.refundMethod, body.depositRefundPaise, `Refund ${r.booking_number}`, req.staff!.id],
            );
          }

          await client.query(
            `UPDATE rentals SET status = 'settled', updated_at = now(), version = version + 1 WHERE id = $1`,
            [r.id],
          );

          const doc = await createImmutableDocument(client, {
            documentType: "rental_settlement_receipt",
            customerId: r.customer_id,
            sourceId: r.id,
            lines: [
              {
                description: `Rental settlement ${r.booking_number}`,
                damageChargePaise: body.damageChargePaise,
                depositDeductedPaise: body.depositDeductPaise,
                depositRefundedPaise: body.depositRefundPaise,
              },
            ],
            totals: {
              damageChargePaise: body.damageChargePaise,
              depositDeductedPaise: body.depositDeductPaise,
              depositRefundedPaise: body.depositRefundPaise,
              depositRemainingPaise: depositHeld - body.depositDeductPaise - body.depositRefundPaise,
            },
            createdBy: req.staff!.id,
          });

          await enqueueOutboxEvent(client, {
            eventKey: `rental_settled:${r.id}:v${r.schedule_revision}`,
            eventType: "rental_settled",
            sourceTable: "rentals",
            sourceId: r.id,
            sourceRevision: Number(r.schedule_revision),
          });

          await writeAudit(client, {
            actorId: req.staff!.id,
            module: "m07",
            action: "settle_rental",
            sourceTable: "rentals",
            sourceId: r.id,
            changes: body,
          });

          return {
            id: r.id,
            status: "settled",
            depositRemainingPaise: depositHeld - body.depositDeductPaise - body.depositRefundPaise,
            documentId: doc.id,
            documentNumber: doc.documentNumber,
          };
        },
      ),
    );

    res.json(outcome);
  }),
);

rentalsRouter.post(
  "/pieces/:pieceId/care/complete",
  requireRole("owner", "counter"),
  asyncHandler(async (req, res) => {
    const result = await withTransaction(async (client) => {
      const { rows: current } = await client.query("SELECT maintenance_state FROM rental_pieces WHERE id=$1 FOR UPDATE", [req.params.pieceId]);
      if (!current[0]) throw new NotFoundError("Rental piece not found");
      if (!["cleaning","repair"].includes(current[0].maintenance_state)) throw new ConflictError("This dress is not in care");
      const { rows: out } = await client.query("SELECT id FROM rentals WHERE piece_id=$1 AND status='picked_up'", [req.params.pieceId]);
      if (out[0]) throw new ConflictError("An outfit still with a customer cannot complete care");
      const { rows: piece } = await client.query<{ piece_code: string }>(
        `UPDATE rental_pieces
         SET maintenance_state = 'available', updated_at = now(), version = version + 1
         WHERE id = $1
         RETURNING piece_code`,
        [req.params.pieceId],
      );
      if (!piece[0]) throw new NotFoundError("Rental piece not found");

      await client.query(
        `UPDATE piece_care_records
         SET state = 'completed', completed_at = now(), updated_at = now(), version = version + 1
         WHERE piece_id = $1 AND state = 'in_progress'`,
        [req.params.pieceId],
      );

      await client.query(
        `INSERT INTO rental_piece_events (piece_id, event_type, note, created_by)
         VALUES ($1,'care_completed','Care completed — dress available after inspection',$2)`,
        [req.params.pieceId, req.staff!.id],
      );

      await enqueueOutboxEvent(client, {
        eventKey: `care_completed:${req.params.pieceId}:${Date.now()}`,
        eventType: "care_completed",
        sourceTable: "rental_pieces",
        sourceId: String(req.params.pieceId),
      });

      return { pieceId: req.params.pieceId, maintenanceState: "available" };
    });
    res.json(result);
  }),
);
