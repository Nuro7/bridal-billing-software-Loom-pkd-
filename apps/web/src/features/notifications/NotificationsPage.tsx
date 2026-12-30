import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { AlertTriangle, CheckCircle2, Clock } from "lucide-react";
import { apiFetch, fmtDateTime } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { Notice } from "../../components/WorkflowUI";

export function NotificationsPage() {
  const {staff}=useAuth();
  const [filter, setFilter] = useState("active");
  const qc = useQueryClient();

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["notifications", filter],
    queryFn: () => apiFetch<{ notifications: any[]; unreadCount: number }>(`/api/notifications?filter=${filter}`),
    refetchInterval:15000,
  });

  const health = useQuery({
    queryKey: ["worker-health"],
    queryFn: () => apiFetch<any>("/api/notifications/health"),
    enabled:staff?.role!=="tailor",refetchInterval:30000,
  });

  const markRead = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/notifications/${id}/read`, { method: "POST" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["notifications"] });
      void qc.invalidateQueries({ queryKey: ["notifications-badge"] });
    },
  });
  const snooze=useMutation({mutationFn:(id:string)=>apiFetch(`/api/notifications/${id}/snooze`,{method:"POST",body:JSON.stringify({snoozedUntil:new Date(Date.now()+3600000).toISOString()})}),onSuccess:()=>{void qc.invalidateQueries({queryKey:["notifications"]});void qc.invalidateQueries({queryKey:["notifications-badge"]});}});

  const tabs = [
    {key:"today",label:"Today"},{key:"upcoming",label:"Upcoming"},
    { key: "active", label: "Active" },
    { key: "unread", label: "Unread" },
    { key: "overdue", label: "Overdue" },
    { key: "resolved", label: "Resolved" },
    { key: "all", label: "All" },
  ];

  return (
    <div className="space-y-5">
      <Notice error={markRead.error??snooze.error}/>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-stone-900">Notifications & Tasks</h1>
          <p className="text-sm text-stone-500">
            Marking an alert read does <strong>not</strong> resolve the booking, return, or payment task.
          </p>
        </div>

        {staff?.role!=="tailor"&&<div className="text-xs">
          {health.isPending ? <span role="status">Checking automatic alerts…</span> : health.error ? <span>Scheduler status unavailable</span> : health.data?.healthy ? (
            <span className="inline-flex items-center gap-1.5 bg-emerald-50 text-emerald-800 border border-emerald-200 px-3 py-1 rounded-full">
              <CheckCircle2 className="h-3.5 w-3.5" /> Automatic alerts up to date
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 bg-amber-50 text-amber-800 border border-amber-200 px-3 py-1 rounded-full">
              <AlertTriangle className="h-3.5 w-3.5" /> Automatic alerts need attention
            </span>
          )}
        </div>}
      </div>

      <div className="flex gap-2 flex-wrap">
        {tabs.map((t) => (
          <button
            key={t.key}
            aria-pressed={filter===t.key} onClick={() => setFilter(t.key)}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium border transition ${
              filter === t.key
                ? "bg-stone-900 text-white border-stone-900"
                : "bg-white text-stone-700 border-stone-200 hover:bg-stone-50"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="bg-white rounded-xl border border-stone-200 divide-y divide-stone-100">
        {error ? <div className="p-4"><Notice error={error}/><button className="btn-secondary mt-2" onClick={()=>void refetch()}>Retry loading alerts</button></div> : isLoading ? (
          <div role="status" className="p-6 text-sm text-stone-500">Loading alerts...</div>
        ) : !data?.notifications.length ? (
          <div className="p-6 text-sm text-stone-500">No notifications in this view.</div>
        ) : (
          data.notifications.map((n) => (
            <div
              key={n.id}
              className={`p-4 flex flex-wrap items-center justify-between gap-3 ${
                !n.read_at && n.state === "active" ? "bg-rose-50/40" : ""
              }`}
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span
                    className={`text-[11px] font-semibold uppercase px-2 py-0.5 rounded-full ${
                      n.severity === "urgent"
                        ? "bg-rose-100 text-rose-800"
                        : n.severity === "warning"
                          ? "bg-amber-100 text-amber-800"
                          : "bg-stone-100 text-stone-700"
                    }`}
                  >
                    {n.severity}
                  </span>
                  <span className="text-sm font-medium text-stone-900">{n.summary_text}</span>
                </div>
                <div className="text-xs text-stone-500 flex items-center gap-3">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3 w-3" /> Due: {fmtDateTime(n.due_at)}
                  </span>
                  <span className="capitalize">State: {n.state}</span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {n.state==="active"&&<button className="btn-secondary" disabled={snooze.isPending} onClick={()=>snooze.mutate(n.id)}>Snooze 1 hour</button>}
                <Link
                  to={n.source_link || "/"}
                  className="text-xs font-medium text-rose-700 hover:underline px-2.5 py-1.5 rounded-lg border border-rose-200 bg-white"
                >
                  Open source
                </Link>
                {!n.read_at && (
                  <button
                    disabled={markRead.isPending} onClick={() => markRead.mutate(n.id)}
                    className="text-xs font-medium text-stone-700 hover:bg-stone-100 px-2.5 py-1.5 rounded-lg border border-stone-200"
                  >
                    Mark read
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
