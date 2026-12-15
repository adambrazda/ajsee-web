// Build-only bridge from the actual feed rows to approved current catalogue.
import { JSDOM } from 'jsdom';
import { normalizeProviderDescriptions } from './normalize-translation-sources.mjs';
import { extractPartnerContent } from './prepare-city-partner-content.mjs';
import { equalPartnerContent,CONTENT_PROVIDERS } from '../shared/event-details/city-partner-content.js';
import { createFullSourceBundle,readFullSourceBundle,approvedContentFingerprint } from '../shared/translations/full-source-bundle.js';
import { mkdir,writeFile } from 'node:fs/promises';
export async function buildFullSourcePreview({manifest,snapshot,feeds,fullSms,now,deployId,dir='generated/ate-full-source'}){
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
 await mkdir(dir,{recursive:true,mode:0o700});
 await writeFile(dir+'/sources.json',JSON.stringify(bundle),{mode:0o600,flag:'wx'});
 return {mode:'private-preview',current:snapshot.records.filter(r=>r.state==='current').length,linked:verified.size,long:[...verified.values()].filter(r=>r.sourceText.length>2000).length,multilingual:[...verified.values()].filter(r=>Object.keys(r.partner).length>1).length,bytes:Buffer.byteLength(JSON.stringify(bundle)),translationCalls:0,publicationChanged:false};
}
