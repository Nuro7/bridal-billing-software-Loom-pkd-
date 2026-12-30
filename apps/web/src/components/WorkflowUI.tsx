import { useEffect, useRef, useId,cloneElement,isValidElement,type ReactElement,type ReactNode } from "react";
import { X } from "lucide-react";

export function Field({label,children,hint}:{label:string;children:ReactNode;hint?:string}) {
  const id=useId();
  const control=isValidElement(children)?cloneElement(children as ReactElement<{id?:string}>,{id}):children;
  return <div className="field"><label htmlFor={id}>{label}</label>{control}{hint&&<small>{hint}</small>}</div>;
}
export function Panel({title,children,description}:{title:string;children:ReactNode;description?:string}){
  return <section className="panel"><div className="mb-4"><h2 className="font-semibold text-stone-900">{title}</h2>{description&&<p className="text-sm text-stone-500 mt-1">{description}</p>}</div>{children}</section>;
}
export function Notice({error,message}:{error?:unknown;message?:string|null}) {
  const text=error instanceof Error ? error.message : typeof error==="string" ? error : message;
  return text ? <div role={error?"alert":"status"} className={`notice ${error?"notice-error":"notice-success"}`}>{text}</div> : null;
}
export function Empty({children}:{children:ReactNode}){return <p className="py-6 text-sm text-stone-500">{children}</p>;}
export function Dialog({title,onClose,children}:{title:string;onClose:()=>void;children:ReactNode}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const previous=document.activeElement as HTMLElement|null;ref.current?.showModal();return()=>{previous?.focus();};},[]);
  return <dialog aria-label={title} ref={ref} onCancel={onClose} className="workflow-dialog"><div className="flex items-center justify-between mb-5 gap-4"><h2 className="text-lg font-semibold">{title}</h2><button type="button" onClick={onClose} aria-label="Close" className="p-2 rounded-lg hover:bg-stone-100"><X size={20}/></button></div>{children}</dialog>;
}
export function State({value}:{value:string}){
  return <span className={`state-pill ${["overdue","cancelled"].includes(value)?"state-danger":["available","settled","delivered","ready"].includes(value)?"state-good":""}`}>{value.replaceAll("_"," ")}</span>;
}
export function toPaise(value:string){
  if(!/^\d+(\.\d{1,2})?$/.test(value.trim())) throw new Error("Enter a valid rupee amount with at most two decimal places");
  const [whole,fraction=""]=value.trim().split(".");
  const amount=Number(whole)*100+Number(fraction.padEnd(2,"0"));
  if(!Number.isSafeInteger(amount)) throw new Error("Amount is too large");
  return amount;
}
export function localDateInput(value:string|null|undefined){
  if(!value)return "";
  const date=new Date(value);date.setMinutes(date.getMinutes()-date.getTimezoneOffset());return date.toISOString().slice(0,16);
}
export function PaymentMethod({value,onChange}:{value:string;onChange:(value:string)=>void}){
  return <Field label="Payment method"><select value={value} onChange={e=>onChange(e.target.value)}><option value="upi">UPI — confirmed manually</option><option value="cash">Cash</option><option value="bank_other">Bank / other</option></select></Field>;
}
export async function uploadFile(file:File,policy="staff"){
  const form=new FormData();form.append("file",file);form.append("accessPolicy",policy);
  const response=await fetch("/api/files",{method:"POST",credentials:"include",body:form});
  const result=await response.json();if(!response.ok)throw new Error(result.error?.message??"Upload failed");return result.file;
}

export type SaveIssue = {message:string;target?:string};
export function SaveGuidance({issue,onNavigate}:{issue?:SaveIssue;onNavigate?:(target:string)=>void}){
  if(!issue)return null;
  return <div className="save-guidance">
    <p role="status">{issue.message}</p>
    {issue.target&&<button type="button" className="text-action" onClick={()=>{
      const target=issue.target!;
      onNavigate?.(target);
      requestAnimationFrame(()=>{
        const section=document.getElementById(target);
        const control=section?.matches("input,select,textarea,button")?section:section?.querySelector<HTMLElement>("input:not(:disabled),select:not(:disabled),textarea:not(:disabled),button:not(:disabled)");
        (control??section)?.focus();
        section?.scrollIntoView({block:"center"});
      });
    }}>Go to field</button>}
  </div>;
}
