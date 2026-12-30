import {useRef,useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {apiFetch} from "../../lib/api";
import {Field,Notice,uploadFile} from "../../components/WorkflowUI";

type Product = {id:string;name:string;photo_file_id:string|null};

export function ProductPhoto({id}:{id?:string}) {
  const {data}=useQuery({
    queryKey:["products"],
    queryFn:()=>apiFetch<{products:Product[]}>("/api/catalogue/products"),
    enabled:!!id,
    select:catalogue=>catalogue.products.find(product=>product.id===id)
  });
  if(!data?.photo_file_id)return null;
  const url="/api/files/"+data.photo_file_id;
  return <a href={url} target="_blank" rel="noreferrer" className="inline-block align-middle mr-3" aria-label={"Open photo of "+data.name}>
    <img src={url} alt={data.name} loading="lazy" className="w-16 h-20 rounded-lg object-contain bg-stone-50"/>
  </a>;
}

export function useProductPhoto(initial:string|null=null){
  const [preview,setPreview]=useState(initial?"/api/files/"+initial:"");
  const [error,setError]=useState("");
  const [reading,setReading]=useState(false);
  const file=useRef<File|null>(null);
  const stored=useRef(initial);
  const input=useRef<HTMLInputElement>(null);

  async function choose(next:File){
    setError("");
    setReading(true);
    try{
      if(!["image/jpeg","image/png","image/webp"].includes(next.type)||next.size>10*1024*1024)
        throw Error("Choose a JPEG, PNG or WebP image up to 10 MB.");
      const reader=new FileReader();
      const url=await new Promise<string>((resolve,reject)=>{
        reader.onload=()=>resolve(String(reader.result));
        reader.onerror=()=>reject(Error("Could not read the photo."));
        reader.readAsDataURL(next);
      });
      const image=new Image();
      image.src=url;
      await image.decode();
      setPreview(url);
      file.current=next;
      stored.current=null;
    }catch(e){
      setError(e instanceof Error && !(e instanceof DOMException)?e.message:"This photo cannot be opened. Choose another image.");
      if(input.current)input.current.value="";
    }finally{setReading(false);}
  }

  async function savePhoto(){
    if(reading||error)throw Error("Check the selected product photo.");
    if(file.current&&!stored.current)stored.current=(await uploadFile(file.current)).id;
    return stored.current;
  }

  function field(saving:boolean){
    return <div className="space-y-2 rounded-xl border border-stone-200 p-4">
      <Field label="Product photo (optional)" hint="JPEG, PNG or WebP up to 10 MB. Shared by every size and colour of this style.">
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" disabled={reading||saving}
          onChange={e=>{const next=e.target.files?.[0];if(next)void choose(next);}}/>
      </Field>
      {reading&&<p role="status">Checking photo…</p>}
      <Notice error={error}/>
      {preview&&<img src={preview} alt="Product photo preview" className="w-full h-44 object-contain rounded-lg bg-stone-50"/>}
      {(preview||error)&&<button type="button" className="text-action" disabled={reading||saving} onClick={()=>{
        if(input.current)input.current.value="";
        if(error){setError("");return;}
        file.current=null;
        stored.current=null;
        setPreview("");
      }}>{error?"Dismiss invalid selection":"Remove photo"}</button>}
    </div>;
  }
  return {field,savePhoto,blocked:reading||!!error};
}
