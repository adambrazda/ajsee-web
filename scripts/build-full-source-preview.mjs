// Build-only bridge from the actual feed rows to approved current catalogue.
import { JSDOM } from 'jsdom';
import { normalizeProviderDescriptions } from './normalize-translation-sources.mjs';
import { nativeCatalogSeoDescription } from '../shared/translations/catalog-seo.js';
import { ticketmasterSourceEligibility,ticketmasterFieldPlan } from '../shared/translations/local-language-candidate.js';
import { extractPartnerContent } from './prepare-city-partner-content.mjs';
import { equalPartnerContent,CONTENT_PROVIDERS } from '../shared/event-details/city-partner-content.js';
import { createFullSourceBundle,readFullSourceBundle,approvedContentFingerprint } from '../shared/translations/full-source-bundle.js';
import { mkdir,writeFile } from 'node:fs/promises';
export async function buildFullSourcePreview({manifest,snapshot,feeds,fullSms,now,deployId,dir='generated/ate-full-source',inMemory=false}){
 const rows=new Map(),dupes=new Set(),sources=new Map(),approvals=new Map(manifest.entries.map(a=>[a.id,a]));
 for(const p of CONTENT_PROVIDERS)for(const row of feeds[p]?.events||[]){
  if(row.partner!==p||typeof row.id!=='string')continue;
  if(rows.has(row.id))dupes.add(row.id);rows.set(row.id,row);
 }
 const dom=new JSDOM('');
 try{
  for(const record of snapshot.records){
   const row=rows.get(record.id),approval=approvals.get(record.id);
   if(!row||dupes.has(record.id)||record.state!=='current'||!approval?.partnerContent)continue;
   const content=extractPartnerContent(row,dom.window.document);
   if(!equalPartnerContent(content,approval.partnerContent))continue;
   const n=normalizeProviderDescriptions(row,dom.window.document,{fullSmsRaw:row.partner==='smsticket'?fullSms.get(row.id):undefined});
   sources.set(record.id,{...n,provider:row.partner,approvedContentHash:approvedContentFingerprint(content)});
  }
 }finally{dom.window.close();}
 const bundle=createFullSourceBundle({manifest,snapshot,deployId,now,sources});
 const verified=readFullSourceBundle({bundle,manifest,snapshot,deployId,now});
 // Offline callers need the verified bundle, not preview statistics or a disk roundtrip.
 if(inMemory===true)return bundle;
 await mkdir(dir,{recursive:true,mode:0o700});
 await writeFile(dir+'/sources.json',JSON.stringify(bundle),{mode:0o600,flag:'wx'});
 const tm={current:0,linked:0,eligible:0,strictEligible:0,fieldEligible:0,mixedEligible:0,reasons:{},eligibleLanguages:{}};
 for(const record of snapshot.records){
  if(record.state!=='current'||record.event?.partner!=='ticketmaster')continue;
  tm.current++;
  const source=verified.get(record.id);
  if(source)tm.linked++;
  const strict=source?ticketmasterSourceEligibility(source):{eligible:false,reason:'unlinked-full-source'};
  const fields=source?ticketmasterFieldPlan(source):null;
  const reason=fields?(fields.mixed?'field-mixed-candidate':'field-agreement-candidate'):strict.reason;
  tm.reasons[reason]=(tm.reasons[reason]||0)+1;
  if(strict.eligible||fields){tm.eligible++;if(strict.eligible)tm.strictEligible++;else tm.fieldEligible++;if(fields?.mixed)tm.mixedEligible++;tm.eligibleLanguages[source.sourceLanguage]=(tm.eligibleLanguages[source.sourceLanguage]||0)+1;}
 }
 const seoNative=Object.fromEntries(['cs','en','de','sk','pl','hu'].map(l=>[l,0]));
 for(const record of snapshot.records){
  const source=verified.get(record.id);
  if(!source)continue;
  for(const lang of Object.keys(seoNative))if(nativeCatalogSeoDescription(source,record.event.partner,lang))seoNative[lang]++;
 }
 return {seoNative,ticketmaster:tm,mode:'private-preview',current:snapshot.records.filter(r=>r.state==='current').length,linked:verified.size,long:[...verified.values()].filter(r=>r.sourceText.length>2000).length,multilingual:[...verified.values()].filter(r=>Object.keys(r.partner).length>1).length,bytes:Buffer.byteLength(JSON.stringify(bundle)),translationCalls:0,publicationChanged:false};
}
