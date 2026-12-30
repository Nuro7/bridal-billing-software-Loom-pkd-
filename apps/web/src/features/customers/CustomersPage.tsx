import {AddCustomerDialog} from './AddCustomerDialog';
import {useState,useEffect} from 'react';
import {useQuery,keepPreviousData} from '@tanstack/react-query';
import {useSearchParams} from 'react-router-dom';
import {Plus,Search,ArrowUpRight} from 'lucide-react';
import {apiFetch,fmtINR} from '../../lib/api';
import {CustomerRecord} from './CustomerRecord';
import {Notice,Empty} from '../../components/WorkflowUI';
import {QueryError} from '../../components/PageState';
export function CustomersPage(){
 const [params,setParams]=useSearchParams();const [q,setQ]=useState(''),[debounced,setDebounced]=useState(''),[create,setCreate]=useState(false),[selected,setSelected]=useState<string|null>(params.get('customer')),[message,setMessage]=useState('');
 useEffect(()=>{const timer=setTimeout(()=>setDebounced(q),200);return()=>clearTimeout(timer);},[q]);useEffect(()=>{if(params.get('customer'))setSelected(params.get('customer'));},[params]);
 const customers=useQuery({queryKey:['customers',debounced],queryFn:()=>apiFetch<any>(`/api/customers?q=${encodeURIComponent(debounced)}`),placeholderData:keepPreviousData});
 return <div className="space-y-6"><div className="page-heading"><div><h1>Customers</h1><p>One place for their orders, measurements and payments.</p></div><button className="btn" onClick={()=>setCreate(true)}><Plus size={16}/> Add customer</button></div><Notice message={message}/><div className="list-toolbar"><label className="list-search"><Search size={17}/><input aria-label="Search customers" placeholder="Search by name or phone…" value={q} onChange={e=>setQ(e.target.value)}/>{q&&<button aria-label="Clear search" onClick={()=>setQ('')}>×</button>}</label><span className="text-xs text-stone-500">{customers.isFetching?'Updating…':`${customers.data?.customers.length??0} customers shown`}</span></div>{customers.error&&<QueryError error={customers.error} retry={()=>void customers.refetch()}/>}<section className="panel"><div className="table-scroll" aria-busy={customers.isFetching}><table className="data-table"><thead><tr><th>Customer</th><th>Contact</th><th>Address</th><th>Outstanding</th><th/></tr></thead><tbody>{customers.data?.customers.map((c:any)=><tr key={c.id}><td><button className="text-action" onClick={()=>setSelected(c.id)}>{c.full_name}</button></td><td>{c.phone_raw||'—'}</td><td className="text-stone-500">{c.address||'—'}</td><td className="money">{fmtINR(c.balance_due_paise)}</td><td><button className="text-action" onClick={()=>setSelected(c.id)}>History & payments <ArrowUpRight size={14}/></button></td></tr>)}</tbody></table>{customers.isPending?<p className="empty-copy" role="status">Loading customers…</p>:customers.data?.customers.length===0&&<Empty>{q?'No matching customers. Try a different name or phone number.':'Add your first customer to create bills, bookings and custom orders.'}</Empty>}</div></section>
 {create&&<AddCustomerDialog onClose={()=>setCreate(false)} onSaved={(customer,duplicate)=>{setCreate(false);setSelected(customer.id);setMessage(duplicate?'Customer saved. Another record shares this phone number.':'Customer saved.');}}/>}
 {selected&&<CustomerRecord customerId={selected} onClose={()=>{setSelected(null);setParams({});}}/>}</div>;
}
