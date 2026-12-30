import { Router } from "express";
import { z } from "zod";
import { pool } from "../../shared/db/client.js";
import { requireAuth,requireRole } from "../../shared/auth/index.js";
import { asyncHandler } from "../../shared/http/asyncHandler.js";
import { BadRequestError } from "../../shared/errors/index.js";
export const periodRouter=Router();
periodRouter.get("/dress-performance",requireAuth,requireRole("owner","counter"),asyncHandler(async(req,res)=>{
  const q=z.object({from:z.string().date(),to:z.string().date(),pieceId:z.string().uuid().optional()}).parse(req.query);
  if(q.to<q.from)throw new BadRequestError("End date must not be before start date");
  const {rows}=await pool.query(
    `WITH bounds AS (
       SELECT $1::date::timestamp AT TIME ZONE timezone AS start_at,($2::date+1)::timestamp AT TIME ZONE timezone AS end_at FROM business_settings WHERE id=1
     ), uses AS (
       SELECT e.piece_id,count(DISTINCT e.rental_id)::int AS uses FROM rental_piece_events e CROSS JOIN bounds b
       WHERE e.event_type='handover' AND e.occurred_at>=b.start_at AND e.occurred_at<b.end_at
         AND NOT EXISTS(SELECT 1 FROM rental_piece_events rev WHERE rev.reverses_event_id=e.id AND rev.event_type='handover_reversal') GROUP BY e.piece_id
     ), collections AS (
       SELECT r.piece_id,SUM(CASE WHEN p.direction='receipt' THEN a.amount_paise ELSE -a.amount_paise END)::bigint AS amount
       FROM rentals r JOIN charges c ON c.rental_id=r.id JOIN payment_allocations a ON a.charge_id=c.id
       JOIN customer_payments p ON p.id=a.customer_payment_id CROSS JOIN bounds b
       WHERE c.charge_category IN('rental_fee','credit_reversal') AND r.actual_pickup_at IS NOT NULL AND r.actual_pickup_at<b.end_at
       AND p.occurred_at>=b.start_at AND p.occurred_at<b.end_at GROUP BY r.piece_id
     ) SELECT p.id,p.piece_code,COALESCE(u.uses,0) AS times_rented,COALESCE(c.amount,0)::bigint AS fee_collections_paise
     FROM rental_pieces p LEFT JOIN uses u ON u.piece_id=p.id LEFT JOIN collections c ON c.piece_id=p.id
     WHERE ($3::uuid IS NULL OR p.id=$3) ORDER BY COALESCE(u.uses,0) DESC,p.piece_code`,[q.from,q.to,q.pieceId??null]);
  res.json({dresses:rows,from:q.from,to:q.to,countBasis:"Actual handover time",collectionBasis:"Receipt/refund time; excludes future uses beyond the period end, tax and deposits"});
}));
