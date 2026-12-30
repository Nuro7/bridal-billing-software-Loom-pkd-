import {useId,useState} from "react";
import {Field} from "./WorkflowUI";

type Choice = {id:string;label:string;code?:string};
export function SearchPicker({label,selected,choices,onSelect,query,onQuery,loading=false,error=false,placeholder}:
  {label:string;selected?:Choice;choices:Choice[];onSelect:(choice:Choice|null)=>void;
   query?:string;onQuery?:(value:string)=>void;loading?:boolean;error?:boolean;placeholder:string}) {
  const [text,setText]=useState("");
  const [open,setOpen]=useState(false);
  const listId=useId();
  const term=query??text;
  function change(value:string){setText(value);onQuery?.(value);}
  function choose(choice:Choice){onSelect(choice);change("");setOpen(false);}
  const visible=choices.filter(c=>onQuery||!term.trim()||
    (c.label+" "+(c.code??"")).toLowerCase().includes(term.trim().toLowerCase()));
  return <div className="search-picker">
    {selected?<div className="picker-selection"><div><span>{label}</span><strong>{selected.label}</strong></div>
      <button type="button" aria-label={`Change ${label.toLowerCase()}`} className="text-action" onClick={()=>{onSelect(null);setOpen(true);}}>Change</button></div>:
      <Field label={label}><input type="search" value={term} placeholder={placeholder} aria-controls={listId}
        onFocus={()=>setOpen(true)} onChange={e=>{change(e.target.value);setOpen(true);}}
        onKeyDown={e=>{
          if(e.key==="Escape"&&open){setOpen(false);return;}
          if(e.key!=="Enter")return;
          e.preventDefault();
          if(loading||error||!open)return;
          const exact=visible.find(c=>c.code?.toLowerCase()===term.trim().toLowerCase());
          if(exact)choose(exact);
          else if(term.trim()&&visible.length===1)choose(visible[0]!);
        }}/></Field>}
    <div id={listId} hidden={!!selected||!open}>
      {loading?<p role="status" className="help-copy">Searching…</p>:error?<p role="alert" className="help-copy">Couldn’t load choices. Try again.</p>:
        visible.length===0?<p role="status" className="help-copy">No matches. Try another search.</p>:
        <div className="picker-results" role="group" aria-label={`${label} results`}>
          {visible.slice(0,12).map(choice=><button type="button" key={choice.id} onClick={()=>choose(choice)}>{choice.label}</button>)}
          {visible.length>12&&<p className="help-copy">Type more to narrow the results.</p>}
        </div>}
    </div>
  </div>;
}
