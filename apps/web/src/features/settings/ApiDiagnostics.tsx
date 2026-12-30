import {useQuery} from "@tanstack/react-query";
import {apiFetch} from "../../lib/api";
import {Notice,Panel} from "../../components/WorkflowUI";

type Route = {route:string; requests:number; rejected:number; errors:number; slow:number};
const charts = [
  {key:"errors", title:"Server failures (5xx)"},
  {key:"rejected", title:"Rejected or interrupted requests (4xx)"},
  {key:"slow", title:"Responses taking at least one second"},
] as const;

export function ApiDiagnostics() {
  const query = useQuery({
    queryKey:["api-diagnostics"],
    queryFn:()=>apiFetch<{requests:number;routes:Route[]}>("/api/diagnostics"),
    refetchInterval:30000,
  });
  return <Panel title="API health" description="Last 15 minutes, up to 2,000 requests on this server. Updates every 30 seconds. Restarting the server clears the charts.">
    {query.error ? <Notice error={query.error}/> : !query.data ? <p role="status">Loading request activity…</p> : <>
      <p>{query.data.requests} requests observed</p>
      <div className="grid gap-5 mt-4 lg:grid-cols-3">{charts.map(({key,title})=>{
        const rows=query.data.routes.filter(row=>row[key]>0).sort((a,b)=>b[key]-a[key]).slice(0,5);
        return <section key={key}><h3 className="font-semibold text-sm">{title}</h3>
          {rows.length===0 && <p className="help-copy">None observed in this window.</p>}
          {rows.map(row=><div key={row.route} className="my-3 text-sm"><div className="break-all">{row.route}</div>
            <div>{row[key]} of {row.requests} requests</div>
            <progress aria-label={title+" for "+row.route} className="w-full" value={row[key]} max={rows[0]![key]}/>
          </div>)}
        </section>;
      })}</div>
    </>}
  </Panel>;
}
