// Private, deploy-bound native title evidence. Feed labels are not interchangeable:
// Ticket.cz copies one name to six keys; Ticketmaster uses the requested UI key.
// Only actual Colosseum market variants may override the original.
import {createHash} from 'node:crypto';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {catalogCurrent} from '../event-details/catalog-publication.js';
import {titlePlain,resolveCityTitle} from './city-title-localization.js';
const LANGS=['cs','en','de','sk','pl','hu'];
const PROVIDERS=['smsticket','colosseumticket','ticketmaster'];
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const validDeploy=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{12,80}$/.test(x);
export const TITLE_BUNDLE_PATH='generated/ate-full-source/titles.json';
function sourceFor(record,row){
 const original=record.event.title,provider=record.event.partner;
 const native={};
 if(provider==='colosseumticket'&&row?.partner===provider&&row.title&&typeof row.title==='object'&&!Array.isArray(row.title)){
  const canonical=row.title.cs||row.title.en||Object.values(row.title)[0];
  if(canonical===original)for(const lang of ['cs','sk']){
   if(titlePlain(row.title[lang]))native[lang]=row.title[lang];
  }
 }
 return {original,provider,category:record.event.category,native};
}
export function createCityTitleBundle({manifest,snapshot,feeds,deployId,now}){
 if(!validDeploy(deployId))throw Error('Invalid title deploy');
 const rows=new Map(),dupes=new Set(),inventory={};
 for(const p of PROVIDERS){
  const summary={rows:0,distinctVariantRows:0,identicalMultiKeyRows:0};
  for(const row of feeds[p]?.events||[]){
   if(row?.partner!==p||typeof row.id!=='string')continue;
   summary.rows++;
   const values=typeof row.title==='object'&&row.title?Object.values(row.title).filter(titlePlain):[];
   if(new Set(values).size>1)summary.distinctVariantRows++;
   if(values.length>1&&new Set(values).size===1)summary.identicalMultiKeyRows++;
   if(rows.has(row.id))dupes.add(row.id);rows.set(row.id,row);
  }
  inventory[p]=summary;
 }
 const approvals=new Map(manifest.entries.map(a=>[a.id,a])),entries=[];
 for(const record of snapshot.records){
  if(!catalogCurrent(record,approvals.get(record.id),now)||!titlePlain(record.event.title))continue;
  const row=dupes.has(record.id)?null:rows.get(record.id);
  entries.push({id:record.id,slug:record.slug,...sourceFor(record,row)});
 }
 const bundle={version:1,deployId,snapshotHash:hash(snapshot),entries};
 return {bundle,inventory};
}
export function readCityTitleBundle(bundle,{snapshot,deployId}){
 if(!validDeploy(deployId)||bundle?.version!==1||bundle.deployId!==deployId||bundle.snapshotHash!==hash(snapshot)||!Array.isArray(bundle.entries)||bundle.entries.length>snapshot.records.length||Buffer.byteLength(JSON.stringify(bundle))>2*1024*1024)throw Error('Invalid title bundle');
 const records=new Map(snapshot.records.map(r=>[r.id,r])),map=new Map(),seen=new Set();
 for(const entry of bundle.entries){
  const record=records.get(entry.id);
  if(!record||record.state!=='current'||seen.has(entry.id)||map.has(entry.slug)||entry.slug!==record.slug||entry.original!==record.event.title||entry.provider!==record.event.partner||entry.category!==record.event.category||!titlePlain(entry.original)||!entry.native||typeof entry.native!=='object'||Array.isArray(entry.native)||Object.keys(entry.native).some(l=>entry.provider!=='colosseumticket'||!['cs','sk'].includes(l)||!titlePlain(entry.native[l])))throw Error('Invalid title source');
  seen.add(entry.id);map.set(entry.slug,entry);
 }
 return map;
}
export async function loadCityTitleSources({snapshot,deployId}){
 return readCityTitleBundle(JSON.parse(await readFile(TITLE_BUNDLE_PATH,'utf8')),{snapshot,deployId});
}
export async function buildCityTitlePreview(args){
 const {bundle,inventory}=createCityTitleBundle(args);
 const sources=readCityTitleBundle(bundle,args);
 await mkdir('generated/ate-full-source',{recursive:true,mode:0o700});
 await writeFile(TITLE_BUNDLE_PATH,JSON.stringify(bundle),{mode:0o600,flag:'wx'});
 const counts={};
 for(const lang of LANGS){
  const result={original:0,native:0,dictionary:0};
  for(const source of sources.values())result[resolveCityTitle(source,lang).kind]++;
  counts[lang]=result;
 }
 return {sources,summary:{inventory,current:sources.size,counts,externalCalls:0}};
}
