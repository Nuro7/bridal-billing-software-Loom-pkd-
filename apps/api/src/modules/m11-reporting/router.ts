import { env } from "../../shared/env.js";
import { Router } from "express";
import { z } from "zod";
import { computeDressCostRecovery, DRESS_REVIEW_DECISIONS } from "@boutique/shared";
import { pool, withTransaction } from "../../shared/db/client.js";
import { isOwner, requireAuth, requireRole } from "../../shared/auth/index.js";
import { asyncHandler } from "../../shared/http/asyncHandler.js";
import { escapeCsvCell } from "../../shared/money/documents.js";
import { writeAudit } from "../../shared/audit/index.js";
import { NotFoundError } from "../../shared/errors/index.js";

export const reportingRouter = Router();
reportingRouter.use(requireAuth);

/**
 * Shared aggregate-before-join query for per-dress financial & usage analysis.
 * Never joins multiple 1-to-many payment/event/cost tables before aggregating!
 */
export async function getDressAnalysisRows(includeOwnerCosts: boolean, pieceIdFilter?: string) {
  const { rows } = await pool.query(
    `WITH handovers AS (
       SELECT rpe.piece_id,
              COUNT(DISTINCT rpe.rental_id)::int AS times_rented,
              MAX(rpe.occurred_at) AS last_handover_at
       FROM rental_piece_events rpe
       WHERE rpe.event_type = 'handover'
         AND NOT EXISTS (
           SELECT 1 FROM rental_piece_events rev
           WHERE rev.reverses_event_id = rpe.id AND rev.event_type = 'handover_reversal'
         )
       GROUP BY rpe.piece_id
     ),
     rental_states AS (
       SELECT piece_id,
              BOOL_OR(status = 'picked_up') AS is_currently_out,
              BOOL_OR(status = 'picked_up' AND scheduled_return_at < now()) AS has_overdue_return,
              COUNT(*) FILTER (WHERE status = 'reserved' AND scheduled_pickup_at >= now())::int AS upcoming_bookings_count,
              MIN(scheduled_pickup_at) FILTER (WHERE status = 'reserved' AND scheduled_pickup_at >= now()) AS next_booking_at
       FROM rentals
       GROUP BY piece_id
     ),
     fee_billed AS (
       SELECT r.piece_id,
              COALESCE(SUM(CASE WHEN c.charge_category IN ('rental_fee','credit_reversal') THEN c.amount_paise ELSE 0 END), 0)::bigint AS rental_fee_billed_paise,
              COALESCE(SUM(CASE WHEN c.charge_category IN ('rental_extra_damage','rental_extra_late') THEN c.amount_paise ELSE 0 END), 0)::bigint AS extra_charges_billed_paise
       FROM rentals r
       JOIN charges c ON c.rental_id = r.id
       WHERE r.status <> 'cancelled'
       GROUP BY r.piece_id
     ),
     fee_collected AS (
       SELECT r.piece_id,
              COALESCE(SUM(CASE
                WHEN c.charge_category IN ('rental_fee','credit_reversal') AND r.actual_pickup_at IS NOT NULL
                THEN (CASE WHEN cp.direction = 'receipt' THEN pa.amount_paise ELSE -pa.amount_paise END)
                ELSE 0
              END), 0)::bigint AS performed_fee_collected_paise,
              COALESCE(SUM(CASE
                WHEN c.charge_category IN ('rental_fee','credit_reversal') AND r.actual_pickup_at IS NULL AND r.status='reserved'
                THEN (CASE WHEN cp.direction = 'receipt' THEN pa.amount_paise ELSE -pa.amount_paise END)
                ELSE 0
              END), 0)::bigint AS future_advance_collected_paise,
              COALESCE(SUM(CASE
                WHEN c.charge_category IN ('rental_extra_damage','rental_extra_late')
                THEN (CASE WHEN cp.direction = 'receipt' THEN pa.amount_paise ELSE -pa.amount_paise END)
                ELSE 0
              END), 0)::bigint AS extra_charges_collected_paise
       FROM rentals r
       JOIN charges c ON c.rental_id = r.id
       JOIN payment_allocations pa ON pa.charge_id = c.id
       JOIN customer_payments cp ON cp.id = pa.customer_payment_id
       GROUP BY r.piece_id
     ),
     source_due AS (SELECT r.piece_id,SUM(b.due_paise)::bigint AS due FROM rentals r JOIN source_balances b ON b.rental_id=r.id GROUP BY r.piece_id),
     settled_extras AS (
       SELECT r.piece_id,SUM(c.deposit_paid_paise)::bigint AS deposit_applied
       FROM rentals r JOIN charge_balances c ON c.rental_id=r.id GROUP BY r.piece_id
     ),
     performance AS (
       SELECT r.piece_id,
              SUM(c.amount_paise) FILTER (WHERE r.actual_pickup_at IS NOT NULL)::bigint AS performed_billed,
              SUM(c.amount_paise) FILTER (WHERE r.actual_pickup_at IS NULL AND r.status<>'cancelled')::bigint AS future_billed
       FROM rentals r JOIN charges c ON c.rental_id=r.id
       WHERE c.charge_category IN ('rental_fee','credit_reversal') GROUP BY r.piece_id
     ),
     deposits AS (
       SELECT r.piece_id,
              COALESCE(SUM(CASE WHEN de.entry_type = 'receipt' THEN de.amount_paise ELSE -de.amount_paise END), 0)::bigint AS deposit_held_paise
       FROM rentals r
       JOIN deposit_entries de ON de.rental_id = r.id
       GROUP BY r.piece_id
     ),
     acq AS (
       SELECT pa.piece_id,
              pa.id AS acquisition_id,
              pa.source_type,
              pa.acquisition_date,
              pa.allocated_cost_paise,
              pa.cost_completeness,
              pa.payment_allocation_status,
              COALESCE((
                SELECT SUM(pp.amount_paise)
                FROM piece_purchase_payment_allocations pp
                WHERE pp.piece_acquisition_id = pa.id
              ), 0)::bigint AS purchase_paid_paise
       FROM piece_acquisitions pa
     ),
     care_costs AS (
       SELECT piece_id,
              COALESCE(SUM(amount_paise), 0)::bigint AS direct_care_costs_paise
       FROM piece_cost_allocations
       GROUP BY piece_id
     )
     SELECT rp.id, rp.piece_code, rp.maintenance_state, rp.condition_notes, rp.accessories_json,
            v.id AS variant_id, v.sku, v.size_label, v.colour_label,
            COALESCE(v.rental_fee_paise, p.default_rental_paise) AS current_default_rental_paise,
            p.id AS product_id, p.style_code, p.name AS product_name, p.category, p.photo_file_id,
            COALESCE(per.performed_billed,0)::bigint AS performed_billed,COALESCE(per.future_billed,0)::bigint AS future_billed,
            COALESCE(se.deposit_applied,0)::bigint AS deposit_applied, COALESCE(sd.due,0)::bigint AS actual_customer_due,
            EXISTS(SELECT 1 FROM rentals busy WHERE busy.piece_id=rp.id AND busy.status='reserved' AND busy.scheduled_pickup_at<=now() AND busy.blocked_until_at>now()) AS blocked_now,
            COALESCE(h.times_rented, 0)::int AS times_rented,
            h.last_handover_at,
            COALESCE(rs.is_currently_out, FALSE) AS is_currently_out,
            COALESCE(rs.has_overdue_return, FALSE) AS has_overdue_return,
            COALESCE(rs.upcoming_bookings_count, 0)::int AS upcoming_bookings_count,
            rs.next_booking_at,
            COALESCE(fb.rental_fee_billed_paise, 0)::bigint AS rental_fee_billed_paise,
            COALESCE(fb.extra_charges_billed_paise, 0)::bigint AS extra_charges_billed_paise,
            COALESCE(fc.performed_fee_collected_paise, 0)::bigint AS performed_fee_collected_paise,
            COALESCE(fc.future_advance_collected_paise, 0)::bigint AS future_advance_collected_paise,
            COALESCE(fc.extra_charges_collected_paise, 0)::bigint AS extra_charges_collected_paise,
            COALESCE(dep.deposit_held_paise, 0)::bigint AS deposit_held_paise,
            acq.acquisition_date, acq.allocated_cost_paise, acq.cost_completeness,
            acq.payment_allocation_status, acq.purchase_paid_paise,
            COALESCE(cc.direct_care_costs_paise, 0)::bigint AS direct_care_costs_paise
     FROM rental_pieces rp
     JOIN variants v ON v.id = rp.variant_id
     JOIN products p ON p.id = v.product_id
     LEFT JOIN handovers h ON h.piece_id = rp.id
     LEFT JOIN rental_states rs ON rs.piece_id = rp.id
     LEFT JOIN fee_billed fb ON fb.piece_id = rp.id
     LEFT JOIN fee_collected fc ON fc.piece_id = rp.id
     LEFT JOIN settled_extras se ON se.piece_id=rp.id
     LEFT JOIN source_due sd ON sd.piece_id=rp.id
     LEFT JOIN performance per ON per.piece_id=rp.id
     LEFT JOIN deposits dep ON dep.piece_id = rp.id
     LEFT JOIN acq ON acq.piece_id = rp.id
     LEFT JOIN care_costs cc ON cc.piece_id = rp.id
     WHERE ($1::uuid IS NULL OR rp.id = $1)
     ORDER BY rp.piece_code ASC`,
    [pieceIdFilter ?? null],
  );

  return rows.map((r) => {
    const feeBilled = Number(r.rental_fee_billed_paise);
    const feeCollectedPerformed = Number(r.performed_fee_collected_paise);
    const futureAdvance = Number(r.future_advance_collected_paise);
    const extraBilled = Number(r.extra_charges_billed_paise);
    const extraCollected = Number(r.extra_charges_collected_paise) + Number(r.deposit_applied);

    const customerFeeDue = Math.max(feeBilled - (feeCollectedPerformed + futureAdvance), 0);
    const customerExtraDue = Math.max(extraBilled - extraCollected, 0);

    const base = {
      id: r.id as string,
      pieceCode: r.piece_code as string,
      productId: r.product_id as string,
      styleCode: r.style_code as string,
      productName: r.product_name as string,
      category: r.category as string,
      sku: r.sku as string,
      sizeLabel: r.size_label as string,
      colourLabel: r.colour_label as string,
      maintenanceState: r.maintenance_state as string,
      conditionNotes: r.condition_notes as string,
      accessories: r.accessories_json as string[],
      currentDefaultRentalPaise:
        r.current_default_rental_paise === null ? null : Number(r.current_default_rental_paise),
      timesRented: Number(r.times_rented),
      lastHandoverAt: r.last_handover_at,
      isCurrentlyOut: Boolean(r.is_currently_out),
      hasOverdueReturn: Boolean(r.has_overdue_return),
      upcomingBookingsCount: Number(r.upcoming_bookings_count),
      nextBookingAt: r.next_booking_at,
      rentalFeeBilledPaise: Number(r.performed_billed),
      allBookingFeeBilledPaise: feeBilled,
      futureBookingFeeBilledPaise: Number(r.future_billed),
      photoFileId: r.photo_file_id,
      isAvailableNow: r.maintenance_state === "available" && !r.is_currently_out && !r.blocked_now,
      performedFeeCollectedPaise: feeCollectedPerformed,
      futureAdvanceCollectedPaise: futureAdvance,
      extraChargesBilledPaise: extraBilled,
      customerFeeDuePaise: customerFeeDue,
      customerExtraDuePaise: customerExtraDue,
      customerTotalDuePaise: Number(r.actual_customer_due),
      depositHeldPaise: Number(r.deposit_held_paise),
    };

    if (!includeOwnerCosts) {
      return base;
    }

    const acqCost =
      r.allocated_cost_paise === null || r.allocated_cost_paise === undefined
        ? null
        : Number(r.allocated_cost_paise);
    const completeness = (r.cost_completeness ?? "unknown") as "complete" | "partial" | "unknown";
    const payStatus = (r.payment_allocation_status ?? "unknown") as string;
    const paidAllocated =
      payStatus === "allocated" || payStatus === "partially_allocated"
        ? Number(r.purchase_paid_paise)
        : null;
    const supplierDue =
      acqCost !== null && paidAllocated !== null ? Math.max(acqCost - paidAllocated, 0) : null;
    const careCosts = Number(r.direct_care_costs_paise);

    const recovery = computeDressCostRecovery({
      acquisitionCostPaise: acqCost,
      directCareCostsPaise: careCosts,
      performedRentalFeeCollectionsPaise: feeCollectedPerformed,
      costCompleteness: completeness,
    });

    return {
      ...base,
      acquisitionDate: r.acquisition_date,
      acquisitionCostPaise: acqCost,
      costCompleteness: completeness,
      paymentAllocationStatus: payStatus,
      purchasePaidAllocatedPaise: paidAllocated,
      supplierDuePaise: supplierDue,
      directCareCostsPaise: careCosts,
      ...recovery,
    };
  });
}

