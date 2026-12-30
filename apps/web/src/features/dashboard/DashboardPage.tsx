import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowRight, CheckCircle2, Clock } from "lucide-react";
import { apiFetch, fmtDate, fmtINR } from "../../lib/api";
import { useAuth } from "../../lib/auth";

import { DashboardActivity } from "./DashboardActivity";

interface DressRow {
  id: string;
  pieceCode: string;
  productName: string;
  maintenanceState: string;
  timesRented: number;
  isCurrentlyOut: boolean;
  hasOverdueReturn: boolean;
  upcomingBookingsCount: number;
  nextBookingAt: string | null;
  rentalFeeBilledPaise: number;
  performedFeeCollectedPaise: number;
  customerTotalDuePaise: number;
  depositHeldPaise: number;
  acquisitionCostPaise?: number | null;
  purchasePaidAllocatedPaise?: number | null;
  supplierDuePaise?: number | null;
  paymentAllocationStatus?: string;
  directCareCostsPaise?: number;
  amountStillToRecoverPaise?: number | null;
  showIncompleteDataWarning?: boolean;
}

interface DashboardResponse {
  summary: {
    totalPieces: number;
    availableNow: number;
    currentlyOut: number;
    overdueReturns: number;
    inCare: number;
    upcomingPickups: number;
    depositsHeldPaise: number;
    customerDuePaise: number;
    supplierDuePaise?: number;
    upcomingCustomDeliveries: number;
    unresolvedAlerts: number;
  };
  mostRented: DressRow[];
  dresses: DressRow[];
  attention: DressRow[];
  workerHealth: { started_at: string; health_status: string; healthy: boolean } | null;
}

