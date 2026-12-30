import {CustomerRecord} from "../customers/CustomerRecord";
import {ProductPhoto} from "../products-stock/ProductPhoto";
import { useEffect,useState } from "react";

import { useMutation,useQuery,useQueryClient } from "@tanstack/react-query";

import { Link,useSearchParams } from "react-router-dom";

import { apiFetch,fmtDateTime,fmtINR } from "../../lib/api";

import { useAuth } from "../../lib/auth";

import { Dialog,Empty,Field,Notice,Panel,PaymentMethod,State,localDateInput,toPaise,uploadFile } from "../../components/WorkflowUI";

import { DocumentPreview } from "../../components/DocumentPreview";



export function RentalsPage(){

  const qc=useQueryClient();const {staff}=useAuth();const [params,setParams]=useSearchParams();const creating=params.get("new")==="1";const [search,setSearch]=useState("");

  const [customer,setCustomer]=useState("");const [piece,setPiece]=useState("");const [pickup,setPickup]=useState("");const [ret,setRet]=useState("");

  const [fee,setFee]=useState("");const [advance,setAdvance]=useState("0");const [deposit,setDeposit]=useState("0");const [method,setMethod]=useState("upi");

  const [filter,setFilter]=useState(params.get("status")??"");const [message,setMessage]=useState("");const [dialog,setDialog]=useState<{r:any;kind:string}|null>(null);const [document,setDocument]=useState<string|null>(null);

  const [collection,setCollection]=useState<any|null>(null);
  const rentals=useQuery({queryKey:["rentals",filter],queryFn:()=>apiFetch<{rentals:any[]}>(`/api/rentals?status=${filter}`),refetchInterval:30000});
  const activeRecord=params.get("booking");
  const linkedReady=!!rentals.data?.rentals.some(row=>row.id===activeRecord);
  useEffect(()=>{
    if(!activeRecord||!linkedReady)return;
    const frame=requestAnimationFrame(()=>window.document.getElementById(`booking-${activeRecord}`)?.scrollIntoView({block:"start"}));
    return()=>cancelAnimationFrame(frame);
  },[activeRecord,linkedReady]);


  const customers=useQuery({queryKey:["customers"],queryFn:()=>apiFetch<{customers:any[]}>("/api/customers")});

  const pieces=useQuery({queryKey:["pieces"],queryFn:()=>apiFetch<{pieces:any[]}>("/api/inventory/pieces")});

  const datesValid=!!pickup&&!!ret&&new Date(ret)>new Date(pickup);

  const availability=useQuery({queryKey:["availability",piece,pickup,ret],enabled:!!piece&&datesValid,

    queryFn:()=>apiFetch<any>(`/api/rentals/availability?pieceId=${piece}&pickup=${encodeURIComponent(new Date(pickup).toISOString())}&return=${encodeURIComponent(new Date(ret).toISOString())}`)});

  const refresh=()=>{void qc.invalidateQueries();};

  const reserve=useMutation({mutationFn:()=>apiFetch<any>("/api/rentals/reserve",{method:"POST",idempotencyKey:crypto.randomUUID(),body:JSON.stringify({customerId:customer,pieceId:piece,

    scheduledPickupAt:new Date(pickup).toISOString(),scheduledReturnAt:new Date(ret).toISOString(),agreedRentalFeePaise:toPaise(fee),advancePaise:toPaise(advance),depositPaise:toPaise(deposit),paymentMethod:method})}),

    onSuccess:r=>{setFilter("reserved");setSearch("");setParams({booking:r.result.id});setCustomer("");setPiece("");setPickup("");setRet("");setFee("");setAdvance("0");setDeposit("0");setMessage(`Booking ${r.result.bookingNumber} saved.`);refresh();setDocument(r.result.id);}});

  return <div className="space-y-6"><div className="page-heading"><div><h1 className="text-2xl font-semibold">Rent a dress</h1><p className="text-sm text-stone-500 mt-1">Book a physical outfit, collect the balance at pickup, then inspect and settle its return.</p></div><button className="btn" onClick={()=>setParams({new:"1"})}>+ New reservation</button></div>

    <Notice error={rentals.error??customers.error??pieces.error??reserve.error} message={message}/>

    {creating&&<Dialog title="New reservation" onClose={()=>{if(!reserve.isPending)setParams({});}}><p className="help-copy mt-0 mb-5">Check dates first. Your rental fee and refundable deposit are tracked separately.</p><Notice error={reserve.error}/>

      <form className="grid md:grid-cols-4 gap-4" onSubmit={e=>{e.preventDefault();reserve.mutate();}}>

        <Field label="Customer"><select required value={customer} onChange={e=>setCustomer(e.target.value)}><option value="">Choose customer</option>{customers.data?.customers.map(c=><option key={c.id} value={c.id}>{c.full_name}</option>)}</select></Field>

        <Field label="Physical dress"><select required value={piece} onChange={e=>{setPiece(e.target.value);const p=pieces.data?.pieces.find(p=>p.id===e.target.value);if(p?.rental_fee_paise!=null)setFee(String(Number(p.rental_fee_paise)/100));if(p?.deposit_paise!=null)setDeposit(String(Number(p.deposit_paise)/100));}}><option value="">Choose dress</option>{pieces.data?.pieces.filter(p=>p.maintenance_state!=="retired").map(p=><option key={p.id} value={p.id}>{p.piece_code} — {p.product_name}</option>)}</select></Field><ProductPhoto id={pieces.data?.pieces.find(p=>p.id===piece)?.product_id}/>

        <Field label="Pickup date and time"><input type="datetime-local" required value={pickup} onChange={e=>setPickup(e.target.value)}/></Field>

        <Field label="Return date and time"><input type="datetime-local" min={pickup} required value={ret} onChange={e=>setRet(e.target.value)}/></Field>

        <Field label="Agreed rental fee (₹)"><input type="number" min="0" step="0.01" required value={fee} onChange={e=>setFee(e.target.value)}/></Field>

        <Field label="Rental advance collected (₹)"><input type="number" min="0" step="0.01" required value={advance} onChange={e=>setAdvance(e.target.value)}/></Field>

        <Field label="Refundable deposit collected (₹)"><input type="number" min="0" step="0.01" required value={deposit} onChange={e=>setDeposit(e.target.value)}/></Field>

        <PaymentMethod value={method} onChange={setMethod}/>

        <div className="md:col-span-4 booking-preview"><span>Collect now <strong>{fmtINR(Math.round((Number(advance||0)+Number(deposit||0))*100))}</strong></span><span>Fee balance at pickup <strong>{fmtINR(Math.round((Number(fee||0)-Number(advance||0))*100))}</strong></span></div>{Number(advance)>Number(fee)&&<p role="alert" className="md:col-span-4 text-rose-700 text-xs">The advance cannot exceed the rental fee.</p>}<div className="md:col-span-4 flex flex-wrap justify-between items-center gap-3"><div className="text-sm">{availability.isFetching?"Checking dates…":availability.data?<span className={availability.data.available?"text-emerald-700":"text-rose-700"}>{availability.data.available?`No conflicting booking. Cleaning buffer: ${availability.data.cleaningBufferHours} hours.`:"This dress conflicts with an existing booking. Choose other dates."}</span>:"Select a dress and dates to check availability."}</div><button className="btn" disabled={reserve.isPending||!datesValid||availability.isFetching||!availability.data?.available||Number(advance)>Number(fee)}>Reserve and save receipt</button></div>

      </form>

    </Dialog>}

    <Panel title="Bookings"><div className="flex flex-wrap gap-2 mb-4">{["","reserved","picked_up","returned","settled","cancelled"].map(s=><button key={s} className={filter===s?"btn":"btn-secondary"} onClick={()=>setFilter(s)}>{s?s.replaceAll("_"," "):"All bookings"}</button>)}</div>

      <label className="list-search mb-4"><input aria-label="Search bookings" placeholder="Find a customer, booking or dress code…" value={search} onChange={e=>setSearch(e.target.value)}/></label><div className="overflow-x-auto"><table className="data-table responsive-rentals"><thead><tr><th>Booking / customer</th><th>Dress</th><th>Dates</th><th>State</th><th>Money</th><th>Actions</th></tr></thead><tbody>{rentals.data?.rentals.filter(r=>`${r.booking_number} ${r.customer_name} ${r.piece_code}`.toLowerCase().includes(search.toLowerCase())).map(r=><tr id={`booking-${r.id}`} key={r.id} className={params.get("booking")===r.id?"bg-rose-50":""}>

        <td><strong>{r.booking_number}</strong><p className="text-stone-500 mt-1">{r.customer_name}</p></td><td><Link className="text-rose-700 font-medium" to={`/dresses/${r.piece_id}`}>{r.piece_code}</Link></td>

        <td className="text-xs"><p>Pickup: {fmtDateTime(r.scheduled_pickup_at)}</p><p className="mt-1">Return: {fmtDateTime(r.scheduled_return_at)}</p></td><td><State value={r.status==="settled"?"return settled":r.status}/></td>

        <td className="money"><p className={Number(r.customer_due_paise)>0?"text-amber-800 font-semibold":""}>{Number(r.customer_due_paise)>0?`Payment due: ${fmtINR(r.customer_due_paise)}`:"No payment due"}</p><p className="text-xs text-stone-500 mt-1">Deposit: {fmtINR(r.deposit_held_paise)}</p></td><td><div className="flex gap-2 flex-wrap">

          {r.status==="reserved"&&<><button className="btn" onClick={()=>setDialog({r,kind:"pickup"})}>Pick up</button><button className="btn-secondary" onClick={()=>setDialog({r,kind:"reschedule"})}>Change dates</button>{staff?.role==="owner"&&<button className="btn-danger" onClick={()=>setDialog({r,kind:"cancel"})}>Cancel</button>}</>}

          {r.status==="picked_up"&&<><button className="btn" onClick={()=>setDialog({r,kind:"return"})}>Record return</button><button className="btn-secondary" onClick={()=>setDialog({r,kind:"reschedule"})}>Extend return date</button></>}

          {r.status==="returned"&&<button className="btn" onClick={()=>setDialog({r,kind:"settle"})}>Settle deposit</button>}

          {r.status!=="reserved"&&Number(r.customer_due_paise)>0&&r.customer_id&&
            <button className="btn-secondary" onClick={()=>setCollection(r)}>Collect balance</button>}
          <button className="btn-secondary" onClick={()=>setDocument(r.id)}>Receipts</button></div></td></tr>)}</tbody></table></div>

      {rentals.data?.rentals.filter(r=>`${r.booking_number} ${r.customer_name} ${r.piece_code}`.toLowerCase().includes(search.toLowerCase())).length===0&&<Empty>No bookings in this view. Create a reservation above.</Empty>}

    </Panel>

    {dialog&&<RentalAction {...dialog} owner={staff?.role==="owner"} onClose={()=>setDialog(null)} onSaved={()=>{setDialog(null);refresh();setMessage("Booking updated.");}}/>}

    {collection&&<CustomerRecord customerId={collection.customer_id} rentalId={collection.id} bookingNumber={collection.booking_number} onClose={()=>setCollection(null)}/>}
    {document&&<DocumentPreview sourceId={document} onClose={()=>setDocument(null)}/>}

  </div>;

}



