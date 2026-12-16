// Preview only. Register an explicit click on any viewport or tab; initialization never starts a translation. Admin authorization is still required on both client and server.
export function runOperatorDemand({win=window,doc=document,fetchFn=fetch,sleep=ms=>new Promise(r=>setTimeout(r,ms))}={}){
 const root=doc.querySelector('[data-ate-translation-controls]');
 if(!root||win.location.origin!=='https://deploy-preview-377--ajsee-demo.netlify.app'||root.dataset.ateControlsReady)return;
 const note=root.querySelector('[data-ate-description-status]'),paragraph=root.querySelector('#ate-partner-text'),button=root.querySelector('[data-ate-translate-button]');
 if(!note||!paragraph||!button)return;
 const cached=note.dataset.ateDescriptionStatus==='automatic';
 let original,translation;
 const read=p=>({text:p.textContent,lang:p.lang});
 if(cached){
  const source=root.querySelector('template[data-ate-original]')?.content.querySelector('p[lang]');
  if(!source)return;
  original=read(source);translation=read(paragraph);
 }else{
  if(note.dataset.ateDescriptionStatus!=='original'||!root.dataset.ateDemandKey)return;
  original=read(paragraph);
 }
 root.dataset.ateControlsReady='1';
 button.hidden=false;
 const show=(value,status,label)=>{
  paragraph.textContent=value.text;paragraph.lang=value.lang;
  note.dataset.ateDescriptionStatus=status;
  note.textContent=status==='automatic'?root.dataset.ateAutomatic:root.dataset.ateOriginalLabel;
  button.textContent=label;
 };
 const fallback=(message=root.dataset.ateUnavailable)=>{note.textContent=message;root.removeAttribute('aria-busy');button.disabled=true;button.textContent=root.dataset.ateTranslateLabel;};
 button.addEventListener('click',async()=>{
  if(translation){
   if(note.dataset.ateDescriptionStatus==='automatic')show(original,'original',root.dataset.ateShowTranslation);
   else show(translation,'automatic',root.dataset.ateShowOriginal);
   return;
  }
  if(root.dataset.ateDemandStarted||button.disabled)return;
  // No transport, identity initialization or quota reservation before this click.
  root.dataset.ateDemandStarted='1';button.disabled=true;
  note.textContent=root.dataset.ateLoading;button.textContent=root.dataset.ateLoading;root.setAttribute('aria-busy','true');
  try{
   let started=false,user;
   for(let i=0;i<60;i++){
    user=win.netlifyIdentity?.currentUser();
    if(user)break;
    if(!started&&typeof win.AJSEE_LOAD_IDENTITY==='function'){started=true;win.AJSEE_LOAD_IDENTITY();}
    await sleep(100);
   }
   if(!user?.app_metadata?.roles?.includes('admin'))return fallback(root.dataset.ateSignIn||root.dataset.ateUnavailable);
   const controller=new AbortController();
   const timeout=setTimeout(()=>controller.abort(),25000);
   try{
    const response=await fetchFn(win.location.pathname,{method:'POST',headers:{Authorization:'Bearer '+await user.jwt(),'X-AJSEE-Operator-Translate':root.dataset.ateCatalogDemand==='1'?'catalog-missing-locale':'one-missing-locale','X-AJSEE-Source-Key':root.dataset.ateDemandKey},cache:'no-store',signal:controller.signal});
    if(!response.ok)return fallback();
    const data=await response.json();
    if(!['cached','translated'].includes(data.status)||data.targetLanguage!==doc.documentElement.lang||typeof data.description!=='string'||!data.description.trim())return fallback();
    translation={text:data.description,lang:data.targetLanguage};
    show(translation,'automatic',root.dataset.ateShowOriginal);button.disabled=false;
   }finally{clearTimeout(timeout);root.removeAttribute('aria-busy');}
  }catch{fallback();}
 });
}
