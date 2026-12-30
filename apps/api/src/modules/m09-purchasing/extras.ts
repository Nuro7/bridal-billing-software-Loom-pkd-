import { Router } from "express";
import { z } from "zod";
import { pool,withTransaction } from "../../shared/db/client.js";
import { requireAuth,requireRole } from "../../shared/auth/index.js";
import { asyncHandler,getIdempotencyKey } from "../../shared/http/asyncHandler.js";
import { withIdempotency } from "../../shared/http/idempotency.js";
import { BadRequestError,NotFoundError } from "../../shared/errors/index.js";
import { writeAudit } from "../../shared/audit/index.js";
export const purchaseExtras=Router();purchaseExtras.use(requireAuth,requireRole("owner"));
purchaseExtras.get("/purchases/:id",asyncHandler(async(req,res)=>{
  const id=z.string().uuid().parse(req.params.id);
  const purchase=(await pool.query("SELECT * FROM purchases WHERE id=$1",[id])).rows[0];
  if(!purchase)throw new NotFoundError("Purchase not found");
  const lines=(await pool.query("SELECT * FROM purchase_lines WHERE purchase_id=$1",[id])).rows;
  const payments=(await pool.query(`SELECT sa.*,sp.method,sp.reference_text,
    COALESCE((SELECT sum(amount_paise) FROM piece_purchase_payment_allocations a WHERE a.supplier_allocation_id=sa.id),0)::bigint AS piece_allocated_paise
    FROM supplier_allocations sa JOIN supplier_payments sp ON sp.id=sa.supplier_payment_id WHERE sa.purchase_id=$1`,[id])).rows;
  const pieces=(await pool.query(`SELECT a.*,p.piece_code,COALESCE((SELECT sum(amount_paise) FROM piece_purchase_payment_allocations x WHERE x.piece_acquisition_id=a.id),0)::bigint AS paid_paise
    FROM piece_acquisitions a JOIN rental_pieces p ON p.id=a.piece_id JOIN purchase_lines l ON l.id=a.purchase_line_id WHERE l.purchase_id=$1`,[id])).rows;
  res.json({purchase,lines,payments,pieces});
}));
purchaseExtras.post("/purchases/:id/pay",asyncHandler(async(req,res)=>{
  const body=z.object({amountPaise:z.number().int().positive(),method:z.enum(["cash","upi","bank_other"]),reference:z.string().max(120).default("")}).parse(req.body);
  const outcome=await withTransaction(c=>withIdempotency(c,{scope:"purchasing.pay",key:getIdempotencyKey(req),payload:{id:req.params.id,...body},actorId:req.staff!.id},async()=>{
    const purchase=(await c.query("SELECT * FROM purchases WHERE id=$1 FOR UPDATE",[req.params.id])).rows[0];
    if(!purchase)throw new NotFoundError("Purchase not found");
    const paid=Number((await c.query("SELECT COALESCE(sum(amount_paise),0) AS paid FROM supplier_allocations WHERE purchase_id=$1",[purchase.id])).rows[0].paid);
    if(purchase.status!=="confirmed"||body.amountPaise>Number(purchase.total_paise)-paid)throw new BadRequestError("Payment exceeds this invoice's remaining balance");
    const pay=(await c.query("INSERT INTO supplier_payments(supplier_id,method,reference_text,amount_paise,created_by) VALUES($1,$2,$3,$4,$5) RETURNING id",[purchase.supplier_id,body.method,body.reference,body.amountPaise,req.staff!.id])).rows[0].id;
    const allocation=(await c.query("INSERT INTO supplier_allocations(supplier_payment_id,purchase_id,amount_paise,created_by) VALUES($1,$2,$3,$4) RETURNING id",[pay,purchase.id,body.amountPaise,req.staff!.id])).rows[0].id;
    await writeAudit(c,{actorId:req.staff!.id,module:"m09",action:"pay_supplier",sourceTable:"purchases",sourceId:purchase.id,changes:body});
    return {id:pay,supplierAllocationId:allocation,remainingDuePaise:Number(purchase.total_paise)-paid-body.amountPaise};
  }));res.status(outcome.replayed?200:201).json(outcome);
}));
