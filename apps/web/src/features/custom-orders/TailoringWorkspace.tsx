import { useEffect,useState } from "react";

import { useMutation,useQuery,useQueryClient } from "@tanstack/react-query";

import { CUSTOM_ORDER_ALLOWED_TRANSITIONS } from "@boutique/shared";

import { useSearchParams } from "react-router-dom";

import { apiFetch,fmtDateTime,fmtINR } from "../../lib/api";

import { useAuth } from "../../lib/auth";

import { Dialog,Empty,Field,Notice,Panel,PaymentMethod,State,toPaise,uploadFile,localDateInput } from "../../components/WorkflowUI";

import { DocumentPreview } from "../../components/DocumentPreview";



export function CustomOrdersPage(){

  const {staff}=useAuth();const isTailor=staff?.role==="tailor";const qc=useQueryClient();const [params,setParams]=useSearchParams();const creating=params.get("new")==="1";const [search,setSearch]=useState("");const [stageFilter,setStageFilter]=useState("active");

  const [customer,setCustomer]=useState("");const [notes,setNotes]=useState("");const [estimate,setEstimate]=useState("");const [advance,setAdvance]=useState("0");

  const [tailor,setTailor]=useState("");const [trial,setTrial]=useState("");const [delivery,setDelivery]=useState("");const [method,setMethod]=useState("upi");

  const [measurements,setMeasurements]=useState<Record<string,string>>({Bust:"",Waist:"",Hip:"","Blouse length":"","Skirt length":""});

  const [unit,setUnit]=useState("inch");const [pendingUnit,setPendingUnit]=useState<string|null>(null);const [reference,setReference]=useState<string|null>(null);const [uploadError,setUploadError]=useState<string|null>(null);const [uploading,setUploading]=useState(false);

  const [action,setAction]=useState<{order:any;kind:string}|null>(null);const [document,setDocument]=useState<string|null>(null);

  const orders=useQuery({queryKey:["custom-orders"],queryFn:()=>apiFetch<{orders:any[]}>("/api/custom-orders"),refetchInterval:30000});
  const activeRecord=params.get("order");
  const linkedReady=!!orders.data?.orders.some(row=>row.id===activeRecord);
  useEffect(()=>{
    if(!activeRecord||!linkedReady)return;
    const frame=requestAnimationFrame(()=>window.document.getElementById(`order-${activeRecord}`)?.scrollIntoView({block:"start"}));
    return()=>cancelAnimationFrame(frame);
  },[activeRecord,linkedReady]);


  const customers=useQuery({queryKey:["customers"],queryFn:()=>apiFetch<{customers:any[]}>("/api/customers"),enabled:!isTailor});

  const tailors=useQuery({queryKey:["tailors"],queryFn:()=>apiFetch<{tailors:any[]}>("/api/custom-orders/tailors"),enabled:!isTailor});

  const create=useMutation({mutationFn:()=>apiFetch("/api/custom-orders",{method:"POST",idempotencyKey:crypto.randomUUID(),body:JSON.stringify({customerId:customer,designNotes:notes,

    estimatePaise:toPaise(estimate),advancePaise:toPaise(advance),assignedTailorId:tailor||null,trialDueAt:trial?new Date(trial).toISOString():null,

    deliveryDueAt:delivery?new Date(delivery).toISOString():null,paymentDueAt:delivery?new Date(delivery).toISOString():null,paymentMethod:method,referenceFileId:reference,

    measurements:Object.entries(measurements).filter(([,value])=>value!=="").map(([fieldName,value])=>({fieldName,value:Number(value),unit}))})}),onSuccess:()=>{setParams({});setNotes("");setReference(null);setCustomer("");setAdvance("0");setEstimate("");setMeasurements({Bust:"",Waist:"",Hip:"","Blouse length":"","Skirt length":""});void qc.invalidateQueries();}});

  return <div className="space-y-6"><div className="page-heading"><div><h1 className="text-2xl font-semibold">Custom tailoring</h1><p className="text-sm text-stone-500 mt-1">Keep the design, measurements, trial notes and delivery commitments together.</p></div>{!isTailor&&<button className="btn" onClick={()=>setParams({new:"1"})}>+ New custom order</button>}</div><Notice error={orders.error??create.error??uploadError}/>

    {!isTailor&&creating&&<Dialog title="New custom order" onClose={()=>{if(!create.isPending)setParams({});}}><Notice error={create.error??uploadError}/><form className="space-y-4" onSubmit={e=>{e.preventDefault();create.mutate();}}>

      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4"><Field label="Customer"><select required value={customer} onChange={e=>setCustomer(e.target.value)}><option value="">Choose customer</option>{customers.data?.customers.map(c=><option key={c.id} value={c.id}>{c.full_name}</option>)}</select></Field>

      <Field label="Assigned tailor"><select value={tailor} onChange={e=>setTailor(e.target.value)}><option value="">Not assigned yet</option>{tailors.data?.tailors.map(t=><option key={t.id} value={t.id}>{t.full_name}</option>)}</select></Field>

      <Field label="Design reference photo"><input type="file" accept="image/png,image/jpeg,image/webp" onChange={async e=>{const f=e.target.files?.[0];if(!f)return;setUploading(true);try{const r=await uploadFile(f);setReference(r.id);setUploadError(null);}catch(err){setUploadError(err instanceof Error?err.message:"Upload failed");}finally{setUploading(false);}}}/></Field>

      <Field label="Trial date and time"><input type="datetime-local" value={trial} onChange={e=>setTrial(e.target.value)}/></Field><Field label="Promised delivery"><input required type="datetime-local" min={trial} value={delivery} onChange={e=>setDelivery(e.target.value)}/></Field><Field label="Agreed estimate (₹)"><input required type="number" min="0" step="0.01" value={estimate} onChange={e=>setEstimate(e.target.value)}/></Field>

      <Field label="Advance collected (₹)"><input required type="number" min="0" step="0.01" value={advance} onChange={e=>setAdvance(e.target.value)}/></Field><PaymentMethod value={method} onChange={setMethod}/><Field label="Measurement unit"><select value={unit} onChange={e=>{if(Object.values(measurements).some(v=>v!==""))setPendingUnit(e.target.value);else setUnit(e.target.value);}}><option value="inch">Inches</option><option value="cm">Centimetres</option></select></Field></div>

      <Field label="Agreed design and special instructions"><textarea required value={notes} onChange={e=>setNotes(e.target.value)}/></Field>

      <div className="grid sm:grid-cols-3 lg:grid-cols-5 gap-3">{Object.entries(measurements).map(([field,value])=><Field key={field} label={`${field} (${unit})`}><input type="number" min="0" step="0.01" value={value} onChange={e=>setMeasurements({...measurements,[field]:e.target.value})}/></Field>)}</div>

      <p className="text-xs text-stone-500">Measurements are saved for this order; later orders keep their own confirmed measurements.</p><button className="btn" disabled={create.isPending||uploading}>Save order and advance</button>

    </form></Dialog>}

    <div className="list-toolbar"><label className="list-search"><input aria-label="Search custom orders" placeholder="Customer name, order number or design…" value={search} onChange={e=>setSearch(e.target.value)}/></label><div className="segmented">{[["active","In progress"],["ready","Ready to deliver"],["all","All orders"]].map(([v,l])=><button key={v} className={stageFilter===v?"selected":""} aria-pressed={stageFilter===v} onClick={()=>setStageFilter(v!)}>{l}</button>)}</div></div>{orders.isLoading&&<p>Loading orders…</p>}{orders.data?.orders.length===0&&<Empty>{isTailor?"No orders are currently assigned to you.":"Choose New custom order to add your first order."}</Empty>}

    {orders.data?.orders.filter(o=>stageFilter==="all"||params.get("order")===o.id||stageFilter==="ready"&&o.stage==="ready"||stageFilter==="active"&&!["delivered","cancelled"].includes(o.stage)).filter(o=>`${o.order_number} ${o.customer_name} ${o.design_notes}`.toLowerCase().includes(search.toLowerCase())).map(o=><section id={`order-${o.id}`} key={o.id} className={`panel space-y-4 ${params.get("order")===o.id?"ring-2 ring-rose-300":""}`}><div className="flex justify-between gap-3 flex-wrap"><div><h2 className="font-semibold">{o.order_number} · {o.customer_name}</h2><p className="text-xs text-stone-500 mt-1">Tailor: {o.tailor_name??"Not assigned"}</p></div><State value={o.stage}/></div>

      <div className="grid md:grid-cols-3 gap-3 text-sm"><p>Trial: <strong>{fmtDateTime(o.trial_due_at)}</strong></p><p>Delivery: <strong>{fmtDateTime(o.delivery_due_at)}</strong></p>{!isTailor&&<p>Balance: <strong className="money">{fmtINR(Math.max(0,Number(o.charged_paise)-Number(o.paid_paise)))}</strong></p>}</div>

      <p className="text-sm text-stone-600">{o.design_notes}</p>{o.reference_file_id&&<a href={`/api/files/${o.reference_file_id}`} target="_blank" rel="noreferrer" className="text-sm text-rose-700 underline">Open design reference</a>}

      <div className="flex flex-wrap gap-2 text-xs">{o.measurements?.map((m:any)=><span className="bg-stone-100 px-3 py-2 rounded" key={m.field_name}>{m.field_name}: <strong>{m.value_decimal} {m.unit}</strong></span>)}</div>

      <details className="text-sm"><summary className="cursor-pointer text-stone-600">Production, trial notes and materials</summary><div className="mt-3 border-l-2 border-rose-200 pl-4 space-y-3">{o.history?.map((h:any,i:number)=><p key={i}><strong className="capitalize">{h.stage}</strong> · <span className="text-xs text-stone-500">{fmtDateTime(h.at)}</span><br/>{h.note}</p>)}{o.materials_used?.map((m:any,i:number)=><p key={`m-${i}`}>Material issued: {m.name} · {m.quantity} {m.unit}</p>)}</div></details>

      <div className="flex gap-2 flex-wrap"><button className="btn-secondary" onClick={()=>setAction({order:o,kind:"stage"})} disabled={["delivered","cancelled"].includes(o.stage)}>Update work / trial notes</button>

        {!isTailor&&<><button className="btn-secondary" onClick={()=>setAction({order:o,kind:"schedule"})} disabled={["delivered","cancelled"].includes(o.stage)}>Dates and tailor</button><button className="btn-secondary" onClick={()=>setAction({order:o,kind:"materials"})} disabled={["delivered","cancelled"].includes(o.stage)}>Issue materials</button>{staff?.role==="owner"&&!["delivered","cancelled"].includes(o.stage)&&<button className="btn-secondary" onClick={()=>setAction({order:o,kind:"price"})}>Agree final price</button>}{o.stage==="ready"&&<button className="btn" onClick={()=>setAction({order:o,kind:"deliver"})}>Collect balance and deliver</button>}<button className="btn-secondary" onClick={()=>setDocument(o.id)}>Documents</button>{staff?.role==="owner"&&!["delivered","cancelled"].includes(o.stage)&&<button className="btn-danger" onClick={()=>setAction({order:o,kind:"cancel"})}>Cancel order</button>}</>}

      </div>

    </section>)}

    {pendingUnit&&<Dialog title="Change measurement unit?" onClose={()=>setPendingUnit(null)}><p className="text-sm">Existing measurements are in {unit==="cm"?"centimetres":"inches"}. To avoid changing their meaning, switching units will clear all entered measurements. Re-enter them in the new unit. Saved orders are unchanged.</p><div className="dialog-footer"><button className="btn-secondary" onClick={()=>setPendingUnit(null)}>Keep current unit and measurements</button><button className="btn-danger" onClick={()=>{setMeasurements(Object.fromEntries(Object.keys(measurements).map(k=>[k,""])));setUnit(pendingUnit);setPendingUnit(null);}}>Clear measurements and change unit</button></div></Dialog>}
    {action&&<OrderAction {...action} isTailor={isTailor} tailors={tailors.data?.tailors??[]} onClose={()=>setAction(null)} onSaved={()=>{setAction(null);void qc.invalidateQueries();}}/>}

    {document&&<DocumentPreview sourceId={document} onClose={()=>setDocument(null)}/>}

  </div>;

}



