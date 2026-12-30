import { useState } from "react";
import { useMutation,useQuery,useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { apiFetch,fmtDateTime,fmtINR } from "../../lib/api";
import { Dialog,Field,Notice,PaymentMethod,SaveGuidance,type SaveIssue,toPaise } from "../../components/WorkflowUI";
import { DocumentPreview } from "../../components/DocumentPreview";

export function CustomerRecord({customerId,onClose,rentalId,bookingNumber}:{customerId:string;onClose:()=>void;rentalId?:string;bookingNumber?:string}){
  const qc=useQueryClient();const [charge,setCharge]=useState("");const [amount,setAmount]=useState("");const [method,setMethod]=useState(rentalId?"":"upi");const [receipt,setReceipt]=useState<string|null>(null);
  const history=useQuery({queryKey:["customer-history",customerId],queryFn:()=>apiFetch<any>(`/api/customers/${customerId}/history`)});
  const charges=useQuery({queryKey:["customer-charges",customerId],queryFn:()=>apiFetch<{charges:any[]}>(`/api/payments/charges?customerId=${customerId}`)});
  const matching=charges.data?.charges.filter(c=>Number(c.collectible_paise)>0&&(!rentalId||c.rental_id===rentalId))??[];
  const selectedCharge=matching.find(c=>c.id===charge)??(matching.length===1&&rentalId?matching[0]:undefined);
  const pay=useMutation({mutationFn:()=>apiFetch<any>("/api/payments",{method:"POST",idempotencyKey:crypto.randomUUID(),body:JSON.stringify({customerId,chargeId:selectedCharge?.id,amountPaise:toPaise(amount),method})}),onSuccess:r=>{setAmount("");setReceipt(r.result.id);void qc.invalidateQueries();}});
  if(receipt)return <DocumentPreview sourceId={receipt} onClose={()=>setReceipt(null)}/>;
  const numericAmount=Number(amount)*100;
  const issue:SaveIssue|undefined=!selectedCharge
    ? {message:"Choose the charge to pay.",target:"collection-charge"}
    :!(numericAmount>0&&Math.round(numericAmount)<=Number(selectedCharge.collectible_paise))
      ? {message:"Enter the amount received, up to the balance on this charge.",target:"collection-amount"}
      :!method?{message:"Choose how the customer paid.",target:"collection-method"}:undefined;
  const customerName=history.data?.customer.full_name;
  return <Dialog title={rentalId?(customerName||"Collect balance"):(customerName??"Customer history")} onClose={onClose}>
    <Notice error={history.error??charges.error??pay.error}/>
    {history.data&&<div className="space-y-5">
      {!rentalId&&<p className="text-sm">{history.data.customer.phone_raw}<br/>{history.data.customer.address}</p>}
      <div className="bg-amber-50 p-4 rounded-lg text-sm">
        {rentalId&&<p className="text-stone-600 mb-1">Booking {bookingNumber}</p>}
        {rentalId?"Balance due":"Outstanding"} <strong>{rentalId&&charges.isPending?"Checking…":fmtINR(rentalId?Number(matching[0]?.source_due_paise??0):history.data.balanceSummary.balanceDuePaise)}</strong>
      </div>
      {rentalId&&!matching.length&&charges.isSuccess&&<p role="status">No outstanding balance for this booking.</p>}
      {(!rentalId||matching.length>0)&&<form className="space-y-3" onSubmit={e=>{e.preventDefault();if(!issue&&!pay.isPending)pay.mutate();}}>
        <h3 className="font-semibold text-sm">Collect an outstanding payment</h3>
        {rentalId&&matching.length===1&&selectedCharge?<div className="collection-charge">
          <span className="text-sm text-stone-600">Charge</span>
          <strong>{selectedCharge.description} · {fmtINR(selectedCharge.collectible_paise)}</strong>
        </div>:<div id="collection-charge"><Field label="Charge / order"><select required value={selectedCharge?.id??""} onChange={e=>{
          const next=matching.find(c=>c.id===e.target.value);
          setCharge(e.target.value);
          setAmount(!rentalId&&next?String(Number(next.collectible_paise)/100):"");
        }}><option value="">Choose outstanding charge</option>{matching.map(c=><option key={c.id} value={c.id}>
          {rentalId?c.description:`${c.source_reference??"Reference unavailable"} · ${c.source_date?fmtDateTime(c.source_date):"Date unavailable"} · ${c.description}`} — {fmtINR(c.collectible_paise)}
        </option>)}</select></Field></div>}
        <div id="collection-amount"><Field label="Amount collected now (₹)"><input required min="0.01" max={selectedCharge?Number(selectedCharge.collectible_paise)/100:undefined}
          step="0.01" type="number" value={amount} onChange={e=>setAmount(e.target.value)}/></Field></div>
        <div id="collection-method">{rentalId?<Field label="Payment method"><select required value={method} onChange={e=>setMethod(e.target.value)}>
          <option value="">Choose payment method</option><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank_other">Bank / other</option>
        </select></Field>:<PaymentMethod value={method} onChange={setMethod}/>}</div>
        <SaveGuidance issue={issue}/>
        <button className="btn" disabled={pay.isPending||!!issue}>{pay.isPending?"Saving…":"Save payment and receipt"}</button>
      </form>}
    {!rentalId&&<>
    <section><h3 className="text-sm font-semibold mb-2">Rentals</h3>{history.data.rentals.map((r:any)=><p key={r.id} className="text-sm py-2 border-t"><Link className="text-rose-700" to={`/rentals?booking=${r.id}`} onClick={onClose}>{r.booking_number} · {r.piece_code}</Link><br/><span className="text-xs text-stone-500">{fmtDateTime(r.scheduled_pickup_at)} · {r.status}</span></p>)}</section>
    <section><h3 className="text-sm font-semibold mb-2">Custom orders</h3>{history.data.customOrders.map((o:any)=><p key={o.id} className="text-sm py-2 border-t"><Link className="text-rose-700" to={`/custom-orders?order=${o.id}`} onClick={onClose}>{o.order_number} · {o.stage}</Link></p>)}</section>
    <section><h3 className="text-sm font-semibold mb-2">Payments and refunds</h3>{history.data.payments.map((p:any)=><div key={p.id} className="text-sm flex justify-between gap-3 py-2 border-t"><span>{fmtDateTime(p.occurred_at)} · {p.direction} · {p.method}</span><strong>{fmtINR(p.amount_paise)}</strong></div>)}</section>
    <section><h3 className="text-sm font-semibold mb-2">Deposit movements (separate)</h3>{history.data.deposits.map((d:any)=><p key={d.id} className="text-sm py-2 border-t">{d.booking_number} · {d.entry_type} · {fmtINR(d.amount_paise)}</p>)}</section>
    </>}
  </div>}</Dialog>;
}
