import { Router } from "express";
import { z } from "zod";
import { pool } from "../../shared/db/client.js";
import { requireAuth, requireRole } from "../../shared/auth/index.js";
import { asyncHandler } from "../../shared/http/asyncHandler.js";
export const moneyExtras = Router();
moneyExtras.use(["/payments/charges","/documents","/sales/:id"],requireAuth,requireRole("owner","counter"));
moneyExtras.get("/payments/charges",asyncHandler(async(req,res)=>{
  const customer = z.string().uuid().parse(req.query.customerId);
  const {rows}=await pool.query(
    `SELECT c.*,cu.full_name AS customer_name,COALESCE(doc.document_number,r.booking_number,o.order_number) AS source_reference,COALESCE(sa.confirmed_at,r.created_at,o.created_at) AS source_date,
       s.due_paise AS source_due_paise, GREATEST(LEAST(c.balance_paise,s.due_paise),0)::bigint AS collectible_paise
     FROM charge_balances c JOIN customers cu ON cu.id=c.customer_id
     JOIN source_balances s ON s.sale_id=c.sale_id OR s.rental_id=c.rental_id OR s.custom_order_id=c.custom_order_id
     LEFT JOIN sales sa ON sa.id=c.sale_id LEFT JOIN documents doc ON doc.id=sa.document_id LEFT JOIN rentals r ON r.id=c.rental_id LEFT JOIN custom_orders o ON o.id=c.custom_order_id
     WHERE c.customer_id=$1 ORDER BY c.posted_at DESC`,[customer]);
  res.json({charges:rows});
}));
moneyExtras.get("/documents",asyncHandler(async(req,res)=>{
  const source=z.string().uuid().parse(req.query.sourceId);
  const {rows}=await pool.query("SELECT * FROM documents WHERE source_id=$1 ORDER BY issued_at DESC",[source]);
  res.json({documents:rows});
}));
moneyExtras.get("/sales/:id",asyncHandler(async(req,res)=>{
  const id=z.string().uuid().parse(req.params.id);
  const sale=(await pool.query("SELECT * FROM sales WHERE id=$1",[id])).rows[0];
  const lines=(await pool.query(
    `SELECT l.*,COALESCE((SELECT sum(returned_qty) FROM adjustments a WHERE a.sale_line_id=l.id),0) AS returned_qty
     FROM sale_lines l WHERE sale_id=$1`,[id])).rows;
  res.json({sale,lines});
}));