function RentalAction({r,kind,owner,onClose,onSaved}:{r:any;kind:string;owner:boolean;onClose:()=>void;onSaved:()=>void}){

  const [amount,setAmount]=useState(String(Number(r.customer_due_paise)/100));const [method,setMethod]=useState("upi");const [condition,setCondition]=useState("");

  const [damage,setDamage]=useState("0");const [deduct,setDeduct]=useState("0");const [reason,setReason]=useState("");

  const [pickup,setPickup]=useState(localDateInput(r.scheduled_pickup_at));const [ret,setRet]=useState(localDateInput(r.scheduled_return_at));

  const [ready,setReady]=useState("");const [cancelFee,setCancelFee]=useState("0");

  const [photos,setPhotos]=useState<string[]>([]);const [uploading,setUploading]=useState(false);const [uploadError,setUploadError]=useState<string|null>(null);

  const held=Number(r.deposit_held_paise);const deduction=Number(deduct||0)*100;

  const titles:Record<string,string>={pickup:"Inspect and hand over",return:"Inspect returned dress",settle:"Settle refundable deposit",reschedule:"Change booking dates",cancel:"Cancel booking and review refunds"};

  const action=useMutation({mutationFn:()=>{

    let body:Record<string,unknown>={};

    if(kind==="pickup")body={collectFeePaise:toPaise(amount),paymentMethod:method,conditionSummary:condition,accessories:r.accessories_json??[],photoFileIds:photos};

    if(kind==="return")body={conditionSummary:condition,damageNotes:reason,startCleaning:true,expectedReadyAt:ready?new Date(ready).toISOString():null,photoFileIds:photos};

    if(kind==="settle")body={damageChargePaise:toPaise(damage),damageReason:reason||"Approved inspection charge",depositDeductPaise:toPaise(deduct),depositRefundPaise:held-toPaise(deduct),refundMethod:method};

    if(kind==="reschedule")body={scheduledPickupAt:new Date(pickup).toISOString(),scheduledReturnAt:new Date(ret).toISOString()};

    if(kind==="cancel")body={reason,cancellationFeePaise:toPaise(cancelFee),refundFeePaise:Math.max(0,Number(r.total_paid_paise)-toPaise(cancelFee)),refundDepositPaise:held,refundMethod:method};

    return apiFetch(`/api/rentals/${r.id}/${kind}`,{method:"POST",idempotencyKey:crypto.randomUUID(),body:JSON.stringify(body)});

  },onSuccess:onSaved});

  return <Dialog title={`${titles[kind]} · ${r.booking_number}`} onClose={onClose}><form className="space-y-4" onSubmit={e=>{e.preventDefault();action.mutate();}}><Notice error={action.error??uploadError}/>

    {kind==="pickup"&&<><p className="text-sm">Rental balance to collect: <strong>{fmtINR(r.customer_due_paise)}</strong>. Deposit already held: {fmtINR(held)}.</p><Field label="Rental balance collected (₹)"><input required type="number" step="0.01" min="0" value={amount} onChange={e=>setAmount(e.target.value)}/></Field></>}

    {["pickup","return"].includes(kind)&&<Field label="Condition and accessories checked"><textarea required value={condition} onChange={e=>setCondition(e.target.value)}/></Field>}

    {["pickup","return"].includes(kind)&&<Field label="Inspection photographs (optional)"><input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={async e=>{setUploading(true);try{const uploaded=await Promise.all(Array.from(e.target.files??[]).slice(0,10).map(f=>uploadFile(f)));setPhotos(uploaded.map(p=>p.id));setUploadError(null);}catch(err){setUploadError(err instanceof Error?err.message:"Photo upload failed");}finally{setUploading(false);}}}/></Field>}

    {kind==="return"&&<><Field label="Damage / missing accessory notes"><textarea value={reason} onChange={e=>setReason(e.target.value)}/></Field><Field label="Cleaning expected to finish"><input type="datetime-local" value={ready} onChange={e=>setReady(e.target.value)}/></Field><p className="text-xs text-stone-500">The dress enters Cleaning. Inspect it and mark care complete before another handover.</p></>}

    {kind==="settle"&&<><p className="text-sm">Held deposit: <strong>{fmtINR(held)}</strong></p><Field label="Approved damage charge (₹)" hint={owner?"Record the agreed inspection charge.":"An owner must approve damage charges."}><input disabled={!owner} required min="0" step="0.01" type="number" value={damage} onChange={e=>setDamage(e.target.value)}/></Field><Field label="Deduct from deposit (₹)"><input required min="0" max={Math.min(held/100,Number(damage))} step="0.01" type="number" value={deduct} onChange={e=>setDeduct(e.target.value)}/></Field><Field label="Charge reason"><input value={reason} onChange={e=>setReason(e.target.value)}/></Field><p className="text-sm font-medium">Refund now: {fmtINR(held-deduction)}</p></>}

    {kind==="reschedule"&&<div className="grid sm:grid-cols-2 gap-3"><Field label="New pickup"><input required type="datetime-local" value={pickup} onChange={e=>setPickup(e.target.value)}/></Field><Field label="New return"><input required type="datetime-local" min={pickup} value={ret} onChange={e=>setRet(e.target.value)}/></Field></div>}

    {kind==="cancel"&&<><Field label="Cancellation reason"><textarea required minLength={2} value={reason} onChange={e=>setReason(e.target.value)}/></Field><Field label="Approved cancellation fee retained (₹)"><input required type="number" min="0" max={Number(r.agreed_rental_fee_paise)/100} step="0.01" value={cancelFee} onChange={e=>setCancelFee(e.target.value)}/></Field><p className="text-sm">Refund rental payments: {fmtINR(Math.max(0,Number(r.total_paid_paise)-Number(cancelFee||0)*100))}<br/>Refund deposit: {fmtINR(held)}</p></>}

    {["pickup","settle","cancel"].includes(kind)&&<PaymentMethod value={method} onChange={setMethod}/>}

    <div className="flex gap-2 pt-2"><button disabled={action.isPending||uploading} className="btn">Confirm {kind==="settle"?"settlement":kind}</button><button className="btn-secondary" type="button" onClick={onClose}>Back</button></div>

  </form></Dialog>;

}

