// This function is serialized into the runtime HTML. No work on load.
export function runPublicCatalogDemand({doc=document,fetchFn=fetch}={}){
 const root=doc.querySelector('[data-ate-public-demand]'),section=root?.closest('[aria-labelledby="partner-description"]');
 const paragraph=section?.querySelector('#ate-partner-text, p[lang]'),select=root?.querySelector('select'),button=root?.querySelector('[data-ate-submit]'),reset=root?.querySelector('[data-ate-reset]'),note=root?.querySelector('[role=status]');
 if(!root||!paragraph||!select||!button||!reset||!note||root.dataset.ready)return;
 root.dataset.ready='1';root.hidden=false;
 const original={text:paragraph.textContent,lang:paragraph.lang},attempted=new Set(),results=new Map();
 const initialStatus=section.querySelector('[data-ate-description-status]');
 const restore=({showInitial=true}={})=>{describe(original.text,original.lang);if(initialStatus)initialStatus.hidden=!showInitial;reset.hidden=true;};
 const showUnavailable=()=>{restore({showInitial:false});note.textContent=root.dataset.unavailable;};
 const describe=(text,lang)=>{paragraph.textContent=text;paragraph.lang=lang;};
 const show=data=>{describe(data.description,data.targetLanguage);note.textContent=data.status==='native'?root.dataset.native:root.dataset.automatic;if(initialStatus)initialStatus.hidden=true;reset.hidden=false;};
 reset.addEventListener('click',()=>{restore();note.textContent='';});
 button.addEventListener('click',async()=>{
  const lang=select.value;
  if(button.disabled)return;
  if(results.has(lang)){show(results.get(lang));return;}
  if(attempted.has(lang)){showUnavailable();return;}
  attempted.add(lang);button.disabled=true;select.disabled=true;root.setAttribute('aria-busy','true');if(initialStatus)initialStatus.hidden=true;note.textContent=root.dataset.loading;
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);
  try{
   const res=await fetchFn('/api/ate/translate',{method:'POST',cache:'no-store',signal:controller.signal,headers:{'X-AJSEE-Translate':'one-description','X-AJSEE-Event-Slug':root.dataset.slug,'X-AJSEE-Target-Language':lang,'X-AJSEE-Deploy-Id':root.dataset.deploy}});
   if(!res.ok)throw Error('unavailable');
   const data=await res.json();
   if(!['cached','translated','native'].includes(data.status)||data.targetLanguage!==lang||typeof data.description!=='string'||!data.description.trim())throw Error('invalid response');
   results.set(lang,data);show(data);
  }catch{showUnavailable();}
  finally{clearTimeout(timer);button.disabled=false;select.disabled=false;root.removeAttribute('aria-busy');}
 });
}
const labels={
 cs:['Jazyk popisu','Přeložit','Vrátit původně zobrazený popis','Překlad se načítá…','Překlad není dostupný. Zobrazuje se původní popis.','Automatický překlad','Popis od prodejce'],
 en:['Description language','Translate','Restore initial description','Loading translation…','Translation unavailable. The original description is shown.','Automatic translation','Description from seller'],
 de:['Sprache der Beschreibung','Übersetzen','Anfangsbeschreibung wiederherstellen','Übersetzung wird geladen…','Übersetzung nicht verfügbar. Die Originalbeschreibung wird angezeigt.','Automatische Übersetzung','Beschreibung des Anbieters'],
 sk:['Jazyk opisu','Preložiť','Obnoviť pôvodne zobrazený opis','Preklad sa načítava…','Preklad nie je dostupný. Zobrazuje sa pôvodný opis.','Automatický preklad','Opis od predajcu'],
 pl:['Język opisu','Przetłumacz','Przywróć początkowy opis','Wczytywanie tłumaczenia…','Tłumaczenie niedostępne. Wyświetlany jest oryginalny opis.','Tłumaczenie automatyczne','Opis od sprzedawcy'],
 hu:['A leírás nyelve','Fordítás','Kezdeti leírás visszaállítása','A fordítás betöltése…','A fordítás nem érhető el. Az eredeti leírás jelenik meg.','Automatikus fordítás','A jegyértékesítő leírása']
};
const names={cs:'Čeština',en:'English',de:'Deutsch',sk:'Slovenčina',pl:'Polski',hu:'Magyar'};
const escape=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
export function appendPublicDemandControls(html,{slug,lang,deployId,languages}){
 if(!labels[lang]||!/^akce-[a-f0-9]{24}$/.test(slug)||!/^[a-zA-Z0-9_-]{12,80}$/.test(deployId)||!Array.isArray(languages)||languages.some(l=>!names[l])||!languages.length)return html;
 const [label,action,reset,loading,unavailable,automatic,native]=labels[lang];
 const fixed=languages.length===1&&languages[0]===lang;
 const originalLabels={cs:'Původní popis',en:'Original description',de:'Originalbeschreibung',sk:'Pôvodný opis',pl:'Oryginalny opis',hu:'Eredeti leírás'};
 const toolbar='<div class="detail-translation-toolbar" data-ate-public-demand hidden data-slug="'+slug+'" data-deploy="'+deployId+'" data-loading="'+escape(loading)+'" data-unavailable="'+escape(unavailable)+'" data-automatic="'+escape(automatic)+'" data-native="'+escape(native)+'"><label for="ate-target-language"'+(fixed?' hidden':'')+'>'+escape(label)+'</label> <select id="ate-target-language"'+(fixed?' hidden':'')+'>'+languages.map(l=>'<option value="'+l+'" lang="'+l+'">'+names[l]+'</option>').join('')+'</select> <button type="button" class="detail-translate-button" data-ate-submit>'+escape(action)+'</button> <button type="button" class="detail-translate-button" data-ate-reset hidden>'+escape(reset)+'</button><p class="detail-price-note" role="status" aria-live="polite"></p></div>';
 let found=false;
 const out=html.replace(/(<h2 id="partner-description">[\s\S]*?<\/h2>)(?:(<p[^>]*data-ate-description-status="original"[^>]*>)[^<]*(<\/p>))?/,(_m,heading,status,close)=>{found=true;return heading+toolbar+(status?status+escape(originalLabels[lang])+close:'');});
 return found?out.replace('</body>','<script>('+runPublicCatalogDemand.toString()+')();</script></body>'):html;
}
