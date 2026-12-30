import type { DbClient } from "../db/client.js";
import { BadRequestError } from "../errors/index.js";

export async function lockedChargeBalance(client: DbClient, chargeId: string) {
  await client.query("SELECT id FROM charges WHERE id=$1 FOR UPDATE", [chargeId]);
  const { rows } = await client.query("SELECT * FROM charge_balances WHERE id=$1", [chargeId]);
  if (!rows[0]) throw new BadRequestError("Charge was not found");
  const charge = rows[0];
  const source = await client.query(
    `SELECT due_paise FROM source_balances WHERE sale_id=$1::uuid OR rental_id=$2::uuid OR custom_order_id=$3::uuid`,
    [charge.sale_id,charge.rental_id,charge.custom_order_id],
  );
  charge.balance_paise = Math.min(Number(charge.balance_paise), Number(source.rows[0]?.due_paise ?? 0));
  return charge;
}

export async function recordAllocatedPayment(client: DbClient, input: {
  chargeId: string; customerId: string; amountPaise: number;
  method: string; reference?: string; actorId: string; actionId?: string | null;
  direction?: "receipt" | "refund";
}) {
  const charge = await lockedChargeBalance(client, input.chargeId);
  if (charge.customer_id !== input.customerId) throw new BadRequestError("Customer does not own this charge");
  const direction = input.direction ?? "receipt";
  const available = direction === "receipt" ? Number(charge.balance_paise) : Number(charge.cash_paid_paise);
  if (!Number.isSafeInteger(input.amountPaise) || input.amountPaise <= 0 || input.amountPaise > available) {
    throw new BadRequestError(`Amount exceeds the ${direction === "receipt" ? "outstanding" : "refundable cash"} balance (${available} paise)`);
  }
  const { rows } = await client.query(
    `INSERT INTO customer_payments(customer_id,direction,method,reference_text,amount_paise,action_request_id,created_by)
     VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [input.customerId,direction,input.method,input.reference ?? "",input.amountPaise,input.actionId ?? null,input.actorId],
  );
  await client.query(
    "INSERT INTO payment_allocations(customer_payment_id,charge_id,amount_paise,created_by) VALUES($1,$2,$3,$4)",
    [rows[0].id,input.chargeId,input.amountPaise,input.actorId],
  );
  return rows[0].id as string;
}

export async function recordSourcePayment(client:DbClient,input:{source:"rental_id"|"custom_order_id";sourceId:string;customerId:string;amountPaise:number;method:string;actorId:string;actionId?:string|null;reference?:string;direction?:"receipt"|"refund"}){
  const sourceTable=input.source==="rental_id"?"rentals":"custom_orders";
  await client.query(`SELECT id FROM ${sourceTable} WHERE id=$1 FOR UPDATE`,[input.sourceId]);
  await client.query(`SELECT id FROM charges WHERE ${input.source}=$1 ORDER BY id FOR UPDATE`,[input.sourceId]);
  const charges=(await client.query(`SELECT * FROM charge_balances WHERE ${input.source}=$1 ORDER BY posted_at,id`,[input.sourceId])).rows;
  const direction=input.direction??"receipt";
  const available=direction==="receipt"?Math.max(0,charges.reduce((s,c)=>s+Number(c.balance_paise),0)):charges.reduce((s,c)=>s+Number(c.cash_paid_paise),0);
  if(!Number.isSafeInteger(input.amountPaise)||input.amountPaise<=0||input.amountPaise>available)throw new BadRequestError(`Amount exceeds the source ${direction==="receipt"?"balance":"cash collected"} (${available} paise)`);
  const id=(await client.query("INSERT INTO customer_payments(customer_id,direction,method,reference_text,amount_paise,action_request_id,created_by) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id",[input.customerId,direction,input.method,input.reference??"",input.amountPaise,input.actionId??null,input.actorId])).rows[0].id;
  let remaining=input.amountPaise;
  for(const c of charges){
    const share=Math.min(remaining,Math.max(0,Number(direction==="receipt"?c.balance_paise:c.cash_paid_paise)));
    if(share>0)await client.query("INSERT INTO payment_allocations(customer_payment_id,charge_id,amount_paise,created_by) VALUES($1,$2,$3,$4)",[id,c.id,share,input.actorId]);
    remaining-=share;if(remaining===0)break;
  }
  if(remaining!==0)throw new BadRequestError("Could not allocate this source payment");
  return id as string;
}
