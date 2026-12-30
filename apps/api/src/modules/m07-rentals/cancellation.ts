import { Router } from "express";
import { z } from "zod";
import { withTransaction } from "../../shared/db/client.js";
import { requireAuth,requireRole } from "../../shared/auth/index.js";
import { asyncHandler,getIdempotencyKey } from "../../shared/http/asyncHandler.js";
import { withIdempotency } from "../../shared/http/idempotency.js";
import { recordSourcePayment } from "../../shared/money/balances.js";
import { createImmutableDocument } from "../../shared/money/documents.js";
import { enqueueOutboxEvent } from "../../shared/outbox/index.js";
import { writeAudit } from "../../shared/audit/index.js";
import { BadRequestError,ConflictError,NotFoundError } from "../../shared/errors/index.js";

export const rentalCancellationRouter=Router();
rentalCancellationRouter.post("/:id/cancel",requireAuth,requireRole("owner"),asyncHandler(async(req,res)=>{
  const body=z.object({reason:z.string().min(2).max(400),cancellationFeePaise:z.number().int().min(0).default(0),
    refundFeePaise:z.number().int().min(0).default(0),refundDepositPaise:z.number().int().min(0).default(0),
    refundMethod:z.enum(["cash","upi","bank_other"]).default("cash")}).parse(req.body);
  const outcome=await withTransaction(client=>withIdempotency(client,{scope:"rentals.cancel",key:getIdempotencyKey(req),payload:{id:req.params.id,...body},actorId:req.staff!.id},async(actionId)=>{
    const r=(await client.query("SELECT * FROM rentals WHERE id=$1 FOR UPDATE",[req.params.id])).rows[0];
    if(!r) throw new NotFoundError("Rental not found");
    if(r.status!=="reserved") throw new ConflictError("Only unpicked bookings can be cancelled");
    const charge=(await client.query("SELECT * FROM charges WHERE rental_id=$1 AND charge_category='rental_fee' FOR UPDATE",[r.id])).rows[0];
    if(body.cancellationFeePaise>Number(charge.amount_paise)) throw new BadRequestError("Cancellation charge exceeds the agreed fee");
    const held=Number((await client.query("SELECT COALESCE(sum(CASE WHEN entry_type='receipt' THEN amount_paise ELSE -amount_paise END),0) AS held FROM deposit_entries WHERE rental_id=$1",[r.id])).rows[0].held);
    if(body.refundDepositPaise!==held) throw new BadRequestError(`Refund the held deposit (${held} paise); record approved cancellation charges separately`);
    if(body.refundFeePaise>0) await recordSourcePayment(client,{source:"rental_id",sourceId:r.id,customerId:r.customer_id,amountPaise:body.refundFeePaise,
      direction:"refund",method:body.refundMethod,reference:body.reason,actorId:req.staff!.id,actionId});
    const reversal=Number((await client.query("SELECT charged_paise FROM source_balances WHERE rental_id=$1",[r.id])).rows[0].charged_paise)-body.cancellationFeePaise;
    if(reversal>0) await client.query(
      `INSERT INTO charges(customer_id,rental_id,charge_category,amount_paise,description,reverses_charge_id,created_by)
       VALUES($1,$2,'credit_reversal',$3,$4,$5,$6)`,[r.customer_id,r.id,-reversal,body.reason,charge.id,req.staff!.id]);
    if(held>0) await client.query("INSERT INTO deposit_entries(rental_id,entry_type,method,amount_paise,reference_text,created_by) VALUES($1,'refund',$2,$3,$4,$5)",[r.id,body.refundMethod,held,body.reason,req.staff!.id]);
    await client.query("UPDATE rentals SET status='cancelled',schedule_revision=schedule_revision+1,version=version+1,updated_at=now() WHERE id=$1",[r.id]);
    await client.query("INSERT INTO rental_piece_events(piece_id,rental_id,event_type,note,created_by) VALUES($1,$2,'cancelled',$3,$4)",[r.piece_id,r.id,body.reason,req.staff!.id]);
    await enqueueOutboxEvent(client,{eventKey:`rental_cancelled:${r.id}:v${r.schedule_revision+1}`,eventType:"rental_cancelled",sourceTable:"rentals",sourceId:r.id,sourceRevision:r.schedule_revision+1});
    await writeAudit(client,{actorId:req.staff!.id,module:"m07",action:"cancel_and_adjust",sourceTable:"rentals",sourceId:r.id,changes:body});
    const doc=await createImmutableDocument(client,{documentType:"rental_cancellation_note",customerId:r.customer_id,sourceId:r.id,
      lines:[{description:body.reason}],totals:{cancellationFeePaise:body.cancellationFeePaise,refundFeePaise:body.refundFeePaise,refundDepositPaise:held},createdBy:req.staff!.id});
    return {id:r.id,status:"cancelled",documentId:doc.id};
  }));
  res.json(outcome);
}));
