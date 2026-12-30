import { useState } from "react";
import { useMutation,useQuery,useQueryClient } from "@tanstack/react-query";
import { apiFetch,fmtDate,fmtINR } from "../../lib/api";
import { Dialog,Empty,Field,Notice,Panel,PaymentMethod,SaveGuidance,type SaveIssue,toPaise } from "../../components/WorkflowUI";

type PurchaseLine={id:string;type:string;item:string;description:string;quantity:string;cost:string;codes:string};
const newLine=():PurchaseLine=>({id:crypto.randomUUID(),type:"rental",item:"",description:"",quantity:"1",cost:"",codes:""});
const pieceCodes=(line:PurchaseLine)=>line.type==="rental"?line.codes.split(",").map(code=>code.trim()).filter(Boolean):[];

export function PurchasesPage(){
  const qc=useQueryClient();const [name,setName]=useState("");const [phone,setPhone]=useState("");const [supplier,setSupplier]=useState("");const [invoice,setInvoice]=useState("");
  const [date,setDate]=useState(()=>new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date()));
  const [due,setDue]=useState("");
  const [lines,setLines]=useState<PurchaseLine[]>(()=>[newLine()]);
  const [openLine,setOpenLine]=useState<string|null>(null);
  const activeLine=openLine??lines[0]?.id;
  const [paid,setPaid]=useState("0");
  const [method,setMethod]=useState("");
  const [selected,setSelected]=useState<string|null>(null);
  const [saved,setSaved]=useState("");
  function updateLine(id:string,patch:Partial<PurchaseLine>){
    setLines(current=>current.map(line=>line.id===id?{...line,...patch}:line));
  }
  const suppliers=useQuery({queryKey:["suppliers"],queryFn:()=>apiFetch<{suppliers:any[]}>("/api/purchasing/suppliers")});
  const purchases=useQuery({queryKey:["purchases"],queryFn:()=>apiFetch<{purchases:any[]}>("/api/purchasing/purchases")});
  const stock=useQuery({queryKey:["balances"],queryFn:()=>apiFetch<{variants:any[];materials:any[]}>("/api/inventory/balances")});
  const addSupplier=useMutation({mutationFn:()=>apiFetch("/api/purchasing/suppliers",{method:"POST",body:JSON.stringify({name,phone})}),onSuccess:()=>{setName("");setPhone("");void qc.invalidateQueries();}});
  const total=lines.reduce((sum,line)=>sum+Math.round(Math.round(Number(line.cost)*100)*Number(line.quantity)),0);
  const received=Math.round(Number(paid)*100);
  const allCodes=lines.flatMap(pieceCodes).map(code=>code.toUpperCase());
  const lineError=lines.some(line=>line.type==="rental"&&pieceCodes(line).length!==Number(line.quantity))
    ?"Enter one dress code for each rental piece."
    :new Set(allCodes).size!==allCodes.length?"Each physical dress needs a unique code across this invoice.":"";
  const paymentError=received>total?"The payment exceeds the invoice total.":"";
  const add=useMutation({mutationFn:()=>apiFetch<any>("/api/purchasing/purchases",{
    method:"POST",idempotencyKey:crypto.randomUUID(),body:JSON.stringify({supplierId:supplier,invoiceNumber:invoice,
      invoiceDate:date,paymentDueAt:due?new Date(due).toISOString():null,paidNowPaise:toPaise(paid),paymentMethod:received>0?method:"bank_other",
      lines:lines.map(line=>{
        const material=stock.data?.materials.find(m=>m.id===line.item);
        const variant=stock.data?.variants.find(v=>v.id===line.item);
        return {stockType:line.type,...(line.type==="material"?{materialId:line.item}:line.type!=="untracked"?{variantId:line.item}:{}),
          description:line.description.trim()||material?.name||variant?.product_name||"Other purchase",
          quantity:Number(line.quantity),unit:line.type==="material"?material?.base_unit:"unit",unitCostPaise:toPaise(line.cost),pieceCodes:pieceCodes(line)};
      })
    })
  }),onSuccess:r=>{setSaved(`Invoice ${invoice} saved. Stock received.`);setInvoice("");setLines([newLine()]);setOpenLine(null);setPaid("0");setDue("");setMethod("");setSelected(r.result.id);void qc.invalidateQueries();}});
  function itemName(line:PurchaseLine){
    const item=line.type==="material"?stock.data?.materials.find(m=>m.id===line.item):stock.data?.variants.find(v=>v.id===line.item);
    return line.description.trim()||item?.product_name||item?.name||(line.type==="untracked"?"Other purchase":"Choose an item");
  }
  function lineIssue(line:PurchaseLine):{text:string;field:string}|undefined {
    if(line.type!=="untracked"&&!line.item)return {text:"choose the item",field:"item"};
    const quantity=Number(line.quantity);
    if(!(quantity>0)||(line.type==="material"?!/^\d+(\.\d{1,4})?$/.test(line.quantity):!Number.isInteger(quantity)))return {text:"enter a valid quantity",field:"quantity"};
    if(!/^\d+(\.\d{1,2})?$/.test(line.cost))return {text:"enter the unit cost",field:"cost"};
    if(line.type==="rental"&&pieceCodes(line).length!==quantity)return {text:"enter one code per dress",field:"codes"};
  }
  const incomplete=lines.find(line=>lineIssue(line));
  const saveIssue:SaveIssue|undefined=(()=>{
    if(!supplier)return {message:"Choose a supplier to save.",target:"purchase-supplier"};
    if(!invoice.trim())return {message:"Enter the supplier invoice number.",target:"purchase-invoice"};
    if(!date)return {message:"Enter the invoice date.",target:"purchase-date"};
    if(incomplete){
      const issue=lineIssue(incomplete)!;
      return {message:`Item ${lines.indexOf(incomplete)+1}: ${issue.text}.`,target:`purchase-line-${incomplete.id}:${issue.field}`};
    }
    if(lineError)return {message:lineError,target:`purchase-line-${lines.find(line=>pieceCodes(line).length>0)?.id}`};
    if(paymentError||!/^\d+(\.\d{1,2})?$/.test(paid))return {message:paymentError||"Enter the amount paid, or 0 if unpaid.",target:"purchase-paid"};
    if(received>0&&!method)return {message:"Choose how you paid the supplier.",target:"purchase-payment-method"};
  })();
  const canSave=!saveIssue&&!add.isPending;
  return <div className="space-y-6"><div><h1 className="text-2xl font-semibold">Purchases and suppliers</h1></div>
    <Notice error={purchases.error??suppliers.error??stock.error??addSupplier.error} message={saved}/>
    <Panel title="Receive a supplier invoice"><form onSubmit={e=>{e.preventDefault();if(canSave)add.mutate();}}>
      <fieldset disabled={add.isPending} className="space-y-5">
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div id="purchase-supplier"><Field label="Supplier"><select required value={supplier} onChange={e=>setSupplier(e.target.value)}><option value="">Choose supplier</option>{suppliers.data?.suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></Field></div>
          <div id="purchase-invoice"><Field label="Supplier invoice number"><input required maxLength={80} value={invoice} onChange={e=>setInvoice(e.target.value)}/></Field></div>
          <div id="purchase-date"><Field label="Invoice date"><input type="date" required value={date} onChange={e=>setDate(e.target.value)}/></Field></div>
          <Field label="Payment due date"><input type="datetime-local" value={due} onChange={e=>setDue(e.target.value)}/></Field>
        </div>
        {lines.map((line,index)=><section key={line.id} className="purchase-line">
          <button type="button" className="purchase-line-toggle" aria-expanded={activeLine===line.id}
            aria-controls={`purchase-line-${line.id}`} onClick={()=>setOpenLine(activeLine===line.id?"":line.id)}>
            <span><strong>Item {index+1} · {itemName(line)}</strong>
              {activeLine!==line.id&&<small>{lineIssue(line)?`To finish: ${lineIssue(line)?.text}`:`Qty ${line.quantity} · ${fmtINR(Math.round(Math.round(Number(line.cost)*100)*Number(line.quantity)))}`}</small>}
            </span><span>{activeLine===line.id?"Collapse":"Edit"}</span>
          </button>
          <div id={`purchase-line-${line.id}`} hidden={activeLine!==line.id}>
          <fieldset aria-label={`Item ${index+1}`} className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-3">
          <div className="col-span-2 lg:col-span-1"><Field label="Receive as"><select value={line.type} onChange={e=>updateLine(line.id,{type:e.target.value,item:"",codes:"",quantity:"1"})}>
            <option value="rental">Individual rental dresses</option><option value="retail">Retail dress quantities</option>
            <option value="material">Tailoring materials</option><option value="untracked">Other purchase</option>
          </select></Field></div>
          {line.type!=="untracked"&&<div id={`purchase-line-${line.id}:item`} className="col-span-2 lg:col-span-1"><Field label={line.type==="material"?"Material":"Dress variant"}>
            <select required value={line.item} onChange={e=>updateLine(line.id,{item:e.target.value})}><option value="">Choose item</option>
              {(line.type==="material"?stock.data?.materials:stock.data?.variants)?.map(i=><option key={i.id} value={i.id}>{i.sku??i.material_code} · {i.product_name??i.name}{i.base_unit?` · ${i.base_unit}`:""}</option>)}
            </select></Field></div>}
          <div id={`purchase-line-${line.id}:quantity`}><Field label="Received quantity"><input type="number" min={line.type==="material"?"0.0001":"1"} step={line.type==="material"?"0.0001":"1"} required value={line.quantity} onChange={e=>updateLine(line.id,{quantity:e.target.value})}/></Field></div>
          <div id={`purchase-line-${line.id}:cost`}><Field label="Unit purchase cost (₹)"><input type="number" min="0" step="0.01" required value={line.cost} onChange={e=>updateLine(line.id,{cost:e.target.value})}/></Field></div>
          {line.type==="rental"&&<div id={`purchase-line-${line.id}:codes`} className="col-span-2"><Field label="Unique physical dress codes" hint="One code per dress, separated by commas.">
            <input required placeholder="RL-R04, RL-R05" value={line.codes} onChange={e=>updateLine(line.id,{codes:e.target.value})}/></Field></div>}
          <div className="col-span-2"><Field label="Description / notes"><input maxLength={200} value={line.description} onChange={e=>updateLine(line.id,{description:e.target.value})}/></Field></div>
          <div className="col-span-full flex flex-wrap items-center gap-3 justify-between"><p className="text-sm">Item total <strong>{fmtINR(Math.round(Math.round(Number(line.cost)*100)*Number(line.quantity)))}</strong></p>
            {lines.length>1&&<button className="text-action" type="button" onClick={()=>{setLines(current=>current.filter(l=>l.id!==line.id));setOpenLine(null);}}>Remove item {index+1}</button>}</div>
        </fieldset></div></section>)}
        <button type="button" className="btn-secondary" onClick={()=>{
          const next=newLine();
          setLines(current=>[...current,next]);setOpenLine(next.id);
          requestAnimationFrame(()=>document.getElementById(`purchase-line-${next.id}`)?.querySelector("select")?.focus());
        }}>Add another item</button>
        <div className="grid sm:grid-cols-2 gap-4">
          <div id="purchase-paid"><Field label="Amount paid now (₹)"><input required type="number" min="0" step="0.01" value={paid} onChange={e=>setPaid(e.target.value)}/></Field></div>
          {received>0&&<div id="purchase-payment-method"><Field label="Supplier payment method"><select required value={method} onChange={e=>setMethod(e.target.value)}>
            <option value="">Choose payment method</option><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank_other">Bank / other</option>
          </select></Field></div>}
        </div>
        <Notice error={add.error??(lineError||paymentError)}/>
        <div className="bill-review checkout-review"><div>Invoice total<strong>{fmtINR(total)}</strong></div><div aria-live="polite">Still owed to supplier<strong>{fmtINR(Math.max(0,total-received))}</strong></div>
          <SaveGuidance issue={saveIssue} onNavigate={target=>{if(target.startsWith("purchase-line-"))setOpenLine(target.slice("purchase-line-".length).split(":")[0]??null);}}/>
          <button className="btn" disabled={!canSave}>{add.isPending?"Saving…":"Receive and save purchase"}</button>
        </div>
      </fieldset>
    </form></Panel>
    <Panel title="Supplier invoices"><div className="overflow-x-auto"><table className="data-table mobile-records"><thead><tr><th>Invoice</th><th>Supplier</th><th>Date</th><th>Total</th><th>Paid</th><th>Still due</th><th></th></tr></thead><tbody>{purchases.data?.purchases.map(p=><tr key={p.id}><td>{p.invoice_number}</td><td data-label="Supplier">{p.supplier_name}</td><td data-label="Date">{fmtDate(p.invoice_date)}</td><td data-label="Total">{fmtINR(p.total_paise)}</td><td data-label="Paid">{fmtINR(p.paid_paise)}</td><td data-label="Still due">{fmtINR(p.due_paise)}</td><td className="record-action"><button className="btn-secondary" onClick={()=>setSelected(p.id)}>Payments and dresses</button></td></tr>)}</tbody></table></div>{purchases.data?.purchases.length===0&&<Empty>Save an invoice above to receive your first purchase.</Empty>}</Panel>
    <Panel title="Add supplier"><form className="grid sm:grid-cols-3 gap-4" onSubmit={e=>{e.preventDefault();addSupplier.mutate();}}><Field label="Supplier name"><input required value={name} onChange={e=>setName(e.target.value)}/></Field><Field label="Phone"><input value={phone} onChange={e=>setPhone(e.target.value)}/></Field><div className="self-end"><button className="btn-secondary" disabled={addSupplier.isPending}>Save supplier</button></div></form></Panel>
    {selected&&<PurchaseDetail id={selected} onClose={()=>setSelected(null)}/>}
  </div>;
}

