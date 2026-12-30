import { Router } from "express";
import { pool } from "../../shared/db/client.js";
import { requireAuth, requireRole } from "../../shared/auth/index.js";
import { asyncHandler } from "../../shared/http/asyncHandler.js";

export const auditRouter = Router();
auditRouter.use(requireAuth, requireRole("owner"));

auditRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const sourceTable = typeof req.query.sourceTable === "string" ? req.query.sourceTable : "";
    const { rows } = await pool.query(
      `SELECT COALESCE(r.booking_number,o.order_number,d.document_number,pu.invoice_number,ae.source_id::text) AS source_reference,ae.*, s.full_name AS actor_name, s.role AS actor_role
       FROM audit_events ae
       LEFT JOIN staff s ON s.id = ae.actor_id
       LEFT JOIN rentals r ON ae.source_table='rentals' AND r.id=ae.source_id LEFT JOIN custom_orders o ON ae.source_table='custom_orders' AND o.id=ae.source_id LEFT JOIN sales sa ON ae.source_table='sales' AND sa.id=ae.source_id LEFT JOIN documents d ON d.id=sa.document_id LEFT JOIN purchases pu ON ae.source_table='purchases' AND pu.id=ae.source_id
       WHERE ($1 = '' OR ae.source_table = $1)
       ORDER BY ae.occurred_at DESC
       LIMIT 200`,
      [sourceTable],
    );
    res.json({ events: rows });
  }),
);