reportingRouter.get(
  "/dashboard",
  requireRole("owner", "counter"),
  asyncHandler(async (req, res) => {
    const owner = isOwner(req);
    const dresses = await getDressAnalysisRows(owner);

    const [alertsRes, supplierDueRes, customDueRes, customerDueRes, workerRes] = await Promise.all([
      pool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM notifications n JOIN notification_recipients nr ON nr.notification_id=n.id
         WHERE n.state='active' AND nr.staff_id=$1`, [req.staff!.id],
      ),
      owner
        ? pool.query<{ due: string }>(
            `SELECT GREATEST(
               COALESCE((SELECT SUM(total_paise) FROM purchases WHERE status = 'confirmed'), 0) -
               COALESCE((SELECT SUM(amount_paise) FROM supplier_allocations), 0), 0
             )::bigint::text AS due`,
          )
        : Promise.resolve({ rows: [{ due: "0" }] }),
      pool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM custom_orders
         WHERE stage NOT IN ('delivered','cancelled')
           AND delivery_due_at <= now() + interval '7 days'`,
      ),
      pool.query<{ due: string }>(
        `SELECT COALESCE(SUM(due_paise),0)::bigint::text AS due FROM source_balances`,
      ),
      pool.query(
        `SELECT worker_name, started_at, completed_at, health_status, processed_count, error_summary
         FROM scheduler_runs ORDER BY started_at DESC LIMIT 1`,
      ),
    ]);

    const summary = {
      totalPieces: dresses.length,
      availableNow: dresses.filter((d) => d.isAvailableNow).length,
      currentlyOut: dresses.filter((d) => d.isCurrentlyOut).length,
      overdueReturns: dresses.filter((d) => d.hasOverdueReturn).length,
      inCare: dresses.filter((d) => ["cleaning", "repair"].includes(d.maintenanceState)).length,
      upcomingPickups: dresses.reduce((s, d) => s + d.upcomingBookingsCount, 0),
      depositsHeldPaise: dresses.reduce((s, d) => s + d.depositHeldPaise, 0),
      customerDuePaise: Number(customerDueRes.rows[0]!.due),
      ...(owner ? { supplierDuePaise: Number(supplierDueRes.rows[0]!.due) } : {}),
      upcomingCustomDeliveries: Number(customDueRes.rows[0]!.count),
      unresolvedAlerts: Number(alertsRes.rows[0]!.count),
    };

    const mostRented = [...dresses].sort((a, b) => b.timesRented - a.timesRented).slice(0, 5);
    const attention = dresses.filter(
      (d) =>
        d.hasOverdueReturn ||
        ["cleaning", "repair"].includes(d.maintenanceState) ||
        d.customerTotalDuePaise > 0 ||
        (owner &&
          "amountStillToRecoverPaise" in d &&
          typeof d.amountStillToRecoverPaise === "number" &&
          d.amountStillToRecoverPaise > 0),
    );

    res.json({
      summary,
      mostRented,
      dresses,
      attention,
      workerHealth: workerRes.rows[0] ? {
        ...workerRes.rows[0],
        healthy: workerRes.rows[0].health_status === "ok" && Date.now()-new Date(workerRes.rows[0].completed_at ?? workerRes.rows[0].started_at).getTime()<env.WORKER_HEARTBEAT_STALE_SECONDS*1000,
      } : null,
    });
  }),
);

