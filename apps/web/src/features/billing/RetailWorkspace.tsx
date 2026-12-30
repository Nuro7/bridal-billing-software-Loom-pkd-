import {SearchPicker} from "../../components/SearchPicker";
import {ProductPhoto} from "../products-stock/ProductPhoto";
import {AddCustomerDialog,type CustomerChoice} from "../customers/AddCustomerDialog";
import {CustomerRecord} from "../customers/CustomerRecord";
import { useEffect,useRef,useState } from "react";
import { useMutation,useQuery,useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../../lib/auth";
import { apiFetch,fmtINR,fmtDate } from "../../lib/api";
import { Dialog,Empty,Field,Notice,Panel,SaveGuidance,type SaveIssue,toPaise } from "../../components/WorkflowUI";
import { DocumentPreview } from "../../components/DocumentPreview";

type Line={variantId:string;quantity:string;price:string;discount:string};
type PaymentChoice=""|"full"|"partial"|"later";
const emptyLine=():Line=>({variantId:"",quantity:"1",price:"",discount:"0"});

type Draft={selected:CustomerChoice|null;lines:Line[];choice:PaymentChoice;method:string;paid:string;due:string;reference:string;
  attempt?:{body:string;key:string}};
const blankDraft=():Draft=>({selected:null,lines:[emptyLine()],choice:"",method:"",paid:"",due:"",reference:""});
function readDraft(key:string):Draft {
  try {
    const saved=sessionStorage.getItem(key);
    return saved?JSON.parse(saved):blankDraft();
  }catch{return blankDraft();}
}

export function BillingPage(){
  const {staff}=useAuth();
  const qc=useQueryClient();
  const draftKey=`boutique:retail-draft:v1:${staff?.id}`;
  const [draft,setDraft]=useState(()=>readDraft(draftKey));
  const [recovered,setRecovered]=useState(()=>!!draft.selected||draft.lines.some(l=>!!l.variantId||!!l.price||l.quantity!=="1"||l.discount!=="0")||!!draft.choice);
  const {selected,lines,choice,method,paid,due,reference}=draft;
  const customer=selected?.id??"";
  const [document,setDocument]=useState<string|null>(null);
  const [returned,setReturned]=useState<any|null>(null);
  const [search,setSearch]=useState("");
  const [customerQuery,setCustomerQuery]=useState("");
  const [adding,setAdding]=useState(false),[history,setHistory]=useState(false),[message,setMessage]=useState("");
  const [confirmed,setConfirmed]=useState("");
  const submitting=useRef(false);
  const attempt=useRef(draft.attempt);
  const [storageUnavailable,setStorageUnavailable]=useState(false);
  const [discard,setDiscard]=useState(false);
  const dirty=!!selected||lines.some(l=>!!l.variantId||!!l.price||l.quantity!=="1"||l.discount!=="0")||lines.length>1||!!choice;
  function saveDraft(next:Draft){
    try{
      if(next.selected||next.choice||next.lines.length>1||next.lines.some(l=>l.variantId||l.price||l.quantity!=="1"||l.discount!=="0")){
        sessionStorage.setItem(draftKey,JSON.stringify({...next,attempt:attempt.current}));
      }else sessionStorage.removeItem(draftKey);
    }catch{setStorageUnavailable(true);}
  }
  function patch(next:Partial<Draft>){setDraft(current=>({...current,...next}));}
  function clearDraft(){attempt.current=undefined;setDraft(blankDraft());setConfirmed("");setSearch("");setRecovered(false);}
  useEffect(()=>{saveDraft(draft);},[draft,draftKey]);
  useEffect(()=>{const timer=setTimeout(()=>setCustomerQuery(search.trim()),180);return()=>clearTimeout(timer);},[search]);
  useEffect(()=>{
    if(!dirty||!storageUnavailable)return;
    function warn(event:BeforeUnloadEvent){event.preventDefault();event.returnValue="";}
    window.addEventListener("beforeunload",warn);
    return()=>window.removeEventListener("beforeunload",warn);
  },[dirty,storageUnavailable]);
  const customers=useQuery({queryKey:["customers",customerQuery],queryFn:()=>apiFetch<{customers:CustomerChoice[]}>(`/api/customers?q=${encodeURIComponent(customerQuery)}`)});
  const stock=useQuery({queryKey:["balances"],queryFn:()=>apiFetch<{variants:any[]}>("/api/inventory/balances")});
  const settings=useQuery({queryKey:["business-settings"],queryFn:()=>apiFetch<any>("/api/settings")});
  const sales=useQuery({queryKey:["sales"],queryFn:()=>apiFetch<{sales:any[]}>("/api/sales")});
  function update(i:number,patch:Partial<Line>){setDraft(current=>({...current,lines:current.lines.map((l,n)=>n===i?{...l,...patch}:l)}));}
  const subtotal=lines.reduce((s,l)=>s+Math.max(0,Math.round(Number(l.price||0)*100)*Number(l.quantity)-Math.round(Number(l.discount||0)*100)),0);
  const tax=settings.data?.settings?.tax_mode==="exclusive"?lines.reduce((sum,l)=>sum+Math.round(Math.max(0,Math.round(Number(l.price||0)*100)*Number(l.quantity)-Math.round(Number(l.discount||0)*100))*settings.data.settings.default_tax_rate_bps/10000),0):0;
  const total=subtotal+tax;
  const received=choice==="full"?total:choice==="partial"?Math.round(Number(paid)*100):0;
  const remaining=total-received;
  const creditAllowed=staff?.role!=="counter"||settings.data?.settings?.allow_counter_credit_sales===true;
  const confirmationKey=JSON.stringify([customer,lines,choice,method,received,reference]);
  const paymentConfirmed=received===0||confirmed===confirmationKey;
  const [invoiceSearch,setInvoiceSearch]=useState("");
  const matchingSales=sales.data?.sales.filter(s=>
    `${s.document_number} ${s.customer_name}`.toLowerCase().includes(invoiceSearch.trim().toLowerCase())
  );
  const lineErrors=lines.flatMap((l,i)=>{const v=stock.data?.variants.find(v=>v.id===l.variantId);return [Number(l.discount)>Number(l.price)*Number(l.quantity)?`Item ${i+1}: discount exceeds its value.`:"",v&&lines.filter(x=>x.variantId===l.variantId).reduce((n,x)=>n+Number(x.quantity),0)>Number(v.quantity)?`Item ${i+1}: quantity exceeds available stock (${v.quantity}).`:""].filter(Boolean);});
  function incompleteItem(line:Line,index:number):SaveIssue|undefined {
    const number=index+1;
    if(!stock.data?.variants.some(v=>v.can_sell&&v.id===line.variantId))
      return {message:`Choose a dress for item ${number}.`,target:`bill-item-${index}`};
    if(!Number.isInteger(Number(line.quantity))||Number(line.quantity)<1)
      return {message:`Enter a quantity for item ${number}.`,target:`bill-quantity-${index}`};
    if(!/^\d+(\.\d{1,2})?$/.test(line.price))
      return {message:`Enter a unit price for item ${number}.`,target:`bill-price-${index}`};
    if(!/^\d+(\.\d{1,2})?$/.test(line.discount))
      return {message:`Enter a discount or 0 for item ${number}.`,target:`bill-discount-${index}`};
  }
  const itemIssue=lines.map(incompleteItem).find(Boolean);
  const saveIssue:SaveIssue|undefined=(()=>{
    if(!settings.data||!stock.data)return {message:settings.error||stock.error?"Reload the bill details before saving.":"Loading bill details…"};
    if(!customer)return {message:"Choose a customer to save.",target:"bill-customer"};
    if(itemIssue)return itemIssue;
    if(lineErrors.length)return {message:lineErrors[0]!,target:"bill-item-errors"};
    if(!choice)return {message:"Choose how the customer is paying.",target:"bill-payment"};
    if(choice==="partial"&&!(received>0&&received<total))return {message:"Enter a part payment smaller than the bill total.",target:"bill-part-payment"};
    if(received>0&&!method)return {message:"Choose the payment method.",target:"bill-method"};
    if(remaining>0&&!creditAllowed)return {message:"Ask an owner to save a bill with a balance due."};
    if(remaining>0&&!due)return {message:"Set a payment deadline to save.",target:"bill-deadline"};
    if(!paymentConfirmed)return {message:"Confirm the amount you received.",target:"bill-payment-confirmation"};
  })();
  const canSubmit=!saveIssue;
  const save=useMutation({mutationFn:()=>{
    const body=JSON.stringify({customerId:customer,
      lines:lines.map(l=>({variantId:l.variantId,quantity:Number(l.quantity),unitPricePaise:toPaise(l.price),discountPaise:toPaise(l.discount)})),
      paidNowPaise:choice==="partial"?toPaise(paid):received,paymentMethod:received>0?method:"cash",
      paymentReference:received>0?reference.trim():"",paymentDueAt:remaining>0&&due?new Date(due).toISOString():null});
    if(attempt.current?.body!==body)attempt.current={body,key:crypto.randomUUID()};
    saveDraft(draft);
    return apiFetch<any>("/api/sales/confirm",{method:"POST",idempotencyKey:attempt.current.key,body});
  },onSuccess:r=>{setDocument(r.result.id);clearDraft();setMessage("Bill saved.");void qc.invalidateQueries();},
  onSettled:()=>{submitting.current=false;}});
  const variants=stock.data?.variants.filter(v=>v.can_sell)??[];
  const customerChoice=(c:CustomerChoice)=>({id:c.id,label:[c.full_name,c.phone_raw].filter(Boolean).join(" · ")});
  const dressChoice=(v:any)=>({id:v.id,code:v.sku,label:`${v.product_name} · ${v.sku} · ${Number(v.quantity)} available`});
  return <div className="space-y-6"><div><h1 className="text-2xl font-semibold">New retail bill</h1>
    <nav aria-label="Billing shortcuts" className="flex flex-wrap gap-3 mt-3"><a className="btn-secondary" href="#saved-sales">Saved invoices</a><a className="btn-secondary" href="/" target="_blank" rel="noopener">Shop overview (new tab)</a></nav></div>
    <Notice message={message||(recovered&&dirty?"Your unsaved bill was restored. Review the payment before saving.":"")}/>
    <Notice error={sales.error??stock.error??customers.error??settings.error}/>
    {dirty&&<div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm" role="status">{storageUnavailable?"Draft storage is unavailable. Keep this page open until you save.":"Draft saved in this tab"}</p>
      <button type="button" className="text-action" disabled={save.isPending} onClick={()=>setDiscard(true)}>Discard draft</button>
    </div>}
    <Panel title="Bill details"><form onSubmit={e=>{e.preventDefault();if(!canSubmit||submitting.current)return;submitting.current=true;save.mutate();}}>
      <fieldset className="space-y-5" disabled={save.isPending}>
        <div id="bill-customer"><SearchPicker label="Customer" placeholder="Search by name or phone" selected={selected?customerChoice(selected):undefined}
          choices={(customers.data?.customers??[]).map(customerChoice)} query={search} onQuery={setSearch}
          loading={customers.isFetching||customerQuery!==search.trim()} error={customers.isError}
          onSelect={c=>patch({selected:customers.data?.customers.find(row=>row.id===c?.id)??null})}/></div>
        <div className="flex flex-wrap gap-3"><button type="button" className="btn-secondary" onClick={()=>setAdding(true)}>Add customer</button>
          {selected&&<button type="button" className="btn-secondary" onClick={()=>setHistory(true)}>Customer history &amp; payments</button>}</div>
        {lines.map((line,i)=>{
          const variant=variants.find(v=>v.id===line.variantId);
          return <div key={i} id={`bill-item-${i}`} className="grid grid-cols-2 lg:grid-cols-6 gap-3 border-t border-stone-200 pt-4">
            <div className="col-span-2">
              <SearchPicker label={`Item ${i+1}`} placeholder="Search dress name or scan a SKU" selected={variant?dressChoice(variant):undefined}
                choices={variants.map(dressChoice)} loading={stock.isPending}
                onSelect={c=>{
                  const next=variants.find(v=>v.id===c?.id);
                  update(i,{variantId:next?.id??"",price:next?.sale_price_paise!=null?String(Number(next.sale_price_paise)/100):""});
                }}/>
              <ProductPhoto id={variant?.product_id}/>
            </div>
            <div id={`bill-quantity-${i}`}><Field label="Quantity"><input type="number" min="1" step="1" required value={line.quantity} onChange={e=>update(i,{quantity:e.target.value})}/></Field></div>
            <div id={`bill-price-${i}`}><Field label="Unit price (₹)"><input type="number" min="0" step="0.01" required value={line.price} onChange={e=>update(i,{price:e.target.value})}/></Field></div>
            <div id={`bill-discount-${i}`}><Field label="Line discount (₹)"><input type="number" min="0" step="0.01" required value={line.discount} onChange={e=>update(i,{discount:e.target.value})}/></Field></div>
            {lines.length>1&&<button type="button" className="btn-secondary self-end" onClick={()=>patch({lines:lines.filter((_,n)=>n!==i)})}>Remove item {i+1}</button>}
          </div>;
        })}
        <div id="bill-item-errors" tabIndex={-1}><Notice error={lineErrors.join(" ")}/></div>
        <button type="button" className="btn-secondary" onClick={()=>patch({lines:[...lines,emptyLine()]})}>Add another item</button>
        <fieldset id="bill-payment" className="space-y-3 border-t border-stone-200 pt-4">
          <legend className="font-semibold">Payment</legend>
          <div className="payment-choices">{([["full","Paid in full"],["partial","Part paid"],["later","Pay later"]] as const).map(([value,label])=><label key={value}>
            <input type="radio" name="payment-choice" value={value} checked={choice===value} disabled={value!=="full"&&!creditAllowed}
              onChange={()=>{patch({choice:value,method:"",paid:"",reference:""});setConfirmed("");}}/>{label}
          </label>)}</div>
          {!creditAllowed&&<p className="text-sm text-stone-600">Ask an owner to save a bill with a balance due.</p>}
          {choice&&<div className="grid sm:grid-cols-2 gap-4">
            {choice==="partial"&&<div id="bill-part-payment"><Field label="Amount received now (₹)"><input required type="number" min="0.01" step="0.01" value={paid} onChange={e=>patch({paid:e.target.value})}/></Field></div>}
            {choice!=="later"&&<>
              <div id="bill-method"><Field label="Payment method"><select required value={method} onChange={e=>patch({method:e.target.value})}>
                <option value="">Choose how the customer paid</option><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank_other">Bank / other</option>
              </select></Field></div>
              <Field label="Payment reference (optional)"><input maxLength={120} value={reference} onChange={e=>patch({reference:e.target.value})}/></Field>
            </>}
            {choice!=="full"&&<div id="bill-deadline"><Field label="Payment deadline" hint="Required when there is a balance due."><input type="datetime-local" required={remaining>0} value={due} onChange={e=>patch({due:e.target.value})}/></Field></div>}
          </div>}
          {choice==="partial"&&paid&&!(received>0&&received<total)&&<Notice error="For part payment, enter an amount greater than zero and less than the bill total."/>}
          {received>0&&method&&<label className="flex items-start gap-2 text-sm">
            <input id="bill-payment-confirmation" type="checkbox" checked={paymentConfirmed} onChange={e=>setConfirmed(e.target.checked?confirmationKey:"")}/>
            I received {fmtINR(received)} from the customer.
          </label>}
        </fieldset>
        <Notice error={save.error}/>
        <div className="bill-review checkout-review">
          <div>Bill total<strong>{fmtINR(total)}</strong></div>
          <div>Received<strong>{choice?fmtINR(received):"—"}</strong></div>
          <div aria-live="polite">Still due<strong>{choice?fmtINR(Math.max(0,remaining)):"—"}</strong></div>
          <SaveGuidance issue={saveIssue}/>
          <button className="btn" disabled={!canSubmit||save.isPending}>{save.isPending?"Saving…":"Save sale and invoice"}</button>
        </div>
      </fieldset>
    </form></Panel>
    {discard&&<Dialog title="Discard this draft?" onClose={()=>setDiscard(false)}>
      <p className="mb-4">This clears the unsaved customer, items and payment details.</p>
      <div className="dialog-footer"><button className="btn-secondary" onClick={()=>setDiscard(false)}>Keep draft</button>
        <button className="btn-danger" onClick={()=>{clearDraft();setDiscard(false);setMessage("");}}>Discard draft</button></div>
    </Dialog>}
    <section id="saved-sales" tabIndex={-1}><Panel title="Saved sales">
      <div className="list-toolbar mb-4">
        <label className="list-search"><input type="search" aria-label="Search recent invoices" placeholder="Invoice number or customer name" value={invoiceSearch} onChange={e=>setInvoiceSearch(e.target.value)}/></label>
        <span role="status" className="text-sm">{sales.isPending?"Loading invoices…":sales.data?`${matchingSales?.length} of ${sales.data.sales.length} recent invoices`:""}</span>
      </div>
      {invoiceSearch&&matchingSales?.length===0&&<Empty>No match among recent invoices. Clear the search or check the invoice number.</Empty>}
      <div className="overflow-x-auto"><table className="data-table responsive-sales"><thead><tr><th>Invoice</th><th>Customer</th><th>Date</th><th>Original total</th><th>Net collected</th><th>Actions</th></tr></thead><tbody>{matchingSales?.map(s=><tr key={s.id}><td>{s.document_number}</td><td>{s.customer_name}</td><td>{fmtDate(s.confirmed_at)}</td><td>{fmtINR(s.total_paise)}</td><td>{fmtINR(s.paid_paise)}</td><td><div className="flex gap-2"><button className="btn-secondary" onClick={()=>setDocument(s.id)}>View / reprint</button>{staff?.role==="owner"&&<button className="btn-secondary" onClick={()=>setReturned(s)}>Inspected return</button>}</div></td></tr>)}</tbody></table></div>{sales.data?.sales.length===0&&<Empty>No confirmed sales yet.</Empty>}</Panel></section>
    {adding&&<AddCustomerDialog onClose={()=>setAdding(false)} onSaved={(c,duplicate)=>{patch({selected:c});setSearch("");setAdding(false);setMessage(`${c.full_name} selected for this bill.${duplicate?" Another customer shares this phone number. Verify the customer before saving.":""}`);}}/>}
    {history&&customer&&<CustomerRecord customerId={customer} onClose={()=>setHistory(false)}/>}
    {document&&<DocumentPreview sourceId={document} onClose={()=>setDocument(null)}/>}
    {returned&&<RetailReturn sale={returned} onClose={()=>setReturned(null)} onSaved={()=>{setReturned(null);void qc.invalidateQueries();}}/>}
  </div>;
}
function RetailReturn({sale,onClose,onSaved}:{sale:any;onClose:()=>void;onSaved:()=>void}){
 const [line,setLine]=useState(""),[qty,setQty]=useState("1"),[restock,setRestock]=useState(""),[credit,setCredit]=useState(""),[refund,setRefund]=useState("0"),[reason,setReason]=useState(""),[method,setMethod]=useState(""),[inspected,setInspected]=useState(false);
 const details=useQuery({queryKey:["sale-detail",sale.id],queryFn:()=>apiFetch<any>(`/api/sales/${sale.id}`)});
 const due=Math.max(0,Number(sale.charged_paise??sale.total_paise)-Number(sale.paid_paise));const maxPayout=Math.min(Number(sale.paid_paise),Math.max(0,Number(credit||0)*100-due));
 const save=useMutation({mutationFn:()=>apiFetch("/api/sales/return",{method:"POST",idempotencyKey:crypto.randomUUID(),body:JSON.stringify({saleLineId:line,returnedQty:Number(qty),restockableQty:Number(restock),creditAmountPaise:toPaise(credit),refundAmountPaise:toPaise(refund),reason,refundMethod:method||"cash"})}),onSuccess:onSaved});
 return <Dialog title={`Inspect return · ${sale.document_number}`} onClose={onClose}><form className="space-y-4" onSubmit={e=>{e.preventDefault();save.mutate();}}><Notice error={save.error??details.error}/><Field label="Original invoice item"><select required value={line} onChange={e=>{setLine(e.target.value);const l=details.data?.lines.find((l:any)=>l.id===e.target.value);if(l){const value=Number(l.line_total_paise)/Number(l.quantity);setCredit(String(value/100));setRefund(String(Math.min(Number(sale.paid_paise),Math.max(0,value-due))/100));}setInspected(false);setRestock("");}}><option value="">Choose item</option>{details.data?.lines.filter((l:any)=>Number(l.quantity)>Number(l.returned_qty)).map((l:any)=><option key={l.id} value={l.id}>{l.description_snap} — {Number(l.quantity)-Number(l.returned_qty)} returnable</option>)}</select></Field><Field label="Quantity returned"><input required type="number" min="1" step="1" value={qty} onChange={e=>setQty(e.target.value)}/></Field><Field label="Inspected saleable quantity to restock"><input required type="number" min="0" max={qty} value={restock} onChange={e=>setRestock(e.target.value)}/></Field><Field label="Approved invoice credit (₹)"><input required type="number" min="0" step="0.01" value={credit} onChange={e=>setCredit(e.target.value)}/></Field><p className="help-copy">Credit first reduces the unpaid balance by up to {fmtINR(Math.min(due,Number(credit||0)*100))}. Maximum cash payout for this credit: {fmtINR(maxPayout)}. No refund is recorded until you confirm below.</p><Field label="Actual refund paid now (₹)"><input required type="number" min="0" max={maxPayout/100} step="0.01" value={refund} onChange={e=>setRefund(e.target.value)}/></Field>{Number(refund)>0&&<Field label="Refund payment method"><select required value={method} onChange={e=>setMethod(e.target.value)}><option value="">Choose refund method</option><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank_other">Bank / other</option></select></Field>}<Field label="Reason and inspection notes"><textarea required minLength={2} value={reason} onChange={e=>setReason(e.target.value)}/></Field><label className="flex gap-2 text-sm"><input required type="checkbox" checked={inspected} onChange={e=>setInspected(e.target.checked)}/> I inspected the returned item and confirmed its restock quantity.</label><button className="btn" disabled={save.isPending||!inspected}>Save credit and confirmed refund</button></form></Dialog>;
}