function OrderAction({order:o,kind,isTailor,tailors,onClose,onSaved}:{order:any;kind:string;isTailor:boolean;tailors:any[];onClose:()=>void;onSaved:()=>void}){

  const allowed=(CUSTOM_ORDER_ALLOWED_TRANSITIONS[o.stage as keyof typeof CUSTOM_ORDER_ALLOWED_TRANSITIONS]??[]).filter(s=>!["delivered","cancelled"].includes(s)&&(!isTailor||s!=="ready"));

  const [stage,setStage]=useState(allowed[0]??"");const [note,setNote]=useState("");const [amount,setAmount]=useState(kind==="price"?"":String(Math.max(0,Number(o.charged_paise)-Number(o.paid_paise))/100));const [method,setMethod]=useState("upi");

  const [trial,setTrial]=useState(localDateInput(o.trial_due_at));const [delivery,setDelivery]=useState(localDateInput(o.delivery_due_at));const [tailor,setTailor]=useState(o.assigned_tailor_id??"");

  const [material,setMaterial]=useState("");const [quantity,setQuantity]=useState("1");const [retained,setRetained]=useState("0");

  const stock=useQuery({queryKey:["balances"],enabled:kind==="materials",queryFn:()=>apiFetch<{materials:any[]}>("/api/inventory/balances")});

  const action=useMutation({mutationFn:()=>{

    let body:any={};let methodName="POST";

    if(kind==="stage")body={toStage:stage,note};

    if(kind==="schedule"){body={trialDueAt:trial?new Date(trial).toISOString():null,deliveryDueAt:delivery?new Date(delivery).toISOString():null,assignedTailorId:tailor||null};methodName="PATCH";}

    if(kind==="deliver")body={collectNowPaise:toPaise(amount),paymentMethod:method};

    if(kind==="price"){body={amountPaise:toPaise(amount),reason:note};methodName="PATCH";}

    if(kind==="materials")body={materialId:material,quantity:Number(quantity),unit:stock.data?.materials.find(m=>m.id===material)?.base_unit};

    if(kind==="cancel")body={reason:note,approvedChargePaise:toPaise(retained),refundPaise:Math.max(0,Number(o.paid_paise)-toPaise(retained)),method};

    return apiFetch(`/api/custom-orders/${o.id}/${kind}`,{method:methodName,idempotencyKey:crypto.randomUUID(),body:JSON.stringify(body)});

  },onSuccess:onSaved});

  const title:Record<string,string>={stage:"Update production stage",schedule:"Update appointments and tailor",deliver:"Final collection and delivery",materials:"Issue materials from stock",cancel:"Cancel and settle custom order",price:"Agree final order price"};

  return <Dialog title={`${title[kind]} · ${o.order_number}`} onClose={onClose}><form className="space-y-4" onSubmit={e=>{e.preventDefault();action.mutate();}}><Notice error={action.error??stock.error}/>

    {kind==="stage"&&<><Field label="Next stage"><select required value={stage} onChange={e=>setStage(e.target.value)}><option value="">Choose stage</option>{allowed.map(s=><option key={s} value={s}>{s}</option>)}</select></Field><Field label="Work / trial / alteration notes"><textarea required value={note} onChange={e=>setNote(e.target.value)}/></Field></>}

    {kind==="price"&&<><p className="text-sm">Current order value including configured tax: {fmtINR(o.charged_paise)}. Enter the new agreed price using the boutique's current tax mode.</p><Field label="New agreed price (₹)"><input required type="number" min="0" step="0.01" value={amount} onChange={e=>setAmount(e.target.value)}/></Field><Field label="Reason / customer agreement"><textarea required minLength={2} value={note} onChange={e=>setNote(e.target.value)}/></Field></>}

    {kind==="schedule"&&<><Field label="Trial appointment"><input type="datetime-local" value={trial} onChange={e=>setTrial(e.target.value)}/></Field><Field label="Delivery commitment"><input type="datetime-local" min={trial} value={delivery} onChange={e=>setDelivery(e.target.value)}/></Field><Field label="Assigned tailor"><select value={tailor} onChange={e=>setTailor(e.target.value)}><option value="">Not assigned</option>{tailors.map(t=><option key={t.id} value={t.id}>{t.full_name}</option>)}</select></Field></>}

    {kind==="deliver"&&<><p className="text-sm">Order value: {fmtINR(o.charged_paise)}<br/>Already received: {fmtINR(o.paid_paise)}</p><Field label="Final balance collected (₹)"><input required type="number" min="0" step="0.01" value={amount} onChange={e=>setAmount(e.target.value)}/></Field><PaymentMethod value={method} onChange={setMethod}/></>}

    {kind==="materials"&&<><Field label="Material"><select required value={material} onChange={e=>setMaterial(e.target.value)}><option value="">Choose material</option>{stock.data?.materials.map(m=><option key={m.id} value={m.id}>{m.name} — {m.quantity} {m.base_unit} available</option>)}</select></Field><Field label="Quantity in the material's registered unit"><input required type="number" min="0.0001" step="0.0001" value={quantity} onChange={e=>setQuantity(e.target.value)}/></Field></>}

    {kind==="cancel"&&<><Field label="Reason and approved policy"><textarea required minLength={2} value={note} onChange={e=>setNote(e.target.value)}/></Field><Field label="Approved order charge retained (₹)"><input type="number" min="0" max={Number(o.charged_paise)/100} step="0.01" required value={retained} onChange={e=>setRetained(e.target.value)}/></Field><p className="text-sm">Refund now: {fmtINR(Math.max(0,Number(o.paid_paise)-Number(retained||0)*100))}. Consumed materials remain recorded.</p><PaymentMethod value={method} onChange={setMethod}/></>}

    <button className="btn" disabled={action.isPending}>Confirm {kind==="deliver"?"delivery":"changes"}</button>

  </form></Dialog>;

}

