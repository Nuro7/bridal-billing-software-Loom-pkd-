import {useState} from 'react';
import {useMutation,useQueryClient} from '@tanstack/react-query';
import {apiFetch} from '../../lib/api';
import {Dialog,Field,Notice} from '../../components/WorkflowUI';

export type CustomerChoice = {id:string;full_name:string;phone_raw:string|null};
export function AddCustomerDialog({onClose,onSaved}:{onClose:()=>void;onSaved:(customer:CustomerChoice,duplicate:boolean)=>void}){
 const [name,setName]=useState(''),[phone,setPhone]=useState(''),[address,setAddress]=useState('');
 const qc=useQueryClient();
 const add=useMutation({
   mutationFn:()=>apiFetch<{customer:CustomerChoice;possibleDuplicates:unknown[]}>('/api/customers',{method:'POST',body:JSON.stringify({fullName:name.trim(),phone:phone.trim()||null,address:address.trim()})}),
   onSuccess:r=>{void qc.invalidateQueries({queryKey:['customers']});onSaved(r.customer,Boolean(r.possibleDuplicates?.length));}
 });
 return <Dialog title="Add a customer" onClose={()=>{if(!add.isPending)onClose();}}><form className="space-y-5" onSubmit={e=>{e.preventDefault();add.mutate();}}><p className="help-copy mt-0">Search for an existing customer first. Their details can be reused across every service.</p><Notice error={add.error}/><Field label="Customer name"><input autoFocus required value={name} onChange={e=>setName(e.target.value)} autoComplete="name"/></Field><Field label="Phone number, optional"><input type="tel" value={phone} onChange={e=>setPhone(e.target.value)} autoComplete="tel"/></Field><Field label="Address, optional"><textarea value={address} onChange={e=>setAddress(e.target.value)} autoComplete="street-address"/></Field><div className="dialog-footer"><button type="button" className="btn-secondary" disabled={add.isPending} onClick={()=>onClose()}>Cancel</button><button className="btn" disabled={add.isPending||!name.trim()}>{add.isPending?'Saving customer…':'Save customer'}</button></div></form></Dialog>;
}
