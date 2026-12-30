import { Router } from "express";
import { z } from "zod";
import { pool, withTransaction } from "../../shared/db/client.js";
import { requireAuth, requireRole } from "../../shared/auth/index.js";
import { asyncHandler } from "../../shared/http/asyncHandler.js";
import { writeAudit } from "../../shared/audit/index.js";
import { NotFoundError } from "../../shared/errors/index.js";

export const customersRouter = Router();
customersRouter.use(requireAuth);

export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D+/g, "");
  return digits.length > 0 ? digits : null;
}

customersRouter.get(
  "/",
  requireRole("owner", "counter"),
  asyncHandler(async (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const phoneDigits = normalizePhone(q);

    const { rows } = await pool.query(
      `WITH charge_totals AS (
         SELECT customer_id, COALESCE(SUM(amount_paise), 0)::bigint AS total_charges_paise
         FROM charge_balances
         GROUP BY customer_id
       ),
       alloc_totals AS (
         SELECT customer_id, SUM(settled_paise)::bigint AS net_paid_paise
         FROM charge_balances GROUP BY customer_id
       )
       SELECT cu.id, cu.full_name, cu.phone_raw, cu.phone_normalized, cu.address, cu.notes,
              cu.created_at,
              GREATEST(COALESCE(ct.total_charges_paise, 0) - COALESCE(at.net_paid_paise, 0), 0)::bigint AS balance_due_paise
       FROM customers cu
       LEFT JOIN charge_totals ct ON ct.customer_id = cu.id
       LEFT JOIN alloc_totals at ON at.customer_id = cu.id
       WHERE ($1 = '' OR lower(cu.full_name) LIKE '%' || lower($1) || '%'
              OR ($2::text IS NOT NULL AND cu.phone_normalized LIKE '%' || $2 || '%'))
       ORDER BY cu.full_name ASC
       LIMIT 100`,
      [q, phoneDigits],
    );

    res.json({ customers: rows });
  }),
);

const customerSchema = z.object({
  fullName: z.string().min(1).max(160),
  phone: z.string().max(40).nullable().optional(),
  address: z.string().max(500).optional(),
  notes: z.string().max(1000).optional(),
});

