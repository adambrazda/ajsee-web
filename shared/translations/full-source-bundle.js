// Build-private, deploy-bound full description source for current approved details.
// Never publish in dist/public, call Azure, or substitute a guessed language.
import { createHash } from 'node:crypto';
import { catalogCurrent,validateCatalogApprovals } from '../event-details/catalog-publication.js';
import { TRANSLATION_LANGUAGES } from './demand.js';
export const SOURCE_MAX=100000;
export const SOURCE_BUNDLE_MAX=16*1024*1024;
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const lang=l=>typeof l==='string'&&/^[a-z]{2}$/.test(l)&&l!=='tm';
const text=s=>typeof s==='string'&&s.length>0&&s.length<=SOURCE_MAX&&s.trim()===s&&!/[<>\u0000-\u001f\u007f]/.test(s);
const fieldsMatch=(fields,source)=>Array.isArray(fields)&&fields.length>=1&&fields.length<=2&&fields.every(text)&&fields.join(' — ')===source;
const deploy=d=>typeof d==='string'&&/^[a-zA-Z0-9_-]{12,80}$/.test(d);
function currentMap(manifest,snapshot,now){
 validateCatalogApprovals(manifest);
 if(manifest.version!==2||!manifest.enabled||snapshot?.version!==1||!Array.isArray(snapshot.records)||snapshot.records.length!==manifest.entries.length)throw Error('Invalid full source catalogue');
 const approvals=new Map(manifest.entries.map(a=>[a.id,a])),seen=new Set(),current=new Map();
 for(const r of snapshot.records){
  const a=approvals.get(r.id);
  if(!a||seen.has(r.id))throw Error('Invalid full source identity');
  seen.add(r.id);
  if(a.partnerContent&&catalogCurrent(r,a,now))current.set(r.id,{approval:a,record:r});
 }
 return current;
}
export function createFullSourceBundle({manifest,snapshot,deployId,now=new Date(),sources}){
 if(!deploy(deployId)||!(sources instanceof Map))throw Error('Invalid full source inputs');
 const current=currentMap(manifest,snapshot,now),rows=[];
 for(const [id,{approval,record}] of current){
  const n=sources.get(id);
  if(!n||n.provider!==record.event.partner||n.approvedContentHash!==hash(approval.partnerContent)||
     !text(n.sourceText)||!lang(n.sourceLanguage)||n.sourceLanguage==='und'||n.unknown||n.oversized||
     (n.provider==='smsticket'&&n.completeness!=='fresh-full-import'))continue;
  if(!n.variants||Object.keys(n.variants).some(l=>!lang(l)||!text(n.variants[l]))||n.variants[n.sourceLanguage]!==n.sourceText)continue;
  // Do not change the approved source locale; its language label is provider evidence, not proof.
  if(n.sourceLanguage!==approval.partnerContent.language)continue;
  rows.push({id,provider:n.provider,observedAt:record.observedAt,approvedContentHash:n.approvedContentHash,sourceLanguage:n.sourceLanguage,variants:n.variants,sourceEvidence:n.sourceEvidence,completeness:n.completeness,...(n.provider==='ticketmaster'&&fieldsMatch(n.ticketmasterFields,n.sourceText)?{ticketmasterFields:n.ticketmasterFields}:{})});
 }
 rows.sort((a,b)=>a.id.localeCompare(b.id));
 const bundle={version:1,deployId,snapshotHash:hash(snapshot),generatedAt:now.toISOString(),rows};
 if(Buffer.byteLength(JSON.stringify(bundle))>SOURCE_BUNDLE_MAX)throw Error('Private source bundle exceeds limit');
 return bundle;
}
export const approvedContentFingerprint=hash;
export function readFullSourceBundle({bundle,manifest,snapshot,deployId,now=new Date()}){
 if(!deploy(deployId)||bundle?.version!==1||bundle.deployId!==deployId||bundle.snapshotHash!==hash(snapshot)||
    !Number.isFinite(Date.parse(bundle.generatedAt))||Date.parse(bundle.generatedAt)>+now||!Array.isArray(bundle.rows)||
    Buffer.byteLength(JSON.stringify(bundle))>SOURCE_BUNDLE_MAX)throw Error('Private source bundle mismatch');
 const current=currentMap(manifest,snapshot,now),out=new Map(),seen=new Set();
 for(const row of bundle.rows){
  const pair=current.get(row.id);
  if(seen.has(row.id))throw Error('Duplicate private source');
  seen.add(row.id);
  // A record may legitimately expire since build; do not make stale text eligible.
  if(!pair)continue;
  if(row.provider!==pair.record.event.partner||row.observedAt!==pair.record.observedAt||
     row.approvedContentHash!==hash(pair.approval.partnerContent)||row.sourceLanguage!==pair.approval.partnerContent.language||
     !lang(row.sourceLanguage)||row.sourceLanguage==='und'||!row.variants||!text(row.variants[row.sourceLanguage])||
     Object.keys(row.variants).some(l=>!lang(l)||!text(row.variants[l])||!['provider-event-locale','provider-feed-label'].includes(row.sourceEvidence?.[l]))||
     (row.provider==='smsticket'&&row.completeness!=='fresh-full-import')||
     (row.ticketmasterFields!==undefined&&(row.provider!=='ticketmaster'||!fieldsMatch(row.ticketmasterFields,row.variants[row.sourceLanguage]))))throw Error('Invalid private source record');
  out.set(row.id,{sourceLanguage:row.sourceLanguage,sourceText:row.variants[row.sourceLanguage],partner:Object.fromEntries(Object.entries(row.variants).filter(([l])=>TRANSLATION_LANGUAGES.includes(l))),sourceEvidence:row.sourceEvidence,...(row.ticketmasterFields?{ticketmasterFields:row.ticketmasterFields}:{})});
 }
 return out;
}
