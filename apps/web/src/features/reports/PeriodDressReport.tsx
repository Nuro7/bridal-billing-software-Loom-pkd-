import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiFetch,fmtINR } from "../../lib/api";
import { Field,Notice,Panel } from "../../components/WorkflowUI";
export function PeriodDressReport({pieceId}:{pieceId?:string}){
  const now=new Date();const [from,setFrom]=useState(`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}-01`);const [to,setTo]=useState(`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}-${String(now.getDate()).padStart(2,"0")}`);
  const q=useQuery({queryKey:["period-dresses",pieceId,from,to],enabled:!!from&&!!to&&to>=from,queryFn:()=>apiFetch<any>(`/api/reports/dress-performance?from=${from}&to=${to}${pieceId?`&pieceId=${pieceId}`:""}`)});
  return <Panel title="Usage and collections by period" description="Rental counts follow actual handovers. Fee collections follow payment/refund dates; deposits and tax are separate."><div className="flex flex-wrap gap-3 mb-4"><Field label="From"><input type="date" required value={from} onChange={e=>setFrom(e.target.value)}/></Field><Field label="Through"><input type="date" required min={from} value={to} onChange={e=>setTo(e.target.value)}/></Field></div><Notice error={q.error}/><div className="overflow-x-auto"><table className="data-table"><thead><tr><th>Physical dress</th><th>Actual rentals in period</th><th>Eligible fee collections in period</th></tr></thead><tbody>{q.data?.dresses.map((d:any)=><tr key={d.id}><td>{d.piece_code}</td><td>{d.times_rented}</td><td className="money">{fmtINR(d.fee_collections_paise)}</td></tr>)}</tbody></table></div></Panel>;
}
