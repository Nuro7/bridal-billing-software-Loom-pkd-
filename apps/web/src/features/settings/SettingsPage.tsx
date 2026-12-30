import {PrinterSetup} from "../../components/DocumentPreview";
import {useAuth} from "../../lib/auth";
import {ApiDiagnostics} from "./ApiDiagnostics";
import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "../../lib/api";
import { BusinessEditor,ReminderRules } from "./BusinessEditor";
import { Field, Notice } from "../../components/WorkflowUI";
import { AuditHistory } from "./AuditHistory";

export function SettingsPage() {
  const {staff:viewer} = useAuth();
  const [section,setSection] = useState("Business");
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string | null>(null);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"owner" | "counter" | "tailor">("counter");

  const settings = useQuery({ enabled:viewer?.role==="owner", queryKey: ["settings"], queryFn: () => apiFetch<{ settings: any }>("/api/settings") });
  const staff = useQuery({ enabled:section==="Staff" && viewer?.role==="owner", queryKey: ["staff"], queryFn: () => apiFetch<{ staff: any[] }>("/api/settings/staff") });

  const addStaff = useMutation({
    mutationFn: () =>
      apiFetch("/api/settings/staff", {
        method: "POST",
        body: JSON.stringify({ fullName, email, password, role }),
      }),
    onSuccess: () => {
      setFullName(""); setEmail(""); setPassword(""); setMsg("Staff member created.");
      void qc.invalidateQueries({ queryKey: ["staff"] });
    },
  });

  const s = settings.data?.settings;

  if(viewer?.role!=="owner") return <section className="panel"><h1>Settings require owner access</h1></section>;
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold text-stone-900">Boutique Settings & Staff</h1>
      <nav aria-label="Settings sections" className="flex flex-wrap gap-2">
        {["Business","Reminders","Staff","Change history","Receipt printer","API health"].map(name=>
          <button key={name} type="button" aria-pressed={name===section} className={name===section?"btn":"btn-secondary"} onClick={()=>setSection(name)}>{name}</button>)}
      </nav>
      <Notice error={settings.error}/>
      <div hidden={section!=="Business"}>{settings.isPending && <p role="status">Loading business settings…</p>}{s&&<BusinessEditor key={s.version} settings={s}/>}
        {s&&<p className="help-copy">{s.timezone} · {s.currency} · {s.sample_mode?"Sample documents":"Live documents"}</p>}</div>
      {section==="Reminders"&&<ReminderRules/>}
      {section==="Change history"&&<AuditHistory/>}
      {section==="Receipt printer"&&<PrinterSetup/>}
      {section==="API health"&&viewer?.role==="owner"&&<ApiDiagnostics/>}
      <div hidden={section!=="Staff"} className="space-y-4">
      <Notice message={msg} error={staff.error??addStaff.error}/>
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); addStaff.mutate(); }} className="bg-white rounded-xl border border-stone-200 p-5 grid md:grid-cols-5 gap-3">
        <Field label="Staff name"><input required value={fullName} onChange={(e) => setFullName(e.target.value)} className="border border-stone-300 rounded-lg px-3 py-2 text-sm" /></Field>
        <Field label="Sign-in email"><input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="border border-stone-300 rounded-lg px-3 py-2 text-sm" /></Field>
        <Field label="Password (8 or more characters)"><input required type="password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} className="border border-stone-300 rounded-lg px-3 py-2 text-sm" /></Field>
        <Field label="Staff role"><select value={role} onChange={(e) => setRole(e.target.value as any)} className="border border-stone-300 rounded-lg px-3 py-2 text-sm">
          <option value="counter">Counter</option>
          <option value="tailor">Tailor</option>
          <option value="owner">Owner</option>
        </select></Field>
        <button disabled={addStaff.isPending} type="submit" className="bg-rose-600 hover:bg-rose-700 text-white text-sm font-medium rounded-lg px-4 py-2">
          {addStaff.isPending?"Saving…":"Add staff"}
        </button>
      </form>

      <section className="bg-white rounded-xl border border-stone-200 overflow-x-auto">
        <div className="px-5 py-3 border-b border-stone-100 font-semibold text-sm">Staff Accounts</div>
        <table className="w-full text-sm">
          <thead className="bg-stone-50 text-xs uppercase text-stone-500">
            <tr>
              <th className="text-left px-4 py-2.5">Name</th>
              <th className="text-left px-4 py-2.5">Email</th>
              <th className="text-left px-4 py-2.5">Role</th>
              <th className="text-left px-4 py-2.5">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {staff.data?.staff.map((u) => (
              <tr key={u.id}>
                <td className="px-4 py-2.5 font-medium">{u.full_name}</td>
                <td className="px-4 py-2.5">{u.email}</td>
                <td className="px-4 py-2.5 uppercase text-xs font-semibold text-rose-700">{u.role}</td>
                <td className="px-4 py-2.5">{u.is_active ? "Active" : "Inactive"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      </div>
    </div>
  );
}
