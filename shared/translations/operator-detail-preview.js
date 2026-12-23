import { protectedWritesAllowed } from '../storage/protected-write-mode.js';
import {randomUUID} from 'node:crypto';
import {conditionalWrite} from '../storage/conditional-write-candidate.js';
// Isolated PR 377 pilot. No production cache, no public translation trigger.
import { translationKey,validateTranslationPolicy } from '../event-details/city-translation-plan.js';
import { renderEventPage } from '../event-details/page.js';
import { detailPath } from '../event-details/state.js';
import { escapeHtml as e } from '../../scripts/event-detail-pilot.mjs';
import { TRANSLATION_LANGUAGES } from './demand.js';
import { MAX_TRANSLATION_OUTPUT } from './translation-limits.js';
import { runOperatorDemand } from './operator-demand-client.js';
import { LEGACY_TRANSLATION_STORE } from './catalog-translation-migration.js';
export const PREVIEW_STORE=LEGACY_TRANSLATION_STORE;
export const PREVIEW_ROOT='/previews/ate-detail/';
export const PREVIEW_PROVIDERS=['smsticket','colosseumticket','ticketmaster'];
const names={cs:'Čeština',en:'English',de:'Deutsch',sk:'Slovenčina',pl:'Polski',hu:'Magyar'};
const copy={
 cs:['Jazyk detailu','O události','Informace od prodejce','Původní popis','Automatický překlad','Překlad zatím není k dispozici. Zobrazuje se původní popis.','Zpět na akce'],
 en:['Page language','About the event','Information from the seller','Original description','Automatic translation','Translation is not available yet. The original description is shown.','Back to events'],
 de:['Seitensprache','Über die Veranstaltung','Informationen vom Verkäufer','Originalbeschreibung','Automatische Übersetzung','Die Übersetzung ist noch nicht verfügbar. Die Originalbeschreibung wird angezeigt.','Zurück zu Veranstaltungen'],
 sk:['Jazyk detailu','O podujatí','Informácie od predajcu','Pôvodný opis','Automatický preklad','Preklad zatiaľ nie je dostupný. Zobrazuje sa pôvodný opis.','Späť na podujatia'],
 pl:['Język strony','O wydarzeniu','Informacje od sprzedawcy','Opis oryginalny','Tłumaczenie automatyczne','Tłumaczenie nie jest jeszcze dostępne. Wyświetlany jest oryginalny opis.','Wróć do wydarzeń'],
 hu:['Az oldal nyelve','Az eseményről','Információ a jegyértékesítőtől','Eredeti leírás','Automatikus fordítás','A fordítás még nem érhető el. Az eredeti leírás jelenik meg.','Vissza az eseményekhez']
};
export function selectOperatorSamples({snapshot,fullSourcesById,policy,now}){
 validateTranslationPolicy(policy,now);
 const result=new Map();
 for(const provider of PREVIEW_PROVIDERS){
  const rights=policy.providers[provider];
  if(!rights.translationsAllowed||!rights.externalProcessingAllowed)continue;
  const candidates=snapshot.records.filter(r=>{
   const s=fullSourcesById.get(r.id);
   return r.event?.partner===provider&&s&&['cs','sk','en'].includes(s.sourceLanguage)&&s.sourceText.length>=80&&s.sourceText.length<=5000&&
     !s.partner[s.sourceLanguage==='en'?'cs':'en'];
  }).sort((a,b)=>{
   const rank=r=>{const s=fullSourcesById.get(r.id);return (Object.keys(s.partner).length>1?2:0)+(s.sourceText.length>2000?1:0);};
   return rank(b)-rank(a)||a.id.localeCompare(b.id);
  });
  const record=candidates[0];if(!record)continue;
  const source=fullSourcesById.get(record.id),targetLanguage=source.sourceLanguage==='en'?'cs':'en';
  const key=translationKey(provider,source.sourceLanguage,source.sourceText,targetLanguage,policy.recipeVersion);
  result.set(provider,{record,source,targetLanguage,key,recipeVersion:policy.recipeVersion});
 }
 return result;
}
// Additional pilot slots are independent of the two already stored English translations.
export function operatorDemandSample(sample,lang){
 if(lang!=='de'||!['smsticket','colosseumticket'].includes(sample.record.event.partner)||sample.source.sourceLanguage!=='cs'||sample.source.partner[lang]||!sample.recipeVersion)return null;
 return {...sample,targetLanguage:lang,key:translationKey(sample.record.event.partner,sample.source.sourceLanguage,sample.source.sourceText,lang,sample.recipeVersion),demandPilot:true};
}
const operatorSlot=sample=>sample.cacheSlot||('sample-'+sample.record.event.partner+(sample.demandPilot?'-'+sample.targetLanguage:''));
export async function readOperatorTranslation(store,sample){
 const row=(await store.getWithMetadata(operatorSlot(sample),{type:'json'}))?.data;
 if(row?.status!=='complete'||row.key!==sample.key||row.targetLanguage!==sample.targetLanguage||
    typeof row.description!=='string'||row.description.length<30||row.description.length>MAX_TRANSLATION_OUTPUT||
    row.description!==row.description.trim()||/[<>\u0000-\u001f\u007f]/.test(row.description))return null;
 return row.description;
}
export async function translateOperatorSample({store,sample,translate,clock}){
 const slot=operatorSlot(sample);
 const cached=await readOperatorTranslation(store,sample);
 if(cached!==null)return {status:'cached',translationCalls:0};
 if(!protectedWritesAllowed())return {status:'blocked',translationCalls:0};
 // One lifetime live attempt per provider and pilot target. No automatic retry.
 const operationId=randomUUID();
 const claim=await conditionalWrite({store,key:slot,data:{status:'reserved',key:sample.key,targetLanguage:sample.targetLanguage,at:clock().toISOString()},operationId,create:true});
 if(!['COMMITTED','RECOVERED'].includes(claim.status))return {status:'already-claimed',translationCalls:0};
 const prior=await store.getWithMetadata(slot,{type:'json'});
 if(prior?.etag!==claim.etag||prior.metadata?.ajseeOperationId!==operationId||prior.data?.key!==sample.key||prior.data?.targetLanguage!==sample.targetLanguage||prior.data?.status!=='reserved')throw Error('Missing operator claim');
 if(!protectedWritesAllowed())return {status:'blocked',translationCalls:0};
 const description=await translate({sourceLanguage:sample.source.sourceLanguage,sourceText:sample.source.sourceText,targetLanguage:sample.targetLanguage});
 if(typeof description!=='string'||description.length<30||description.length>MAX_TRANSLATION_OUTPUT||description.trim()!==description||/[<>\u0000-\u001f\u007f]/.test(description))throw Error('Invalid pilot output');
 const settled=await conditionalWrite({store,key:slot,data:{status:'complete',key:sample.key,targetLanguage:sample.targetLanguage,description},operationId:randomUUID(),previousEtag:prior.etag});
 if(!['COMMITTED','RECOVERED'].includes(settled.status))throw Error('Operator settlement uncertain');
 return {status:'translated',translationCalls:1};
}
// Same desktop/mobile markup and native navigation contract as the localized city guides.
const flags={cs:'cz',en:'gb',de:'de',sk:'sk',pl:'pl',hu:'hu'};
export function installPreviewHeaderLanguages(html,provider,lang,slug=null,{staticPreview=false,allowedLanguages=TRANSLATION_LANGUAGES}={}){
 if(staticPreview&&(lang!=='cs'||!/^akce-[a-f0-9]{24}$/.test(slug||'')))throw Error('Invalid static catalogue preview identity');
 if(!Array.isArray(allowedLanguages)||!allowedLanguages.includes(lang)||new Set(allowedLanguages).size!==allowedLanguages.length||allowedLanguages.some(l=>!TRANSLATION_LANGUAGES.includes(l)))throw Error('Invalid detail language navigation');
 const flag=l=>'<img src="/images/flags/'+flags[l]+'.svg" alt="" width="22" height="16"'+(l===lang?' class="lang-current-flag"':'')+'>';
 const switcher=context=>'<div class="language-switcher '+context+'-switcher" data-ate-language-switcher="'+context+'"'+(staticPreview?' data-ate-catalog-preview-nav="1"':'')+'><details class="lang-dropdown"><summary class="lang-current" aria-label="'+e(copy[lang][0]+': '+names[lang])+'">'+flag(lang)+'<span class="lang-current-label" lang="'+lang+'">'+e(names[lang])+'</span><span class="lang-caret" aria-hidden="true">▾</span></summary><div class="lang-menu">'+allowedLanguages.map(l=>'<a class="lang-btn'+(l===lang?' is-active':'')+'" data-lang="'+l+'" lang="'+l+'" hreflang="'+l+'" href="'+(slug?detailPath(slug,l):PREVIEW_ROOT+provider+'/'+l+'/')+'"'+(l===lang?' aria-current="page"':'')+'>'+flag(l)+' '+e(names[l])+'</a>').join('')+'</div></details></div>';
 let installed=false;
 const out=html.replace(/<header\b[^>]*class="site-header"[^>]*>[\s\S]*?<\/header>/,header=>{
  if(header.includes('language-switcher')||!header.includes('</nav>'))throw Error('Invalid preview header anchor');
  installed=true;
  return header.replace('</nav>',()=>switcher('mobile')+'</nav>'+switcher('desktop'));
 });
 if(!installed)throw Error('Missing preview header');
 return out;
}
const loading={"cs":"Popis se překládá …","en":"Translating the description …","de":"Beschreibung wird übersetzt …","sk":"Opis sa prekladá …","pl":"Trwa tłumaczenie opisu …","hu":"A leírás fordítása folyamatban …"};
const unavailable={"cs":"Překlad nyní není dostupný. Zobrazuje se původní popis.","en":"Translation is currently unavailable. The original description is shown.","de":"Übersetzung derzeit nicht verfügbar. Die Originalbeschreibung wird angezeigt.","sk":"Preklad teraz nie je dostupný. Zobrazuje sa pôvodný opis.","pl":"Tłumaczenie jest obecnie niedostępne. Wyświetlany jest oryginalny opis.","hu":"A fordítás jelenleg nem érhető el. Az eredeti leírás jelenik meg."};
const signIn={"cs":"Pro testování překladu se přihlaste do administrace náhledu.","en":"Sign in to the preview administration to test translation.","de":"Melden Sie sich zum Testen der Übersetzung in der Vorschau-Administration an.","sk":"Na testovanie prekladu sa prihláste do administrácie náhľadu.","pl":"Aby przetestować tłumaczenie, zaloguj się do panelu administracyjnego wersji testowej.","hu":"A fordítás teszteléséhez jelentkezzen be az előnézet adminisztrációs felületére."};
const actions={"cs":["Přeložit do češtiny","Zobrazit originál","Zobrazit překlad"],"en":["Translate to English","Show original","Show translation"],"de":["Ins Deutsche übersetzen","Original anzeigen","Übersetzung anzeigen"],"sk":["Preložiť do slovenčiny","Zobraziť originál","Zobraziť preklad"],"pl":["Przetłumacz na polski","Pokaż oryginał","Pokaż tłumaczenie"],"hu":["Fordítás magyarra","Eredeti megjelenítése","Fordítás megjelenítése"]};
export function renderOperatorDetail(shell,sample,lang,translated,now,{catalogRoute=false,displayTitle=null,seoLanguages=null,publicPage=false,uiOnly=false,allUiLanguages=false}={}){
 const {record,source,targetLanguage}=sample,labels=copy[lang],provider=record.event.partner;
 const native=source.partner[lang],automatic=!native&&lang===targetLanguage&&translated;
 const description=native||automatic||source.sourceText,descriptionLanguage=native||automatic?lang:source.sourceLanguage;
 const status=native?'native':automatic?'automatic':'original';
 const event={...record.event,partnerContent:description?{...record.event.partnerContent,language:descriptionLanguage,description}:undefined,descriptions:record.event.descriptions};
 const demand=sample.demandPilot&&status==='original';
 const controls=!publicPage&&!uiOnly&&!!(demand||automatic),action=actions[lang];
 const note='<p class="detail-price-note" role="status" aria-live="polite" data-ate-description-status="'+status+'">'+e(status==='automatic'?labels[4]:status==='native'||demand?labels[3]:labels[5])+'</p>';
 const toolbar=controls?'<div class="detail-translation-toolbar">'+note+'<button type="button" class="detail-translate-button" data-ate-translate-button aria-controls="ate-partner-text" hidden>'+e(automatic?action[1]:action[0])+'</button></div>':note;
 const original=automatic&&(publicPage||uiOnly)?'<details class="detail-original-description"><summary>'+e(action[1])+'</summary><p lang="'+e(source.sourceLanguage)+'">'+e(source.sourceText)+'</p></details>':automatic?'<template data-ate-original><p lang="'+e(source.sourceLanguage)+'">'+e(source.sourceText)+'</p></template>':'';
 // Existing event renderer preserves facts, artwork and purchase links.
 // Only the explicit admin SEO rehearsal may retain proposed metadata.
 // Both modes remain noindex; never expose a rehearsal as a public page.
 const rehearsal=catalogRoute&&Array.isArray(seoLanguages)&&seoLanguages.includes(lang)&&descriptionLanguage===lang&&(native||automatic);
 if(seoLanguages!==null&&!rehearsal||publicPage&&!rehearsal)throw Error('Ineligible SEO rehearsal');
 let html=installPreviewHeaderLanguages(renderEventPage(shell,event,null,{lang,now,catalog:true,citySlug:record.baseline.citySlug,displayTitle:catalogRoute?displayTitle:null,catalogSeoLanguages:rehearsal?seoLanguages:null}),provider,lang,catalogRoute?record.slug:null,publicPage&&!allUiLanguages?{allowedLanguages:seoLanguages}:{});
 if(!rehearsal)html=html.replace(/<link rel="canonical"[^>]*>/g,'').replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g,'');
 return html
  .replace('</head>',publicPage?'</head>':'<meta name="robots" content="noindex, nofollow"></head>')
  .replace('<section class="detail-editorial" aria-labelledby="partner-description">',()=>'<section class="detail-editorial" aria-labelledby="partner-description"'+(controls?' data-ate-translation-controls="1" data-ate-loading="'+e(loading[lang])+'" data-ate-unavailable="'+e(unavailable[lang])+'" data-ate-sign-in="'+e(signIn[lang])+'" data-ate-automatic="'+e(labels[4])+'" data-ate-original-label="'+e(labels[3])+'" data-ate-translate-label="'+e(action[0])+'" data-ate-show-original="'+e(action[1])+'" data-ate-show-translation="'+e(action[2])+'"':'')+(!publicPage&&demand?' data-ate-demand-key="'+e(sample.key)+'"'+(catalogRoute?' data-ate-catalog-demand="1"':''):'')+'>')
  .replace('</body>',()=> (controls?'<script>('+runOperatorDemand.toString()+')();</script>':'')+'</body>')
  .replace('<h2 id="partner-description">O události</h2>',()=>'<h2 id="partner-description">'+e(labels[1])+'</h2>'+toolbar)
  .replace(/(<section class="detail-editorial" aria-labelledby="partner-description"[^>]*>[\s\S]*?)<p lang="([^"]+)">([\s\S]*?)<\/p><\/section>/,(_m,start,language,body)=>start+'<p id="ate-partner-text" lang="'+language+'">'+body+'</p>'+original+'</section>')
  .replace('Informace od prodejce ',()=>e(labels[2])+' ')
  .replace(/(<a class="city-back" data-city-back href=")[^"]+("[^>]*>)[\s\S]*?<\/a>/,(_m,a,b)=>a+(lang==='cs'?'':'/'+lang)+'/akce/'+record.baseline.citySlug+'/'+b+'<span aria-hidden="true">←</span> '+e(labels[6])+'</a>');
}