reportingRouter.get(
  "/dresses",
  requireRole("owner", "counter"),
  asyncHandler(async (req, res) => {
    const dresses = await getDressAnalysisRows(isOwner(req));
    res.json({ dresses });
  }),
);

reportingRouter.get(
  "/dresses/:pieceId",
  requireRole("owner", "counter"),
  asyncHandler(async (req, res) => {
    const owner = isOwner(req);
    const list = await getDressAnalysisRows(owner, String(req.params.pieceId));
    if (!list[0]) throw new NotFoundError("Physical dress not found");

    const [bookings, events, careRecords, costAllocs, reviewTasks, alerts] = await Promise.all([
      pool.query(
        `SELECT r.*, cu.full_name AS customer_name,
                COALESCE((SELECT SUM(CASE WHEN cp.direction = 'receipt' THEN pa.amount_paise ELSE -pa.amount_paise END)
                          FROM payment_allocations pa JOIN charges c ON c.id = pa.charge_id
                          JOIN customer_payments cp ON cp.id = pa.customer_payment_id
                          WHERE c.rental_id = r.id), 0)::bigint AS collected_paise,
                COALESCE((SELECT SUM(CASE WHEN entry_type = 'receipt' THEN amount_paise ELSE -amount_paise END)
                          FROM deposit_entries WHERE rental_id = r.id), 0)::bigint AS deposit_held_paise
         FROM rentals r
         JOIN customers cu ON cu.id = r.customer_id
         WHERE r.piece_id = $1
         ORDER BY r.scheduled_pickup_at DESC`,
        [req.params.pieceId],
      ),
      pool.query(
        `SELECT rpe.*, s.full_name AS actor_name
         FROM rental_piece_events rpe
         JOIN staff s ON s.id = rpe.created_by
         WHERE rpe.piece_id = $1
         ORDER BY rpe.occurred_at DESC`,
        [req.params.pieceId],
      ),
      pool.query(
        `SELECT * FROM piece_care_records WHERE piece_id = $1 ORDER BY started_at DESC`,
        [req.params.pieceId],
      ),
      owner
        ? pool.query(
            `SELECT pca.*, e.category AS expense_category, e.expense_date, e.amount_paise AS parent_expense_amount_paise
             FROM piece_cost_allocations pca
             LEFT JOIN expenses e ON e.id = pca.expense_id
             WHERE pca.piece_id = $1
             ORDER BY pca.cost_date DESC`,
            [req.params.pieceId],
          )
        : Promise.resolve({ rows: [] }),
      owner
        ? pool.query(
            `SELECT * FROM dress_review_tasks WHERE piece_id = $1 ORDER BY created_at DESC`,
            [req.params.pieceId],
          )
        : Promise.resolve({ rows: [] }),
      pool.query(
        `SELECT n.* FROM notifications n JOIN notification_recipients nr ON nr.notification_id=n.id
         WHERE nr.staff_id=$2 AND (n.source_table='rental_pieces' AND n.source_id=$1
           OR n.source_table='rentals' AND n.source_id IN(SELECT id FROM rentals WHERE piece_id=$1)
           OR n.source_table='piece_care_records' AND n.source_id IN(SELECT id FROM piece_care_records WHERE piece_id=$1)
           OR n.source_table='dress_review_tasks' AND n.source_id IN(SELECT id FROM dress_review_tasks WHERE piece_id=$1))
         ORDER BY n.created_at DESC`, [req.params.pieceId,req.staff!.id],
      ),
    ]);

    const inspections=(await pool.query("SELECT i.*,r.booking_number FROM rental_inspections i JOIN rentals r ON r.id=i.rental_id WHERE r.piece_id=$1 ORDER BY i.inspected_at DESC",[req.params.pieceId])).rows;
    res.json({
      inspections,
      dress: list[0],
      upcomingBookings: bookings.rows.filter((b) => b.status === "reserved"),
      pastBookings: bookings.rows.filter((b) => b.status !== "reserved"),
      events: events.rows,
      careRecords: careRecords.rows,
      ...(owner ? { costAllocations: costAllocs.rows, reviewTasks: reviewTasks.rows } : {}),
      alerts: alerts.rows,
    });
  }),
);