export function DashboardPage() {
  const { staff } = useAuth();
  const isOwner = staff?.role === "owner";
  const [search,setSearch]=useState("");const [view,setView]=useState("all");

  const { data, isLoading, error } = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => apiFetch<DashboardResponse>("/api/reports/dashboard"),
    refetchInterval:30000,
  });

  if (isLoading) return <div className="text-sm text-stone-500">Loading dashboard...</div>;
  if (error || !data) {
    return (
      <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl p-4 text-sm">
        Failed to load dashboard: {error instanceof Error ? error.message : "Unknown error"}
      </div>
    );
  }

  const { summary, dresses, attention, workerHealth } = data;
  const shown=dresses.filter(d=>`${d.pieceCode} ${d.productName}`.toLowerCase().includes(search.toLowerCase())).filter(d=>
    view==="out"?d.isCurrentlyOut:view==="due"?d.customerTotalDuePaise>0:view==="recovery"?typeof d.amountStillToRecoverPaise==="number"&&d.amountStillToRecoverPaise>0:view==="idle"?d.timesRented===0&&!d.isCurrentlyOut:true).sort((a,b)=>view==="popular"?b.timesRented-a.timesRented:a.pieceCode.localeCompare(b.pieceCode));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-stone-900">Your boutique, today</h1>
          <p className="text-sm text-stone-500">
            See what needs your attention, then get on with the day.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          {workerHealth?.healthy ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
              <CheckCircle2 className="h-3.5 w-3.5" /> Automatic alerts up to date
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
              <Clock className="h-3.5 w-3.5" /> Automatic alerts need attention
            </span>
          )}
        </div>
      </div>

      <DashboardActivity/>
      <div className="section-heading"><div><h2>Dress & booking snapshot</h2><p>Current position across your boutique.</p></div><Link className="text-action" to="/products">View stock <ArrowRight size={14}/></Link></div>
      <div className="snapshot-grid">
        <KpiCard label="Available now" value={summary.availableNow} to="/rentals" />
        <KpiCard label="Currently out" value={summary.currentlyOut} to="/rentals" />
        <KpiCard label="Upcoming pickups" value={summary.upcomingPickups} to="/rentals?status=reserved" />
        <KpiCard label="Upcoming deliveries" value={summary.upcomingCustomDeliveries} to="/custom-orders" />
        <KpiCard
          label="Overdue returns"
          value={summary.overdueReturns}
          to="/notifications"
          tone={summary.overdueReturns > 0 ? "danger" : "default"}
        />
        <KpiCard label="Customer due" value={fmtINR(summary.customerDuePaise)} to="/customers" />
        {isOwner && (
          <KpiCard
            label="Supplier due"
            value={fmtINR(summary.supplierDuePaise ?? 0)}
            to="/purchases"
          />
        )}
        <KpiCard
          label="Deposits held"
          value={fmtINR(summary.depositsHeldPaise)}
          to="/rentals"
          hint="Refundable liability"
        />
      </div>

      {/* Dress Analysis Table */}
      <section className="bg-white rounded-xl border border-stone-200 overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-stone-100">
          <div>
            <h2 className="font-semibold text-stone-900">Dress performance</h2>
            <p className="text-xs text-stone-500">
              Lifetime recovery excludes future-booking advances, tax, and refundable deposits.
            </p>
          </div>
          <Link to="/reports" className="text-xs font-medium text-rose-700 hover:underline inline-flex items-center gap-1">
            Full reports & exports <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_14rem] gap-3 p-4 border-b border-stone-100"><label className="field"><span>Find a dress</span><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Dress code or name"/></label><label className="field"><span>Review list</span><select value={view} onChange={e=>setView(e.target.value)}><option value="all">All dresses</option><option value="popular">Most rented</option><option value="out">Currently out</option><option value="due">Customer payments due</option><option value="idle">No rentals recorded — review</option>{isOwner&&<option value="recovery">Cost still to recover</option>}</select></label></div>

        <div className="overflow-x-auto">
          <table className="data-table w-full min-w-[1000px] text-sm mobile-records">
            <thead className="bg-stone-50 text-xs text-stone-500">
              <tr>
                <th className="text-left px-5 py-3">Piece</th>
                <th className="text-left px-4 py-3">State</th>
                {isOwner && <th className="text-right px-4 py-3">Purchase Cost</th>}
                {isOwner && <th className="text-right px-4 py-3">Supplier Due</th>}
                <th className="text-right px-4 py-3">Times Rented</th>
                <th className="text-right px-4 py-3">Collected (Used)</th>
                <th className="text-right px-4 py-3">Customer Due</th>
                {isOwner && <th className="text-right px-4 py-3">Still to Recover</th>}
                <th className="text-left px-4 py-3">Next Booking</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {shown.slice(0,12).map((d) => (
                <tr key={d.id} className="hover:bg-rose-50/40 transition">
                  <td className="px-5 py-3">
                    <Link
                      to={`/dresses/${d.id}`}
                      className="font-semibold text-rose-700 hover:underline"
                    >
                      {d.pieceCode}
                    </Link>
                    <div className="text-xs text-stone-500">{d.productName}</div>
                  </td>
                  <td data-label="Status" className="px-4 py-3">
                    <StateBadge
                      state={d.hasOverdueReturn ? "overdue" : d.isCurrentlyOut ? "out" : d.maintenanceState}
                    />
                  </td>
                  {isOwner && (
                    <td data-label="Purchase cost" className="px-4 py-3 text-right font-medium">
                      {d.acquisitionCostPaise === null || d.acquisitionCostPaise === undefined
                        ? "Unknown"
                        : fmtINR(d.acquisitionCostPaise)}
                    </td>
                  )}
                  {isOwner && (
                    <td data-label="Supplier due" className="px-4 py-3 text-right">
                      {d.supplierDuePaise === null || d.supplierDuePaise === undefined ? (
                        <span className="text-xs text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full">
                          {d.paymentAllocationStatus ?? "unallocated"}
                        </span>
                      ) : (
                        fmtINR(d.supplierDuePaise)
                      )}
                    </td>
                  )}
                  <td data-label="Times rented" className="px-4 py-3 text-right font-medium">{d.timesRented}</td>
                  <td data-label="Collected for past rentals" className="px-4 py-3 text-right">{fmtINR(d.performedFeeCollectedPaise)}</td>
                  <td data-label="Customer due" className="px-4 py-3 text-right font-medium text-amber-800">
                    {fmtINR(d.customerTotalDuePaise)}
                  </td>
                  {isOwner && (
                    <td data-label="Still to recover" className="px-4 py-3 text-right font-semibold">
                      {d.amountStillToRecoverPaise === null || d.amountStillToRecoverPaise === undefined
                        ? "Unknown"
                        : fmtINR(d.amountStillToRecoverPaise)}
                    </td>
                  )}
                  <td data-label="Next booking" className="px-4 py-3 text-xs text-stone-600">{fmtDate(d.nextBookingAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {shown.length>12&&<p className="help-copy p-4">Showing 12 matching dresses. Use the search to narrow this list or open full reports for all pieces.</p>}
        {shown.length===0&&<p className="p-5 text-sm text-stone-500">No dresses match this review list.</p>}
      </section>

      {/* Needs Attention */}
      {attention.length > 0 && (
        <section className="bg-white rounded-xl border border-stone-200 p-5">
          <div className="flex items-center gap-2 mb-3">
            <AlertTriangle className="h-4 w-4 text-amber-600" />
            <h2 className="font-semibold text-stone-900">Needs Attention</h2>
          </div>
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-3">
            {attention.map((d) => (
              <Link
                key={d.id}
                to={`/dresses/${d.id}`}
                className="border border-stone-200 hover:border-rose-300 rounded-lg p-3.5 transition flex flex-col gap-1"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-sm text-stone-900">{d.pieceCode}</span>
                  <StateBadge
                    state={d.hasOverdueReturn ? "overdue" : d.maintenanceState}
                  />
                </div>
                <div className="text-xs text-stone-500">
                  {d.hasOverdueReturn && "Return is overdue. "}
                  {d.maintenanceState === "cleaning" && "Cleaning in progress. "}
                  {d.customerTotalDuePaise > 0 && `Customer due ${fmtINR(d.customerTotalDuePaise)}. `}
                  {isOwner &&
                    typeof d.amountStillToRecoverPaise === "number" &&
                    d.amountStillToRecoverPaise > 0 &&
                    `Still to recover ${fmtINR(d.amountStillToRecoverPaise)}.`}
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function KpiCard({
  label,
  value,
  to,
  tone = "default",
  hint,
}: {
  label: string;
  value: string | number;
  to: string;
  tone?: "default" | "danger";
  hint?: string;
}) {
  return (
    <Link
      to={to}
      className={`rounded-xl border p-4 bg-white hover:shadow-sm transition ${
        tone === "danger" ? "border-rose-300 bg-rose-50/40" : "border-stone-200"
      }`}
    >
      <div className="text-xs font-medium text-stone-500">{label}</div>
      <div className={`text-xl font-semibold mt-1 ${tone === "danger" ? "text-rose-700" : "text-stone-900"}`}>
        {value}
      </div>
      {hint && <div className="text-[11px] text-stone-400 mt-0.5">{hint}</div>}
    </Link>
  );
}

function StateBadge({ state }: { state: string }) {
  const styles: Record<string, string> = {
    available: "bg-emerald-50 text-emerald-700 border-emerald-200",
    cleaning: "bg-sky-50 text-sky-700 border-sky-200",
    repair: "bg-amber-50 text-amber-800 border-amber-200",
    out: "bg-indigo-50 text-indigo-700 border-indigo-200",
    overdue: "bg-rose-100 text-rose-800 border-rose-300",
    retired: "bg-stone-100 text-stone-600 border-stone-300",
  };
  return (
    <span
      className={`inline-block text-[11px] font-medium px-2 py-0.5 rounded-full border capitalize ${
        styles[state] ?? "bg-stone-100 text-stone-700 border-stone-200"
      }`}
    >
      {state}
    </span>
  );
}
