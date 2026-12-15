// Server/build-only. No network, translation, browser bundle or publication.
import { JSDOM } from 'jsdom';
import { localLanguageCandidate } from '../shared/translations/local-language-candidate.js';
import { providerLanguage } from '../shared/translations/source-language.js';
import { TRANSLATION_LANGUAGES } from '../shared/translations/demand.js';
const PROVIDERS=['smsticket','colosseumticket','ticketmaster'];
const PREFERENCE=['cs','sk','en','de','pl','hu'];
export const MAX_SOURCE_LENGTH=100000;
export function cleanFullDescription(raw,doc){
  if(typeof raw!=='string'||raw.length>MAX_SOURCE_LENGTH)return '';
  const t=doc.createElement('template');t.innerHTML=raw;
  t.content.querySelectorAll('script,style,template,noscript,iframe,object,embed,svg,math,[hidden]').forEach(n=>n.remove());
  for(const n of t.content.querySelectorAll('br,p,div,li,section,h1,h2,h3,h4,table,tr'))n.after(doc.createTextNode(' '));
  return t.content.textContent.replace(/[<>\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim();
}
export function normalizeProviderDescriptions(row,doc,{fullSmsRaw}={}){
  if(!PROVIDERS.includes(row?.partner))return null;
  const variants={},sourceEvidence={},unknown=[],oversized=[];
  function add(raw,lang,evidence){
    if(typeof raw!=='string'||!raw.trim())return;
    if(raw.length>MAX_SOURCE_LENGTH){oversized.push(lang);return;}
    const value=cleanFullDescription(raw,doc);
    if(!value)return;
    if(lang==='und'){unknown.push(value);return;}
    if(!Object.hasOwn(variants,lang)){variants[lang]=value;sourceEvidence[lang]=evidence;}
    else if(variants[lang]!==value) {delete variants[lang];delete sourceEvidence[lang];unknown.push(value);}
  }
  let completeness='available-provider-text',ticketmasterFields;
  if(row.partner==='ticketmaster'){
    const key=row.descriptionSourceKey;
    // Legacy city collector stores text under cs but also records provider locale.
    // Other legacy runtime maps must not infer the source from the UI key.
    const raw=typeof row.description==='string'?row.description:
      typeof key==='string'&&Object.hasOwn(row.description||{},key)?row.description[key]:
      typeof row.catalogSourceLanguage==='string'?row.description?.cs:
      Object.values(row.description||{}).find(v=>typeof v==='string'&&v.trim());
    const lang=providerLanguage(row.descriptionSourceLanguage??row.catalogSourceLanguage);
    add(raw,lang==='tm'?'und':lang,'provider-event-locale');
    // Keep only actual provider field boundaries, never split on punctuation.
    const fields=row.catalogTranslationFields;
    if(Array.isArray(fields)&&fields.length>=1&&fields.length<=2&&fields.every(f=>typeof f==='string'&&f.length<=MAX_SOURCE_LENGTH)){
      const cleaned=fields.map(f=>cleanFullDescription(f,doc));
      if(cleaned.every(Boolean)&&cleaned.join(' — ')===variants[lang])ticketmasterFields=cleaned;
    }
  }else if(typeof row.description==='string')add(row.description,'und','unknown');
  else{
    for(const [key,value] of Object.entries(row.description||{})){
      const language=providerLanguage(key);
      if(row.partner==='smsticket'&&language==='cs'&&typeof fullSmsRaw==='string')continue;
      add(value,language,'provider-feed-label');
    }
    if(row.partner==='smsticket'&&typeof fullSmsRaw==='string')add(fullSmsRaw,'cs','provider-feed-label');
  }
  if(row.partner==='smsticket')completeness=typeof fullSmsRaw==='string'?'fresh-full-import':'legacy-excerpt-or-unverified';
  const nativeLanguages=TRANSLATION_LANGUAGES.filter(l=>Object.hasOwn(variants,l));
  const sourceLanguage=PREFERENCE.find(l=>Object.hasOwn(variants,l))||Object.keys(variants).sort()[0]||'und';
  return {variants,sourceEvidence,sourceLanguage,sourceText:variants[sourceLanguage]||unknown[0]||'',
    nativeLanguages,completeness,unknown:unknown.length>0,oversized:oversized.length>0,...(ticketmasterFields?{ticketmasterFields}:{})};
}
export function auditNormalizedDescriptions(feeds,fullSms=new Map()){
  const dom=new JSDOM('');const providers={};
  try{
    for(const provider of PROVIDERS){
      const p={rows:0,nativeVariants:0,multilingual:0,fullSms:0,legacySms:0,over2000:0,unknownLanguage:0,otherSourceLanguage:0,oversized:0,missing:0,sourceLanguages:{},localCandidates:{}};
      for(const row of feeds[provider]?.events||[]){
        if(row?.partner!==provider)continue;
        p.rows++;
        const n=normalizeProviderDescriptions(row,dom.window.document,{fullSmsRaw:provider==='smsticket'?fullSms.get(row.id):undefined});
        p.nativeVariants+=n.nativeLanguages.length;
        if(n.nativeLanguages.length>1)p.multilingual++;
        if(n.completeness==='fresh-full-import')p.fullSms++;
        if(n.completeness==='legacy-excerpt-or-unverified')p.legacySms++;
        if(n.sourceText.length>2000)p.over2000++;
        if(n.oversized)p.oversized++;
        if(!n.sourceText)p.missing++;
        else{
          p.sourceLanguages[n.sourceLanguage]=(p.sourceLanguages[n.sourceLanguage]||0)+1;
          if(n.sourceLanguage==='und'){
            p.unknownLanguage++;
            const {language}=localLanguageCandidate(n.sourceText);
            p.localCandidates[language]=(p.localCandidates[language]||0)+1;
          }
          else if(!TRANSLATION_LANGUAGES.includes(n.sourceLanguage))p.otherSourceLanguage++;
        }
      }
      providers[provider]=p;
    }
  }finally{dom.window.close();}
  return {mode:'preview-only',providers,paidRequests:0,additionalProviderRequests:0,publicationChanged:false};
}