customersRouter.post(
  "/",
  requireRole("owner", "counter"),
  asyncHandler(async (req, res) => {
    const body = customerSchema.parse(req.body);
    const normalized = normalizePhone(body.phone);

    const { customer, possibleDuplicates } = await withTransaction(async (client) => {
      let duplicates: Array<{ id: string; full_name: string; phone_raw: string | null }> = [];
      if (normalized) {
        const { rows: dupRows } = await client.query<{
          id: string;
          full_name: string;
          phone_raw: string | null;
        }>(
          `SELECT id, full_name, phone_raw FROM customers WHERE phone_normalized = $1 LIMIT 5`,
          [normalized],
        );
        duplicates = dupRows;
      }

      const { rows } = await client.query(
        `INSERT INTO customers (full_name, phone_raw, phone_normalized, address, notes, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [
          body.fullName.trim(),
          body.phone ?? null,
          normalized,
          body.address ?? "",
          body.notes ?? "",
          req.staff!.id,
        ],
      );

      await writeAudit(client, {
        actorId: req.staff!.id,
        module: "m02",
        action: "create_customer",
        sourceTable: "customers",
        sourceId: rows[0].id,
      });

      return { customer: rows[0], possibleDuplicates: duplicates };
    });

    res.status(201).json({ customer, possibleDuplicates });
  }),
);

customersRouter.patch(
  "/:id",
  requireRole("owner", "counter"),
  asyncHandler(async (req, res) => {
    const body = customerSchema.partial().parse(req.body);
    const updated = await withTransaction(async (client) => {
      const fields: string[] = [];
      const values: unknown[] = [];
      let idx = 1;
      if (body.fullName !== undefined) {
        fields.push(`full_name = $${idx++}`);
        values.push(body.fullName.trim());
      }
      if (body.phone !== undefined) {
        fields.push(`phone_raw = $${idx++}`);
        values.push(body.phone);
        fields.push(`phone_normalized = $${idx++}`);
        values.push(normalizePhone(body.phone));
      }
      if (body.address !== undefined) {
        fields.push(`address = $${idx++}`);
        values.push(body.address);
      }
      if (body.notes !== undefined) {
        fields.push(`notes = $${idx++}`);
        values.push(body.notes);
      }
      fields.push(`updated_at = now()`);
      fields.push(`version = version + 1`);
      values.push(req.params.id);

      const { rows } = await client.query(
        `UPDATE customers SET ${fields.join(", ")} WHERE id = $${idx} RETURNING *`,
        values,
      );
      if (!rows[0]) throw new NotFoundError("Customer not found");
      await writeAudit(client, {
        actorId: req.staff!.id,
        module: "m02",
        action: "update_customer",
        sourceTable: "customers",
        sourceId: rows[0].id,
      });
      return rows[0];
    });
    res.json({ customer: updated });
  }),
);

customersRouter.get(
  "/:id/history",
  requireRole("owner", "counter"),
  asyncHandler(async (req, res) => {
    const customerId = req.params.id;
    const { rows: custRows } = await pool.query("SELECT * FROM customers WHERE id = $1", [customerId]);
    if (!custRows[0]) throw new NotFoundError("Customer not found");

    const [sales, rentals, customOrders, payments, deposits, balanceRes] = await Promise.all([
      pool.query(
        `SELECT id, status, total_paise, confirmed_at, created_at, document_id
         FROM sales WHERE customer_id = $1 ORDER BY created_at DESC`,
        [customerId],
      ),
      pool.query(
        `SELECT r.id, r.booking_number, r.status, r.scheduled_pickup_at, r.scheduled_return_at,
                r.actual_pickup_at, r.actual_return_at, r.agreed_rental_fee_paise, p.piece_code
         FROM rentals r JOIN rental_pieces p ON p.id = r.piece_id
         WHERE r.customer_id = $1 ORDER BY r.scheduled_pickup_at DESC`,
        [customerId],
      ),
      pool.query(
        `SELECT id, order_number, stage, estimate_paise, final_price_paise, trial_due_at, delivery_due_at
         FROM custom_orders WHERE customer_id = $1 ORDER BY created_at DESC`,
        [customerId],
      ),
      pool.query(
        `SELECT id, direction, method, reference_text, amount_paise, occurred_at
         FROM customer_payments WHERE customer_id = $1 ORDER BY occurred_at DESC`,
        [customerId],
      ),
      pool.query(
        `SELECT de.id, de.rental_id, de.entry_type, de.amount_paise, de.method, de.occurred_at, r.booking_number
         FROM deposit_entries de JOIN rentals r ON r.id = de.rental_id
         WHERE r.customer_id = $1 ORDER BY de.occurred_at DESC`,
        [customerId],
      ),
      pool.query(
        `SELECT
           COALESCE((SELECT SUM(amount_paise) FROM charges WHERE customer_id = $1), 0)::bigint AS total_charges_paise,
           COALESCE((SELECT SUM(settled_paise) FROM charge_balances WHERE customer_id=$1),0)::bigint AS net_paid_paise`,
        [customerId],
      ),
    ]);

    const totalCharges = Number(balanceRes.rows[0].total_charges_paise);
    const netPaid = Number(balanceRes.rows[0].net_paid_paise);

    res.json({
      customer: custRows[0],
      balanceSummary: {
        totalChargesPaise: totalCharges,
        netAllocatedPaidPaise: netPaid,
        balanceDuePaise: Math.max(totalCharges - netPaid, 0),
      },
      sales: sales.rows,
      rentals: rentals.rows,
      customOrders: customOrders.rows,
      payments: payments.rows,
      deposits: deposits.rows,
    });
  }),
);
