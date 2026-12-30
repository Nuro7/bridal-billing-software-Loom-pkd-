import { Component, type ReactNode } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
export function PageLoading(){return <div className="page-loading" role="status" aria-label="Loading page"><div className="loading-line"/><div className="skeleton w-52 h-9"/><div className="skeleton w-80 max-w-full h-4 mt-3"/><div className="grid sm:grid-cols-3 gap-5 mt-9">{[1,2,3].map(i=><div key={i} className="skeleton h-32"/>)}</div><div className="skeleton h-72 mt-6"/><span className="sr-only">Loading your workspace…</span></div>}
export class PageBoundary extends Component<{children:ReactNode},{error:Error|null}>{
 override state:{error:Error|null}={error:null};static getDerivedStateFromError(error:Error){return {error};}
 override componentDidCatch(error: Error) {
   // React.lazy remembers failed imports until the document is reloaded.
   if (!navigator.onLine || !/dynamically imported module|importing a module script|loading chunk|unable to preload css/i.test(error.message)) return;
   try {
     const key = "boutique:last-page-recovery";
     const previous = Number(sessionStorage.getItem(key));
     if (Date.now() - previous < 60000) return;
     sessionStorage.setItem(key, String(Date.now()));
   } catch {
     // Without a persistent retry guard, leave recovery to the button.
     return;
   }
   window.location.reload();
 }
 override render(){return this.state.error?<section className="panel error-recovery" role="alert"><AlertCircle size={28}/><h1>This page couldn’t open</h1><p>Check your connection, then try again to reload this page.</p><button className="btn" onClick={()=>window.location.reload()}><RefreshCw size={16}/> Try again</button><button className="btn-secondary" onClick={()=>window.location.assign('/')}>Back to overview</button></section>:this.props.children;}
}
export function QueryError({error,retry}:{error:unknown;retry?:()=>void}){return <div className="notice notice-error flex flex-wrap items-center justify-between gap-3" role="alert"><span>{error instanceof Error?error.message:'Could not load this information.'}</span>{retry&&<button className="btn-secondary" onClick={retry}>Try again</button>}</div>;}
