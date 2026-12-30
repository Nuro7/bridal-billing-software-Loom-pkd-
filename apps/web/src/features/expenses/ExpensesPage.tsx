import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, fmtDate, fmtINR } from "../../lib/api";
import { Dialog,Field,Notice,PaymentMethod,toPaise,uploadFile } from "../../components/WorkflowUI";

export function ExpensesPage() {
  const qc = useQueryClient();
  const [category, setCategory] = useState("");
  const [expenseDate, setExpenseDate] = useState(new Date().toISOString().slice(0, 10));
  const [amountRs, setAmountRs] = useState("");
  const [method, setMethod] = useState<string>("");
  const [notes, setNotes] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [selected,setSelected]=useState<any|null>(null);
  const [proof,setProof]=useState<string|null>(null);
  const [reversed,setReversed]=useState<any|null>(null);

  const expenses = useQuery({ queryKey: ["expenses"], queryFn: () => apiFetch<{ expenses: any[] }>("/api/expenses") });

  const createExpense = useMutation({
    mutationFn: () =>
      apiFetch("/api/expenses", {
        method: "POST",
        idempotencyKey: crypto.randomUUID(),
        body: JSON.stringify({
          category,
          expenseDate,
          amountPaise: toPaise(amountRs),
          method,
          notes,
          proofFileId:proof,
        }),
      }),
    onSuccess: () => {
      setNotes("");setCategory("");setAmountRs("");setMethod("");setProof(null); setErr(null);
      void qc.invalidateQueries({ queryKey: ["expenses"] });
    },
    onError: (e: Error) => setErr(e.message),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-stone-900">Expenses & Direct Dress Costs</h1>
        <p className="text-sm text-stone-500">
          One combined cleaning/repair bill counts once globally while allocating exact shares to individual dresses.
        </p>
      </div>

      {err && <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-lg px-4 py-2 text-sm">{err}</div>}

      <form onSubmit={(e: FormEvent) => { e.preventDefault(); createExpense.mutate(); }} className="bg-white rounded-xl border border-stone-200 p-5 grid md:grid-cols-5 gap-3">
        <Field label="Category"><input required value={category} onChange={e=>setCategory(e.target.value)} /></Field>
        <Field label="Expense date"><input required type="date" value={expenseDate} onChange={e=>setExpenseDate(e.target.value)} /></Field>
        <Field label="Amount (₹)"><input required type="number" min="0.01" step="0.01" value={amountRs} onChange={e=>setAmountRs(e.target.value)} /></Field>
        <Field label="Payment method"><select required value={method} onChange={e=>setMethod(e.target.value)}><option value="">Choose payment method</option><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank_other">Bank / other</option></select></Field>
        <button disabled={createExpense.isPending} type="submit" className="bg-rose-600 hover:bg-rose-700 text-white text-sm font-medium rounded-lg px-4 py-2">
          Record Expense
        </button>
        <input placeholder="Notes / receipt reference" value={notes} onChange={(e) => setNotes(e.target.value)} className="md:col-span-5 border border-stone-300 rounded-lg px-3 py-2 text-sm" />
        <label className="md:col-span-5 text-sm text-stone-500">Receipt / proof (optional)<input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" onChange={async e=>{const f=e.target.files?.[0];if(!f)return;try{setProof((await uploadFile(f,"owner_only")).id);}catch(error){setErr(error instanceof Error?error.message:"Upload failed");}}}/></label>
      </form>

      <div className="space-y-4">
        {expenses.data?.expenses.map((e) => (
          <div key={e.id} className="bg-white rounded-xl border border-stone-200 p-5 space-y-3">
            <div className="flex justify-between">
              <div>
                <div className="font-semibold text-stone-900">{e.category}</div>
                <div className="text-xs text-stone-500">
                  {fmtDate(e.expense_date)} · {e.method.toUpperCase()} · {e.notes}
                </div>
              </div>
              <div className="text-right">
                <div className="text-lg font-semibold">{fmtINR(e.amount_paise)}</div>
                <div className="text-xs text-stone-500">Allocated to dresses: {fmtINR(e.allocated_paise)}</div>
              </div>
            </div>

            {e.piece_allocations && e.piece_allocations.length > 0 && (
              <div className="flex flex-wrap gap-2 text-xs">
                {e.piece_allocations.map((a: any) => (
                  <span key={a.id} className="bg-stone-100 px-2.5 py-1 rounded-md">
                    <strong>{a.piece_code}</strong>: {fmtINR(a.amount_paise)} ({a.cost_category})
                  </span>
                ))}
              </div>
            )}
            <div className="flex gap-3">{!e.is_reversed&&!e.reverses_expense_id&&Number(e.allocated_paise)<Number(e.amount_paise)&&<button className="btn-secondary" onClick={()=>setSelected(e)}>Allocate cost to a dress</button>}{!e.is_reversed&&!e.reverses_expense_id&&<button className="btn-danger" onClick={()=>setReversed(e)}>Reverse incorrect expense</button>}{(e.is_reversed||e.reverses_expense_id)&&<span className="state-pill">{e.is_reversed?"Reversed — history retained":"Linked reversal"}</span>}{e.proof_file_id&&<a className="btn-secondary" href={`/api/files/${e.proof_file_id}`} target="_blank" rel="noreferrer">View receipt</a>}</div>
          </div>
        ))}
      </div>
      {selected&&<CostAllocation expense={selected} onClose={()=>setSelected(null)} onSaved={()=>{setSelected(null);void qc.invalidateQueries();}}/>}
      {reversed&&<ReverseExpense expense={reversed} onClose={()=>setReversed(null)} onSaved={()=>{setReversed(null);void qc.invalidateQueries();}}/>}
    </div>
  );
}

function ReverseExpense({expense,onClose,onSaved}:{expense:any;onClose:()=>void;onSaved:()=>void}){
  const [reason,setReason]=useState("");const save=useMutation({mutationFn:()=>apiFetch(`/api/expenses/${expense.id}/reverse`,{method:"POST",idempotencyKey:crypto.randomUUID(),body:JSON.stringify({reason})}),onSuccess:onSaved});
  return <Dialog title="Reverse an incorrect expense" onClose={onClose}><form className="space-y-4" onSubmit={e=>{e.preventDefault();save.mutate();}}><Notice error={save.error}/><p className="text-sm">This records a linked reversal for {fmtINR(expense.amount_paise)} and its dress cost shares. The original history is preserved.</p><Field label="Correction reason"><textarea required minLength={2} value={reason} onChange={e=>setReason(e.target.value)}/></Field><button className="btn-danger" disabled={save.isPending}>Confirm linked reversal</button></form></Dialog>;
}

function CostAllocation({expense,onClose,onSaved}:{expense:any;onClose:()=>void;onSaved:()=>void}){
  const [piece,setPiece]=useState("");const [amount,setAmount]=useState("");const [category,setCategory]=useState("cleaning");const [notes,setNotes]=useState("");
  const pieces=useQuery({queryKey:["pieces"],queryFn:()=>apiFetch<{pieces:any[]}>("/api/inventory/pieces")});
  const remaining=Number(expense.amount_paise)-Number(expense.allocated_paise);
  const save=useMutation({mutationFn:()=>apiFetch("/api/expenses/allocate",{method:"POST",idempotencyKey:crypto.randomUUID(),body:JSON.stringify({expenseId:expense.id,allocations:[{pieceId:piece,costCategory:category,amountPaise:toPaise(amount),costDate:expense.expense_date.slice(0,10),notes}]})}),onSuccess:onSaved});
  return <Dialog title="Allocate direct dress cost" onClose={onClose}><form className="space-y-4" onSubmit={e=>{e.preventDefault();save.mutate();}}><Notice error={save.error??pieces.error}/><p className="text-sm">Unallocated share of this expense: <strong>{fmtINR(remaining)}</strong>. This adds a dress-level share without recording another expense.</p><Field label="Physical dress"><select required value={piece} onChange={e=>setPiece(e.target.value)}><option value="">Choose dress</option>{pieces.data?.pieces.map(p=><option key={p.id} value={p.id}>{p.piece_code} — {p.product_name}</option>)}</select></Field><Field label="Cost category"><select value={category} onChange={e=>setCategory(e.target.value)}>{["cleaning","repair","alteration","acquisition_extra","other_direct"].map(v=><option key={v} value={v}>{v.replaceAll("_"," ")}</option>)}</select></Field><Field label="Share allocated to this dress (₹)"><input required type="number" min="0.01" step="0.01" max={remaining/100} value={amount} onChange={e=>setAmount(e.target.value)}/></Field><Field label="Allocation notes"><input value={notes} onChange={e=>setNotes(e.target.value)}/></Field><button className="btn" disabled={save.isPending}>Save cost share</button></form></Dialog>;
}
