import {useRef,useState} from "react";
import { apiFetch,fmtINR,fmtDateTime } from "../lib/api";
import { useMutation,useQuery } from "@tanstack/react-query";
import { Dialog,Notice } from "./WorkflowUI";
import { createPortal,flushSync } from "react-dom";

type PrinterStatus={mode:"lan"|"bluetooth";configured:boolean;columns:number};

export function PrinterSetup(){
  const printer=useQuery({queryKey:["printer"],queryFn:()=>apiFetch<PrinterStatus>("/api/documents/printer")});
  const send=useMutation({mutationFn:()=>apiFetch("/api/documents/printer/test",{method:"POST"})});
  const mode=printer.data?.mode==="bluetooth"?"Bluetooth":"Wired network";
  return <section className="panel space-y-3">
    <h2 className="font-semibold">Receipt printer</h2>
    <Notice error={printer.error??send.error} message={send.isSuccess?"Test receipt sent. Check the printer for the paper copy.":null}/>
    {printer.isPending?<p role="status">Checking printer setup…</p>:printer.data&&
      <p>{mode} · {printer.data.configured?"Configured":"Setup required"} · {printer.data.columns} columns</p>}
    <p className="help-copy">{printer.data?.configured?"Print a test receipt to check the connection.":"Ask the person who set up Boutique OS to connect the receipt printer. Print will be available once the receipt printer is set up."}</p>
    <details className="text-sm">
      <summary>Technical setup</summary>
      <p className="help-copy">For a wired printer, set PRINTER_LAN_HOST in the project .env. For paired Bluetooth, set PRINTER_MODE=bluetooth and PRINTER_BLUETOOTH_COM to its outgoing Windows COM port. Restart the API after editing .env.</p>
    </details>
    <button className="btn-secondary" disabled={!printer.data?.configured||send.isPending}
      onClick={()=>send.mutate()}>{send.isPending?"Sending…":"Print test receipt"}</button>
  </section>;
}

export function DocumentPreview({sourceId,onClose}:{sourceId:string;onClose:()=>void}){
  const docs=useQuery({queryKey:["documents",sourceId],queryFn:()=>apiFetch<{documents:any[]}>(`/api/documents?sourceId=${sourceId}`)});
  const printer=useQuery({queryKey:["printer"],queryFn:()=>apiFetch<PrinterStatus>("/api/documents/printer")});
  const busy=useRef(false);
  const [printId,setPrintId]=useState<string|null>(null);
  const documents=docs.data?.documents??[];
  const direct=printer.isSuccess&&printer.data.configured;
  const send=useMutation({
    mutationFn:(id:string)=>apiFetch<{mode:PrinterStatus["mode"]}>(`/api/documents/${id}/print`,{method:"POST"}),
    onSettled:()=>{busy.current=false;}
  });
  function openPrintMenu(id:string|null){
    flushSync(()=>setPrintId(id));
    window.print();
  }
  function print(id:string){
    if(busy.current||!direct)return;
    busy.current=true;
    send.mutate(id);
  }
  return <><Dialog title="Saved documents" onClose={()=>{if(!busy.current)onClose();}}>
    <Notice error={docs.error}/>
    {docs.isLoading?<p role="status">Loading saved documents…</p>:docs.isSuccess&&documents.length===0?<p>No saved document for this transaction.</p>:documents.length>0&&<>
      {!direct&&<p className="text-sm text-stone-600 mb-4 no-print" role="status">
        {printer.isPending?"Checking the receipt printer…":printer.isError?
          "Couldn’t check the receipt printer. Try reopening this receipt.":"The receipt printer isn’t set up yet. Ask the owner to connect it in Settings → Receipt printer."}
      </p>}
      {documents.map(d=><section className="mb-5" key={d.id}>
        <ReceiptCard d={d}/>
        <div className="flex flex-wrap gap-2 no-print">
          <button className="btn" disabled={!direct||send.isPending} aria-label={`Print ${d.document_number}`} onClick={()=>print(d.id)}>
            {send.isPending&&send.variables===d.id?"Sending to printer…":"Print"}
          </button>
          <button className="btn-secondary" disabled={send.isPending} onClick={()=>openPrintMenu(d.id)}>Print menu / PDF</button>
        </div>
        {send.variables===d.id&&<Notice error={send.isError?"Couldn’t confirm the print. Check the printer for a paper copy before trying again. You can also use Print menu / PDF.":null}
          message={send.isSuccess?"Sent to the receipt printer. Check for the paper copy.":null}/>}
      </section>)}
      {documents.length>1&&<button className="btn-secondary no-print" disabled={send.isPending} onClick={()=>openPrintMenu(null)}>Print all / PDF</button>}
    </>}
  </Dialog>{documents.length>0&&createPortal(<div id="boutique-print-area">{documents.filter(d=>printId===null||d.id===printId).map(d=><ReceiptCard key={d.id} d={d}/>)}</div>,document.body)}</>;
}

function ReceiptCard({d}:{d:any}){
  return <article className="print-document border border-stone-200 rounded-lg p-4 mb-4 break-inside-avoid">
      <div className="flex justify-between gap-4"><div><h3 className="font-semibold">{d.business_snapshot.business_name}</h3><p className="text-xs text-stone-500">{d.business_snapshot.address}</p></div><strong className="text-xs">{d.is_sample?"SAMPLE DOCUMENT":""}</strong></div>
      <p className="text-sm my-3 font-medium">{d.document_number} · {d.document_type.replaceAll("_"," ")}</p><p className="text-xs text-stone-500 mb-3">{fmtDateTime(d.issued_at)}</p>
      {d.business_snapshot.customer&&<p className="text-sm mb-3">Customer: <strong>{d.business_snapshot.customer.full_name}</strong><br/>{d.business_snapshot.customer.phone_raw}<br/>{d.business_snapshot.customer.address}</p>}
      {d.line_snapshot.map((l:any,i:number)=><div className="text-sm py-1" key={i}>{l.description}{l.quantity?` × ${l.quantity}`:""}{l.lineTotalPaise!==undefined?<span className="float-right">{fmtINR(l.lineTotalPaise)}</span>:null}</div>)}
      <dl className="border-t mt-3 pt-3 grid grid-cols-2 gap-2 text-sm">{Object.entries(d.totals_snapshot).map(([key,value])=><div key={key} className="contents"><dt className="text-stone-500">{key.replace(/Paise$/,"").replace(/([a-z0-9])([A-Z])/g,"$1 $2").replaceAll("_"," ").replace(/^./,first=>first.toUpperCase())}</dt><dd className="text-right money">{typeof value==="number"&&key.endsWith("Paise")?fmtINR(value):typeof value==="boolean"?(value?"Yes":"No"):String(value)}</dd></div>)}</dl>
    </article>;
}
