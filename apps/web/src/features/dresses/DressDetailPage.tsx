import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, CheckCircle2 } from "lucide-react";
import { apiFetch, fmtDate, fmtDateTime, fmtINR } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { DressInsights } from "./DressInsights";
import { Notice } from "../../components/WorkflowUI";

export function DressDetailPage() {
  const { pieceId } = useParams<{ pieceId: string }>();
  const { staff } = useAuth();
  const isOwner = staff?.role === "owner";
  const qc = useQueryClient();

  const { data, isLoading, error } = useQuery({
    queryKey: ["dress", pieceId],
    queryFn: () => apiFetch<any>(`/api/reports/dresses/${pieceId}`),
    enabled: Boolean(pieceId),
  });

  const completeCareMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/rentals/pieces/${pieceId}/care/complete`, { method: "POST" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["dress", pieceId] });
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });

  if (isLoading) return <div className="text-sm text-stone-500">Loading dress record...</div>;
  if (error || !data) {
    return (
      <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl p-4 text-sm">
        Could not load dress: {error instanceof Error ? error.message : "Not found"}
      </div>
    );
  }

  const { dress, upcomingBookings, pastBookings, events, careRecords, costAllocations } = data;

  return (
    <div className="space-y-6">
      <Notice error={completeCareMutation.error}/>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Link
            to="/"
            className="text-xs text-stone-500 hover:text-stone-800 inline-flex items-center gap-1 mb-2"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Dashboard
          </Link>
          <h1 className="text-2xl font-semibold text-stone-900">
            {dress.pieceCode} — {dress.productName}
          </h1>
          <p className="text-sm text-stone-500">
            Style {dress.styleCode} · {dress.sizeLabel} {dress.colourLabel} · Maintenance:{" "}
            <strong className="capitalize">{dress.hasOverdueReturn?"Return overdue":dress.isCurrentlyOut?"With customer":dress.maintenanceState}</strong>
          </p>
        </div>

        {["cleaning", "repair"].includes(dress.maintenanceState) && (
          <button
            onClick={() => completeCareMutation.mutate()}
            disabled={completeCareMutation.isPending}
            className="inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium px-4 py-2 rounded-lg"
          >
            <CheckCircle2 className="h-4 w-4" /> Mark Care Complete
          </button>
        )}
      </div>

      {/* Purchase & Cost Recovery Cards (Owner Only) */}
      {isOwner && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <Stat
            label="Acquisition Cost"
            value={
              dress.acquisitionCostPaise === null ? "Unknown" : fmtINR(dress.acquisitionCostPaise)
            }
          />
          <Stat
            label="Paid Toward Purchase"
            value={
              dress.purchasePaidAllocatedPaise === null
                ? dress.paymentAllocationStatus
                : fmtINR(dress.purchasePaidAllocatedPaise)
            }
          />
          <Stat
            label="Supplier Balance Due"
            value={
              dress.supplierDuePaise === null ? "Unallocated" : fmtINR(dress.supplierDuePaise)
            }
          />
          <Stat label="Direct Care Costs" value={fmtINR(dress.directCareCostsPaise)} />
          <Stat
            label="Still to Recover"
            value={
              dress.amountStillToRecoverPaise === null
                ? "Unknown"
                : fmtINR(dress.amountStillToRecoverPaise)
            }
            sub={`Basis ${fmtINR(dress.costRecoveryBasisPaise)}`}
          />
        </div>
      )}

      {/* Rental Performance & Separate Money Buckets */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Stat label="Times Rented (Actual)" value={dress.timesRented} sub="Handovers only" />
        <Stat label="Rental Fee Billed" value={fmtINR(dress.rentalFeeBilledPaise)} />
        <Stat
          label="Collected (Performed)"
          value={fmtINR(dress.performedFeeCollectedPaise)}
          sub="Counts toward recovery"
        />
        <Stat label="Customer Balance Due" value={fmtINR(dress.customerTotalDuePaise)} />
        <Stat
          label="Deposit Held (Separate)"
          value={fmtINR(dress.depositHeldPaise)}
          sub={`Future adv: ${fmtINR(dress.futureAdvanceCollectedPaise)}`}
        />
      </div>

      {/* Upcoming Bookings */}
      <section className="bg-white rounded-xl border border-stone-200 p-5">
        <h2 className="font-semibold text-stone-900 mb-3">
          Upcoming Reservations ({upcomingBookings.length})
        </h2>
        {upcomingBookings.length === 0 ? (
          <p className="text-sm text-stone-500">No upcoming reservations.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs uppercase text-stone-500 border-b border-stone-100">
                <tr>
                  <th className="text-left py-2">Booking</th>
                  <th className="text-left py-2">Customer</th>
                  <th className="text-left py-2">Pickup</th>
                  <th className="text-left py-2">Return</th>
                  <th className="text-right py-2">Agreed Fee</th>
                  <th className="text-right py-2">Advance</th>
                  <th className="text-right py-2">Deposit Held</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {upcomingBookings.map((b: any) => (
                  <tr key={b.id}>
                    <td className="py-2 font-medium">{b.booking_number}</td>
                    <td className="py-2">{b.customer_name}</td>
                    <td className="py-2">{fmtDate(b.scheduled_pickup_at)}</td>
                    <td className="py-2">{fmtDate(b.scheduled_return_at)}</td>
                    <td className="py-2 text-right">{fmtINR(b.agreed_rental_fee_paise)}</td>
                    <td className="py-2 text-right">{fmtINR(b.collected_paise)}</td>
                    <td className="py-2 text-right">{fmtINR(b.deposit_held_paise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Past Rentals */}
      <section className="bg-white rounded-xl border border-stone-200 p-5">
        <h2 className="font-semibold text-stone-900 mb-3">
          Rental History ({pastBookings.length})
        </h2>
        {pastBookings.length === 0 ? (
          <p className="text-sm text-stone-500">No past handovers recorded.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs uppercase text-stone-500 border-b border-stone-100">
                <tr>
                  <th className="text-left py-2">Booking</th>
                  <th className="text-left py-2">Customer</th>
                  <th className="text-left py-2">Status</th>
                  <th className="text-left py-2">Actual Pickup</th>
                  <th className="text-right py-2">Agreed Fee</th>
                  <th className="text-right py-2">Collected</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {pastBookings.map((b: any) => (
                  <tr key={b.id}>
                    <td className="py-2 font-medium">{b.booking_number}</td>
                    <td className="py-2">{b.customer_name}</td>
                    <td className="py-2 capitalize">{b.status}</td>
                    <td className="py-2">{fmtDate(b.actual_pickup_at)}</td>
                    <td className="py-2 text-right">{fmtINR(b.agreed_rental_fee_paise)}</td>
                    <td className="py-2 text-right">{fmtINR(b.collected_paise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Owner-only Direct Care Cost Allocations */}
      {isOwner && (
        <section className="bg-white rounded-xl border border-stone-200 p-5">
          <h2 className="font-semibold text-stone-900 mb-3">Direct Care & Cost Allocations</h2>
          {!costAllocations || costAllocations.length === 0 ? (
            <p className="text-sm text-stone-500">No direct cost allocations linked yet.</p>
          ) : (
            <ul className="divide-y divide-stone-100 text-sm">
              {costAllocations.map((c: any) => (
                <li key={c.id} className="py-2 flex justify-between">
                  <span>
                    <span className="font-medium capitalize">{c.cost_category}</span> —{" "}
                    {c.notes || c.expense_category} ({fmtDate(c.cost_date)})
                  </span>
                  <span className="font-semibold">{fmtINR(c.amount_paise)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Activity & Care Log */}
      <DressInsights data={data} owner={isOwner}/>
      <section className="bg-white rounded-xl border border-stone-200 p-5">
        <h2 className="font-semibold text-stone-900 mb-3">Activity Log</h2>
        <ul className="divide-y divide-stone-100 text-sm">
          {events.map((ev: any) => (
            <li key={ev.id} className="py-2 flex flex-wrap justify-between gap-2">
              <span>
                <span className="font-medium capitalize">{ev.event_type.replace("_", " ")}</span>
                {ev.note ? ` — ${ev.note}` : ""}
                <span className="text-xs text-stone-400 ml-2">by {ev.actor_name}</span>
              </span>
              <span className="text-xs text-stone-500">{fmtDateTime(ev.occurred_at)}</span>
            </li>
          ))}
        </ul>
        {careRecords.length > 0 && (
          <div className="mt-4 pt-3 border-t border-stone-100 text-xs text-stone-500">
            Care records: {careRecords.length} total
          </div>
        )}
      </section>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="bg-white border border-stone-200 rounded-xl p-4">
      <div className="text-xs text-stone-500">{label}</div>
      <div className="text-lg font-semibold text-stone-900 mt-1">{value}</div>
      {sub && <div className="text-[11px] text-stone-400 mt-0.5">{sub}</div>}
    </div>
  );
}
