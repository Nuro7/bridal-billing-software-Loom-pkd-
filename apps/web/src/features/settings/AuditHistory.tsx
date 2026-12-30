import { useQuery } from "@tanstack/react-query";
import { apiFetch,fmtDateTime } from "../../lib/api";
import { Notice,Panel } from "../../components/WorkflowUI";
export function AuditHistory(){
  const q=useQuery({queryKey:["audit-events"],queryFn:()=>apiFetch<{events:any[]}>("/api/audit")});
  return <Panel title="Recent change history"><Notice error={q.error}/><div className="max-h-96 overflow-auto"><table className="data-table"><thead><tr><th>Time</th><th>Staff</th><th>Action</th><th>Details</th></tr></thead><tbody>{q.data?.events.map(e=><tr key={e.id}><td className="whitespace-nowrap">{fmtDateTime(e.occurred_at)}</td><td>{e.actor_name??"System"}</td><td>{e.action.replaceAll("_"," ")}</td><td><strong className="text-xs">{e.source_reference}</strong><p className="text-xs text-stone-500">{e.source_table.replaceAll("_"," ")}</p><details><summary className="cursor-pointer">View technical change details</summary><pre className="text-xs max-w-md whitespace-pre-wrap break-all mt-2">{JSON.stringify(e.changes_json,null,2)}</pre></details></td></tr>)}</tbody></table></div></Panel>;
}