reportingRouter.post(
  "/dresses/:pieceId/review-tasks",
  requireRole("owner"),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        reason: z.string().min(2).max(400),
        decision: z.enum(DRESS_REVIEW_DECISIONS).nullable().optional(),
        decisionNotes: z.string().max(500).default(""),
        followUpDate: z.string().nullable().optional(),
      })
      .parse(req.body);

    const task = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO dress_review_tasks (
           piece_id, reason, decision, decision_notes, follow_up_date, state, created_by
         ) VALUES ($1,$2,$3,$4,$5::date,$6,$7)
         RETURNING *`,
        [
          req.params.pieceId,
          body.reason,
          body.decision ?? null,
          body.decisionNotes,
          body.followUpDate ?? null,
          body.decision ? "reviewed" : "open",
          req.staff!.id,
        ],
      );
      await writeAudit(client, {
        actorId: req.staff!.id,
        module: "m11",
        action: "create_review_task",
        sourceTable: "dress_review_tasks",
        sourceId: rows[0].id,
        changes: body,
      });
      return rows[0];
    });
    res.status(201).json({ task });
  }),
);

reportingRouter.get(
  "/dresses-export.csv",
  requireRole("owner", "counter"),
  asyncHandler(async (req, res) => {
    const owner = isOwner(req);
    const dresses = await getDressAnalysisRows(owner);

    const headers = owner
      ? [
          "Piece Code",
          "Style",
          "State",
          "Times Rented",
          "Rental Fee Billed (INR)",
          "Collected Performed (INR)",
          "Future Advance (INR)",
          "Customer Due (INR)",
          "Deposit Held (INR)",
          "Acquisition Cost (INR)",
          "Purchase Paid (INR)",
          "Supplier Due (INR)",
          "Direct Care Cost (INR)",
          "Still To Recover (INR)",
        ]
      : [
          "Piece Code",
          "Style",
          "State",
          "Times Rented",
          "Rental Fee Billed (INR)",
          "Customer Due (INR)",
          "Deposit Held (INR)",
        ];

    const toRupees = (v: number | null | undefined) => (v === null || v === undefined ? "Unallocated/Unknown" : (v / 100).toFixed(2));

    const lines = [
      headers.map(escapeCsvCell).join(","),
      ...dresses.map((d) => {
        if (owner && "acquisitionCostPaise" in d) {
          return [
            d.pieceCode,
            d.productName,
            d.maintenanceState,
            d.timesRented,
            toRupees(d.rentalFeeBilledPaise),
            toRupees(d.performedFeeCollectedPaise),
            toRupees(d.futureAdvanceCollectedPaise),
            toRupees(d.customerTotalDuePaise),
            toRupees(d.depositHeldPaise),
            toRupees(d.acquisitionCostPaise as number | null),
            toRupees(d.purchasePaidAllocatedPaise as number | null),
            toRupees(d.supplierDuePaise as number | null),
            toRupees(d.directCareCostsPaise as number),
            toRupees(d.amountStillToRecoverPaise as number | null),
          ]
            .map(escapeCsvCell)
            .join(",");
        }
        return [
          d.pieceCode,
          d.productName,
          d.maintenanceState,
          d.timesRented,
          toRupees(d.rentalFeeBilledPaise),
          toRupees(d.customerTotalDuePaise),
          toRupees(d.depositHeldPaise),
        ]
          .map(escapeCsvCell)
          .join(",");
      }),
    ];

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="boutique-dress-analysis.csv"');
    res.send(lines.join("\n"));
  }),
);
