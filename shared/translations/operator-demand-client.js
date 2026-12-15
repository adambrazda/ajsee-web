// Serialized only in the isolated operator preview. No public activation.
export async function runOperatorDemand({win=window,doc=document,fetchFn=fetch,sleep=ms=>new Promise(r=>setTimeout(r,ms))}={}){
 const root=doc.querySelector('[data-ate-demand-key]');
 if(!root||win.location.origin!=='https://deploy-preview-377--ajsee-demo.netlify.app')return;
 try{if(win.sessionStorage.getItem('ajsee-ate-demand-test')!=='1')return;}catch{return;}
 const note=root.querySelector('[data-ate-description-status]'),paragraph=root.querySelector('p[lang]');
 if(!note||!paragraph||note.dataset.ateDescriptionStatus!=='original'||root.dataset.ateDemandStarted)return;
 root.dataset.ateDemandStarted='1';
 const fallback=()=>{note.textContent=root.dataset.ateUnavailable;root.removeAttribute('aria-busy');};
 note.setAttribute('role','status');note.setAttribute('aria-live','polite');
 note.textContent=root.dataset.ateLoading;root.setAttribute('aria-busy','true');
 try{
  // Use the existing identity loader; no new token storage or public widget load.
  let started=false,user;
  for(let i=0;i<60;i++){
   user=win.netlifyIdentity?.currentUser();
   if(user)break;
   if(!started&&typeof win.AJSEE_LOAD_IDENTITY==='function'){started=true;win.AJSEE_LOAD_IDENTITY();}
   await sleep(100);
  }
  if(!user?.app_metadata?.roles?.includes('admin'))return fallback();
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),25000);
  try{
   const response=await fetchFn(win.location.pathname,{method:'POST',headers:{Authorization:'Bearer '+await user.jwt(),'X-AJSEE-Operator-Translate':root.dataset.ateCatalogDemand==='1'?'catalog-missing-locale':'one-missing-locale','X-AJSEE-Source-Key':root.dataset.ateDemandKey},cache:'no-store',signal:controller.signal});
   if(!response.ok)return fallback();
   const data=await response.json();
   if(!['cached','translated'].includes(data.status)||data.targetLanguage!==doc.documentElement.lang||typeof data.description!=='string'||!data.description.trim())return fallback();
   paragraph.textContent=data.description;paragraph.lang=data.targetLanguage;
   note.dataset.ateDescriptionStatus='automatic';note.textContent=root.dataset.ateAutomatic;
  }finally{clearTimeout(timeout);root.removeAttribute('aria-busy');}
 }catch{fallback();}
}
