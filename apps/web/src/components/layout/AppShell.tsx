import { useState,useEffect,useRef,type ReactNode } from 'react';
import { NavLink,Link,useNavigate,useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bell,CalendarClock,ChartNoAxesCombined,Home,LogOut,Menu,Package,Receipt,Scissors,Settings,ShoppingBag,Users,Wallet,X,Search,ChevronRight,BookOpen,ArrowUpRight } from 'lucide-react';
import { useAuth } from '../../lib/auth';
import { apiFetch } from '../../lib/api';
import { Dialog } from '../WorkflowUI';
const items=[
 {to:'/',label:'Overview',icon:Home,roles:['owner','counter'],group:'Workspace'},
 {to:'/products',label:'Products & stock',icon:Package,roles:['owner','counter'],group:'Workspace'},
 {to:'/billing',label:'New bill',icon:Receipt,roles:['owner','counter'],group:'Workspace'},
 {to:'/rentals',label:'Rentals',icon:CalendarClock,roles:['owner','counter'],group:'Workspace'},
 {to:'/custom-orders',label:'Custom orders',icon:Scissors,roles:['owner','counter','tailor'],group:'Workspace'},
 {to:'/customers',label:'Customers',icon:Users,roles:['owner','counter'],group:'Workspace'},
 {to:'/finance',label:'Finance & ledgers',icon:BookOpen,roles:['owner'],group:'Business'},
 {to:'/purchases',label:'Purchases',icon:ShoppingBag,roles:['owner'],group:'Business'},
 {to:'/expenses',label:'Expenses',icon:Wallet,roles:['owner'],group:'Business'},
 {to:'/reports',label:'Reports',icon:ChartNoAxesCombined,roles:['owner','counter'],group:'Business'},
 {to:'/notifications',label:'Notifications',icon:Bell,roles:['owner','counter','tailor'],group:'Manage'},
 {to:'/settings',label:'Settings',icon:Settings,roles:['owner'],group:'Manage'}];