function PurchaseDetail({id,onClose}:{id:string;onClose:()=>void}){
  const qc=useQueryClient();const [amount,setAmount]=useState("");const [method,setMethod]=useState("bank_other");const [payment,setPayment]=useState("");const [piece,setPiece]=useState("");const [share,setShare]=useState("");const [basis,setBasis]=useState("Owner-approved allocation to this dress");
  const query=useQuery({queryKey:["purchase",id],queryFn:()=>apiFetch<any>(`/api/purchasing/purchases/${id}`)});
  const pay=useMutation({mutationFn:()=>apiFetch(`/api/purchasing/purchases/${id}/pay`,{method:"POST",idempotencyKey:crypto.randomUUID(),body:JSON.stringify({amountPaise:toPaise(amount),method})}),onSuccess:()=>{setAmount("");void qc.invalidateQueries();}});
  const allocate=useMutation({mutationFn:()=>apiFetch("/api/purchasing/allocate-payment-to-piece",{method:"POST",idempotencyKey:crypto.randomUUID(),body:JSON.stringify({supplierAllocationId:payment,pieceAcquisitionId:piece,amountPaise:toPaise(share),allocationBasis:basis})}),onSuccess:()=>{setShare("");void qc.invalidateQueries();}});
  const d=query.data;const due=d?Number(d.purchase.total_paise)-d.payments.reduce((s:number,p:any)=>s+Number(p.amount_paise),0):0;
  return <Dialog title={`Purchase ${d?.purchase.invoice_number??""}`} onClose={onClose}><Notice error={query.error??pay.error??allocate.error}/>{!d?<p>Loading invoice…</p>:<div className="space-y-5"><p className="text-sm">Total {fmtINR(d.purchase.total_paise)} · Supplier due <strong>{fmtINR(due)}</strong></p>
    {d.lines.map((l:any)=><p className="text-sm" key={l.id}>{l.description} · {l.quantity} {l.unit} · {fmtINR(l.line_total_paise)}</p>)}
    {due>0&&<form className="grid sm:grid-cols-2 gap-3 border-t pt-4" onSubmit={e=>{e.preventDefault();pay.mutate();}}><Field label="Supplier payment now (₹)"><input required type="number" min="0.01" max={due/100} step="0.01" value={amount} onChange={e=>setAmount(e.target.value)}/></Field><PaymentMethod value={method} onChange={setMethod}/><button className="btn" disabled={pay.isPending}>Record supplier payment</button></form>}
    {d.pieces.length>0&&<><h3 className="font-semibold text-sm">Physical dresses on this invoice</h3>{d.pieces.map((p:any)=><p className="text-sm" key={p.id}>{p.piece_code}: cost {fmtINR(p.allocated_cost_paise)}, allocated payment {fmtINR(p.paid_paise)} ({p.payment_allocation_status.replaceAll("_"," ")})</p>)}
    <form className="space-y-3 border-t pt-4" onSubmit={e=>{e.preventDefault();allocate.mutate();}}><h3 className="font-semibold text-sm">Allocate a purchase payment to one dress</h3><p className="text-xs text-stone-500">First record the supplier payment above: this reduces the invoice balance. Then assign that same payment’s shares to individual dresses below for dress-level purchase tracking. Allocation does not pay the supplier again or change the invoice total.</p><Field label="Recorded payment"><select required value={payment} onChange={e=>setPayment(e.target.value)}><option value="">Choose payment</option>{d.payments.filter((p:any)=>Number(p.amount_paise)>Number(p.piece_allocated_paise)).map((p:any)=><option key={p.id} value={p.id}>{fmtINR(Number(p.amount_paise)-Number(p.piece_allocated_paise))} unallocated · {p.method}</option>)}</select></Field><Field label="Dress"><select required value={piece} onChange={e=>setPiece(e.target.value)}><option value="">Choose dress</option>{d.pieces.map((p:any)=><option key={p.id} value={p.id}>{p.piece_code}</option>)}</select></Field><Field label="Payment share (₹)"><input type="number" required min="0.01" step="0.01" value={share} onChange={e=>setShare(e.target.value)}/></Field><Field label="Allocation basis"><input required value={basis} onChange={e=>setBasis(e.target.value)}/></Field><button className="btn-secondary" disabled={allocate.isPending}>Save dress payment allocation</button></form></>}
  </div>}</Dialog>;
}
