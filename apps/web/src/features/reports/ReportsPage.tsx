import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { Link } from "react-router-dom";
import { apiFetch, fmtINR } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { OperationalRegisters } from "./OperationalRegisters";
import { PeriodDressReport } from "./PeriodDressReport";

export function ReportsPage() {
  const { staff } = useAuth();
  const isOwner = staff?.role === "owner";
  const [view,setView]=useState("register");
  const { data } = useQuery({
    queryKey: ["report-dresses"],
    queryFn: () => apiFetch<{ dresses: any[] }>("/api/reports/dresses"),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-stone-900">Reports & Dress Performance</h1>
          <p className="text-sm text-stone-500">
            Review transaction details, dress performance and current balances, then export useful records.
          </p>
        </div>
        <a
          href="/api/reports/dresses-export.csv"
          className="inline-flex items-center gap-2 bg-stone-900 hover:bg-stone-800 text-white text-sm font-medium px-4 py-2 rounded-lg"
        >
          <Download className="h-4 w-4" /> Export Dress Analysis CSV
        </a>
      </div>

      {isOwner&&<Link to="/finance" className="finance-report-link"><div><strong>Monthly & yearly finance</strong><span>Sales summaries, account ledgers, balances and Excel workbooks.</span></div><span>Open finance</span></Link>}
      <div className="workspace-tabs">{[["register","Transaction registers"],["period","Dress usage by period"],["lifetime","Lifetime dress analysis"]].map(([v,l])=><button key={v} className={view===v?"active":""} aria-pressed={view===v} onClick={()=>setView(v!)}>{l}</button>)}</div>
      {view==="register"&&<OperationalRegisters owner={isOwner}/>}
      {view==="period"&&<PeriodDressReport/>}
      {view==="lifetime"&&<div className="bg-white rounded-xl border border-stone-200 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-stone-50 text-xs uppercase text-stone-500">
            <tr>
              <th className="text-left px-4 py-3">Piece</th>
              <th className="text-right px-4 py-3">Times Rented</th>
              <th className="text-right px-4 py-3">Fee Billed</th>
              <th className="text-right px-4 py-3">Collected (Used)</th>
              <th className="text-right px-4 py-3">Future Advance</th>
              <th className="text-right px-4 py-3">Customer Due</th>
              <th className="text-right px-4 py-3">Deposit Held</th>
              {isOwner && <th className="text-right px-4 py-3">Basis</th>}
              {isOwner && <th className="text-right px-4 py-3">Still to Recover</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {data?.dresses.map((d) => (
              <tr key={d.id}>
                <td className="px-4 py-3">
                  <Link to={`/dresses/${d.id}`} className="font-semibold text-rose-700 hover:underline">
                    {d.pieceCode}
                  </Link>
                </td>
                <td className="px-4 py-3 text-right">{d.timesRented}</td>
                <td className="px-4 py-3 text-right">{fmtINR(d.rentalFeeBilledPaise)}</td>
                <td className="px-4 py-3 text-right">{fmtINR(d.performedFeeCollectedPaise)}</td>
                <td className="px-4 py-3 text-right text-stone-500">{fmtINR(d.futureAdvanceCollectedPaise)}</td>
                <td className="px-4 py-3 text-right text-amber-800">{fmtINR(d.customerTotalDuePaise)}</td>
                <td className="px-4 py-3 text-right">{fmtINR(d.depositHeldPaise)}</td>
                {isOwner && <td className="px-4 py-3 text-right">{d.costRecoveryBasisPaise === null ? "Unknown" : fmtINR(d.costRecoveryBasisPaise)}</td>}
                {isOwner && <td className="px-4 py-3 text-right font-semibold">{d.amountStillToRecoverPaise === null ? "Unknown" : fmtINR(d.amountStillToRecoverPaise)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>}
    </div>
  );
}
