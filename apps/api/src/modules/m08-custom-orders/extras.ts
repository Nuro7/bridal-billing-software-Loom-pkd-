import { Router } from "express";
import { z } from "zod";
import { pool,withTransaction } from "../../shared/db/client.js";
import { requireAuth,requireRole } from "../../shared/auth/index.js";
import { asyncHandler,getIdempotencyKey } from "../../shared/http/asyncHandler.js";
import { withIdempotency } from "../../shared/http/idempotency.js";
import { recordSourcePayment } from "../../shared/money/balances.js";
import { createImmutableDocument } from "../../shared/money/documents.js";
import { enqueueOutboxEvent } from "../../shared/outbox/index.js";
import { writeAudit } from "../../shared/audit/index.js";
import { BadRequestError,ConflictError,NotFoundError } from "../../shared/errors/index.js";
import { priceWithConfiguredTax } from "../../shared/money/tax.js";
export const customExtras=Router();customExtras.use(requireAuth);
customExtras.get("/tailors",requireRole("owner","counter"),asyncHandler(async(_req,res)=>{
  res.json({tailors:(await pool.query("SELECT id,full_name FROM staff WHERE role='tailor' AND is_active ORDER BY full_name")).rows});
}));
customExtras.patch("/:id/price",requireRole("owner"),asyncHandler(async(req,res)=>{
  const body=z.object({amountPaise:z.number().int().min(0),reason:z.string().min(2).max(400)}).parse(req.body);
  const outcome=await withTransaction(c=>withIdempotency(c,{scope:"custom.final_price",key:getIdempotencyKey(req),payload:{id:req.params.id,...body},actorId:req.staff!.id},async()=>{
    const order=(await c.query("SELECT * FROM custom_orders WHERE id=$1 FOR UPDATE",[req.params.id])).rows[0];
    if(!order)throw new NotFoundError("Order not found");if(["delivered","cancelled"].includes(order.stage))throw new ConflictError("Closed order values require a linked correction");
    const priced=await priceWithConfiguredTax(c,body.amountPaise);
    const source=(await c.query("SELECT * FROM source_balances WHERE custom_order_id=$1",[order.id])).rows[0];
    if(priced.totalPaise<Number(source.settled_paise))throw new BadRequestError("Refund the approved excess payment before reducing the order below the amount already collected");
    const existing=(await c.query("SELECT * FROM charges WHERE custom_order_id=$1 ORDER BY posted_at,id FOR UPDATE",[order.id])).rows;
    const currentTax=existing.reduce((sum:number,x:any)=>sum+(x.charge_category==='tax'||x.charge_category==='credit_reversal'&&existing.find((old:any)=>old.id===x.reverses_charge_id)?.charge_category==='tax'?Number(x.amount_paise):0),0);
    for(const [category,difference] of [["custom_order",priced.basePaise-(Number(source.charged_paise)-currentTax)],["tax",priced.taxPaise-currentTax]] as const){
      if(difference===0)continue;
      const original=existing.find((x:any)=>x.charge_category===category);
      await c.query("INSERT INTO charges(customer_id,custom_order_id,charge_category,amount_paise,description,reverses_charge_id,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)",
        [order.customer_id,order.id,difference<0?"credit_reversal":category,difference,body.reason,difference<0?original?.id??null:null,req.staff!.id]);
    }
    await c.query("UPDATE custom_orders SET final_price_paise=$2,tax_paise=$3,updated_at=now(),version=version+1 WHERE id=$1",[order.id,priced.totalPaise,priced.taxPaise]);
    await writeAudit(c,{actorId:req.staff!.id,module:"m08",action:"agree_final_price",sourceTable:"custom_orders",sourceId:order.id,changes:{...body,totalPaise:priced.totalPaise}});
    return {id:order.id,totalPaise:priced.totalPaise};
  }));res.json(outcome);
}));
customExtras.patch("/:id/schedule",requireRole("owner","counter"),asyncHandler(async(req,res)=>{
  const b=z.object({trialDueAt:z.string().datetime().nullable(),deliveryDueAt:z.string().datetime().nullable(),assignedTailorId:z.string().uuid().nullable()}).parse(req.body);
  if(b.trialDueAt&&b.deliveryDueAt&&new Date(b.trialDueAt)>new Date(b.deliveryDueAt))throw new BadRequestError("Trial cannot be after delivery");
  const result=await withTransaction(async c=>{
    const order=(await c.query("SELECT * FROM custom_orders WHERE id=$1 FOR UPDATE",[req.params.id])).rows[0];
    if(!order)throw new NotFoundError("Order not found");if(["delivered","cancelled"].includes(order.stage))throw new ConflictError("Order is closed");
    if(b.assignedTailorId&&!(await c.query("SELECT id FROM staff WHERE id=$1 AND role='tailor' AND is_active",[b.assignedTailorId])).rows[0])throw new BadRequestError("Choose an active tailor");
    const row=(await c.query("UPDATE custom_orders SET trial_due_at=$2,delivery_due_at=$3,assigned_tailor_id=$4,schedule_revision=schedule_revision+1,updated_at=now(),version=version+1 WHERE id=$1 RETURNING *",[order.id,b.trialDueAt,b.deliveryDueAt,b.assignedTailorId])).rows[0];
    await enqueueOutboxEvent(c,{eventKey:`custom_schedule:${order.id}:v${row.schedule_revision}`,eventType:"custom_order_rescheduled",sourceTable:"custom_orders",sourceId:order.id,sourceRevision:row.schedule_revision});
    await writeAudit(c,{actorId:req.staff!.id,module:"m08",action:"reschedule_order",sourceTable:"custom_orders",sourceId:order.id,changes:b});return row;
  });res.json({order:result});
}));
customExtras.post("/:id/cancel",requireRole("owner"),asyncHandler(async(req,res)=>{
  const b=z.object({reason:z.string().min(2).max(400),approvedChargePaise:z.number().int().min(0).default(0),refundPaise:z.number().int().min(0).default(0),method:z.enum(["cash","upi","bank_other"]).default("cash")}).parse(req.body);
  const result=await withTransaction(c=>withIdempotency(c,{scope:"custom.cancel",key:getIdempotencyKey(req),payload:{id:req.params.id,...b},actorId:req.staff!.id},async actionId=>{
    const order=(await c.query("SELECT * FROM custom_orders WHERE id=$1 FOR UPDATE",[req.params.id])).rows[0];
    if(!order)throw new NotFoundError("Order not found");if(["delivered","cancelled"].includes(order.stage))throw new ConflictError("Order is already closed");
    const charge=(await c.query("SELECT * FROM charges WHERE custom_order_id=$1 AND charge_category='custom_order' FOR UPDATE",[order.id])).rows[0];
    const source=(await c.query("SELECT * FROM source_balances WHERE custom_order_id=$1",[order.id])).rows[0];
    if(b.approvedChargePaise>Number(source.charged_paise))throw new BadRequestError("Approved charge exceeds current order value");
    if(b.refundPaise>0)await recordSourcePayment(c,{source:"custom_order_id",sourceId:order.id,customerId:order.customer_id,amountPaise:b.refundPaise,direction:"refund",method:b.method,reference:b.reason,actorId:req.staff!.id,actionId});
    const credit=Number(source.charged_paise)-b.approvedChargePaise;
    if(credit>0)await c.query("INSERT INTO charges(customer_id,custom_order_id,charge_category,amount_paise,description,reverses_charge_id,created_by) VALUES($1,$2,'credit_reversal',$3,$4,$5,$6)",[order.customer_id,order.id,-credit,b.reason,charge.id,req.staff!.id]);
    await c.query("UPDATE custom_orders SET stage='cancelled',schedule_revision=schedule_revision+1,version=version+1,updated_at=now() WHERE id=$1",[order.id]);
    await c.query("INSERT INTO order_stage_history(custom_order_id,from_stage,to_stage,note,created_by) VALUES($1,$2,'cancelled',$3,$4)",[order.id,order.stage,b.reason,req.staff!.id]);
    const doc=await createImmutableDocument(c,{documentType:"custom_cancellation_note",customerId:order.customer_id,sourceId:order.id,lines:[{description:b.reason}],totals:{approvedChargePaise:b.approvedChargePaise,refundPaise:b.refundPaise},createdBy:req.staff!.id});
    await writeAudit(c,{actorId:req.staff!.id,module:"m08",action:"cancel_order",sourceTable:"custom_orders",sourceId:order.id,changes:b});
    return {id:order.id,documentId:doc.id};
  }));res.json(result);
}));