export function AppShell({children}:{children:ReactNode}){
 const {staff,logout}=useAuth();const navigate=useNavigate();const {pathname}=useLocation();const [open,setOpen]=useState(false);const [search,setSearch]=useState(false);const [online,setOnline]=useState(navigator.onLine);const [signingOut,setSigningOut]=useState(false);const [logoutError,setLogoutError]=useState('');const drawer=useRef<HTMLElement>(null);const menuButton=useRef<HTMLButtonElement>(null);
 const notifications=useQuery({queryKey:['notifications-badge'],queryFn:()=>apiFetch<{unreadCount:number}>('/api/notifications?filter=unread'),refetchInterval:30000});
 const settings=useQuery({queryKey:['business-settings'],queryFn:()=>apiFetch<any>('/api/settings'),staleTime:60000});
 const visible=items.filter(i=>i.roles.includes(staff!.role));const current=items.find(i=>i.to===pathname)?.label??(pathname.startsWith('/dresses/')?'Dress details':'Workspace');const count=notifications.data?.unreadCount??0;
 useEffect(()=>{setOpen(false);document.title=`${current} · Boutique OS`;window.scrollTo({top:0,behavior:'instant'});const timer=setTimeout(()=>{const heading=document.querySelector<HTMLElement>('main h1');if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});}},150);return()=>clearTimeout(timer);},[pathname,current]);
 useEffect(()=>{const wheel=(e:WheelEvent)=>{const t=e.target as HTMLInputElement;if(t.tagName==="INPUT"&&t.type==="number"&&document.activeElement===t)e.preventDefault();};document.addEventListener("wheel",wheel,{passive:false});return()=>document.removeEventListener("wheel",wheel);},[]);
 useEffect(()=>{const key=(e:KeyboardEvent)=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();setSearch(v=>!v);}};const on=()=>setOnline(true),off=()=>setOnline(false);window.addEventListener('keydown',key);window.addEventListener('online',on);window.addEventListener('offline',off);return()=>{window.removeEventListener('keydown',key);window.removeEventListener('online',on);window.removeEventListener('offline',off);};},[]);
 useEffect(()=>{if(!open)return;const desktop=window.matchMedia('(min-width: 1024px)');const resize=()=>{if(desktop.matches)setOpen(false);};desktop.addEventListener('change',resize);const previous=document.body.style.overflow;document.body.style.overflow='hidden';const first=drawer.current?.querySelector<HTMLElement>('a,button');first?.focus();const handler=(e:KeyboardEvent)=>{if(e.key==='Escape'){setOpen(false);menuButton.current?.focus();}if(e.key==='Tab'){const els=drawer.current?.querySelectorAll<HTMLElement>('a,button');if(!els?.length)return;const first=els[0]!,last=els[els.length-1]!;if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}}};window.addEventListener('keydown',handler);return()=>{desktop.removeEventListener('change',resize);document.body.style.overflow=previous;window.removeEventListener('keydown',handler);};},[open]);
 return <div className="app-frame"><a href="#main-content" className="skip-link">Skip to workspace</a>{open&&<button aria-label="Close navigation overlay" className="sidebar-scrim" onClick={()=>{setOpen(false);menuButton.current?.focus();}}/>}
 <aside ref={drawer} className={`app-sidebar no-print ${open?'is-open':''}`} aria-label="Main navigation" {...(open?{role:'dialog','aria-modal':true}: {})}>
 <Link className="atelier-brand" to="/" aria-label="Boutique OS overview"><span className="atelier-wordmark">atelier<span>.</span></span><span className="brand-caption">Boutique OS</span></Link><button className="mobile-close icon-button" aria-label="Close navigation" onClick={()=>{setOpen(false);menuButton.current?.focus();}}><X size={20}/></button>
 <nav>{['Workspace','Business','Manage'].map(group=>{const links=visible.filter(i=>i.group===group);return links.length?<div className="nav-group" key={group}><p>{group}</p>{links.map(i=><NavLink to={i.to} end={i.to==='/'} key={i.to} onClick={()=>setOpen(false)} className={({isActive})=>`nav-item ${isActive?'is-active':''}`}><i.icon size={18}/><span>{i.label}</span>{i.to==='/notifications'&&count>0&&<b className="nav-count">{count>99?'99+':count}</b>}</NavLink>)}</div>:null;})}</nav>
 <div className="sidebar-person"><div className="person-avatar">{staff?.fullName.slice(0,1)}</div><div><strong>{staff?.fullName}</strong><span>{staff?.role}</span></div><button className="icon-button" aria-label="Sign out" disabled={signingOut} onClick={async()=>{setSigningOut(true);try{await logout();navigate('/login');}catch(e){setLogoutError(e instanceof Error?e.message:'Sign out failed');}finally{setSigningOut(false);}}}><LogOut size={17}/></button></div></aside>
 <div className="app-workspace" {...(open?{inert:true}:{})}><header className="app-topbar no-print"><div className="flex items-center gap-3 min-w-0"><button ref={menuButton} className="mobile-menu icon-button" aria-label="Open navigation" aria-expanded={open} onClick={()=>setOpen(true)}><Menu size={21}/></button><div className="topbar-location"><span>Boutique OS</span><ChevronRight size={13}/><strong>{current}</strong></div></div><div className="topbar-tools"><button className="search-launcher" onClick={()=>setSearch(true)} aria-label="Search workspace"><Search size={17}/><span>Find anything</span><kbd>Ctrl K</kbd></button><Link className="icon-button notification-bell" to="/notifications" aria-label={`Notifications${count?`, ${count} unread`:''}`}><Bell size={20}/>{count>0&&<span>{count>99?'99+':count}</span>}</Link></div></header>
 {!online&&<div className="connectivity-banner" role="status">You’re offline. Reconnect before saving payments or bookings. Previously loaded information may be out of date.</div>}{logoutError&&<div role="alert" className="notice notice-error">{logoutError}</div>}
 <main id="main-content" className="app-main" tabIndex={-1}>{children}</main><footer className="app-footer no-print"><span>{settings.data?.settings?.business_name??'Your boutique workspace'}</span><span>Billing, rentals & tailoring</span></footer></div>
 {search&&<WorkspaceSearch items={visible} onClose={()=>setSearch(false)}/>}</div>;
}
function WorkspaceSearch({items:links,onClose}:{items:typeof items;onClose:()=>void}){
 const [term,setTerm]=useState('');
 const [query,setQuery]=useState('');
 const navigate=useNavigate();
 useEffect(()=>{
   const timer=setTimeout(()=>setQuery(term.trim()),200);
   return ()=>clearTimeout(timer);
 },[term]);
 const customers=useQuery({
   queryKey:['customers',query],
   queryFn:()=>apiFetch<any>(`/api/customers?q=${encodeURIComponent(query)}`),
   enabled:query.length>=2 && links.some(i=>i.to==='/customers')
 });
 const dresses=useQuery({
   queryKey:['pieces'],queryFn:()=>apiFetch<any>('/api/inventory/pieces'),
   enabled:query.length>=2 && links.some(i=>i.to==='/products')
 });
 const pending=term.trim()!==query||customers.isFetching||dresses.isFetching;
 const match=(text:string)=>text.toLowerCase().includes(term.toLowerCase().trim());const results=[...links.filter(i=>match(i.label)).map(i=>({name:i.label,detail:'Open workspace',to:i.to})),...(term.length>1?(dresses.data?.pieces??[]).filter((d:any)=>match(`${d.piece_code} ${d.product_name}`)).slice(0,8).map((d:any)=>({name:d.piece_code,detail:d.product_name,to:`/dresses/${d.id}`})):[]),...(query.length>=2&&query===term.trim()?(customers.data?.customers??[]).slice(0,5).map((c:any)=>({name:c.full_name,detail:c.phone_raw||'Customer record',to:`/customers?customer=${c.id}`})):[])].slice(0,18);
 return <Dialog title="Find your next task" onClose={onClose}><label className="command-input"><Search size={20}/><input autoFocus aria-label="Search pages, dress codes or customers" placeholder="Pages, dress codes or customers…" value={term} onChange={e=>setTerm(e.target.value)}/></label><div className="command-results">{results.map(r=><button key={r.to} onClick={()=>{onClose();navigate(r.to);}}><div><strong>{r.name}</strong><span>{r.detail}</span></div><ArrowUpRight size={16}/></button>)}{pending&&<p role='status'>Searching…</p>}{query.length>=2&&(customers.error||dresses.error)&&<p role='alert'>Some records could not be loaded.</p>}{!pending&&!results.length&&!customers.error&&!dresses.error&&<p className="empty-copy">No matches. Try a dress code, customer name or page name.</p>}</div><p className="text-xs text-stone-500 mt-4">Press Esc to close. Use Tab to move through results.</p></Dialog>;
}
