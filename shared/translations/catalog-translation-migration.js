import { protectedWritesAllowed } from '../storage/protected-write-mode.js';
// Production-shaped, content-addressed translation records. No activation or
// network translation in this module. Old stores remain intact during migration.
import {conditionalWrite} from '../storage/conditional-write-candidate.js';
import {createHash,randomUUID} from 'node:crypto';
import {MAX_TRANSLATION_OUTPUT} from './translation-limits.js';
import {TRANSLATION_LANGUAGES} from './demand.js';
export const LEGACY_TRANSLATION_STORE='city-translation-operator-preview-v1';
export const TRANSLATION_V2_STORE='city-detail-translations-v2';
export const MAX_MIGRATION_ROWS=5000;
const hex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const plain=s=>typeof s==='string'&&s.length>=30&&s.length<=MAX_TRANSLATION_OUTPUT&&s.trim()===s&&!/[<>\u0000-\u001f\u007f]/u.test(s);
const providers=['smsticket','colosseumticket','ticketmaster'];
const validSlot=k=>typeof k==='string'&&(/^(?:detail-[a-f0-9]{64}|sample-(?:smsticket|colosseumticket|ticketmaster)(?:-de)?)$/.test(k));
export function migrationRecord(sample,rows){
 if(!sample?.key||!hex(sample.key)||!sample.demandPilot||!providers.includes(sample.record.event.partner)||!TRANSLATION_LANGUAGES.includes(sample.targetLanguage)||!Array.isArray(rows))throw Error('Invalid migration sample');
 const provider=sample.record.event.partner,targetLanguage=sample.targetLanguage;
 const recipe=sample.recipeVersion;
 const sourceHash=hash([sample.source.sourceLanguage,sample.source.sourceText,sample.translationSegments||null]);
 const matched=rows.filter(({slot,data})=>validSlot(slot)&&(slot==='detail-'+sample.key||data?.key===sample.key&&
   (slot==='sample-'+provider&&targetLanguage==='en'||slot==='sample-'+provider&&provider==='ticketmaster'&&targetLanguage==='cs'||slot==='sample-'+provider+'-de'&&targetLanguage==='de')));
 if(!matched.length)return null;
 // A malformed exact slot, conflicting text or uncertain attempt must not be
 // treated as missing work. Existing successful text is never rewritten.
 const completed=matched.filter(r=>r.data?.key===sample.key&&r.data.targetLanguage===targetLanguage&&r.data.status==='complete'&&plain(r.data.description));
 const unique=new Set(completed.map(r=>r.data.description));
 const status=unique.size===1&&completed.length===matched.length?'complete':'blocked';
 return {version:2,key:sample.key,provider,targetLanguage,recipe,sourceHash,status,...(status==='complete'?{description:completed[0].data.description}:{})};
}
export function assertMigrationRecord(record){
 if(!record||record.version!==2||!hex(record.key)||!hex(record.sourceHash)||!providers.includes(record.provider)||!TRANSLATION_LANGUAGES.includes(record.targetLanguage)||!/^[a-zA-Z0-9_-]{1,32}$/.test(record.recipe||'')||!['complete','blocked'].includes(record.status)||
 (record.status==='complete'?!plain(record.description):Object.hasOwn(record,'description'))||
 Object.keys(record).sort().join(',')!==(record.status==='complete'?'description,key,provider,recipe,sourceHash,status,targetLanguage,version':'key,provider,recipe,sourceHash,status,targetLanguage,version'))throw Error('Invalid v2 migration record');
 return record;
}
// Injected destination only; callers enforce operator and deployment context.
// Conditional creation; no overwrite, no quota changes, no retry after
// an uncertain write. Destination conflict is an operator review blocker.
export async function copyMigrationRecords(records,destination){
 if(!protectedWritesAllowed())throw Error('Protected writes held');
 if(!Array.isArray(records)||records.length>MAX_MIGRATION_ROWS)throw Error('Migration bound exceeded');
 const unique=new Map();
 for(const r of records){assertMigrationRecord(r);if(unique.has(r.key)&&hash(unique.get(r.key))!==hash(r))throw Error('Conflicting migration input');unique.set(r.key,r);}
 const stats={copied:0,unchanged:0,conflicts:0};
 for(const r of unique.values()){
  const key='detail-'+r.key;
  let previous=await destination.getWithMetadata(key,{type:'json',consistency:'strong'});
  if(!previous){
   const result=await conditionalWrite({store:destination,key,data:r,operationId:randomUUID(),create:true});
   previous=await destination.getWithMetadata(key,{type:'json',consistency:'strong'});
   if(!previous?.etag)throw Error('Uncertain migration write');
   if(['COMMITTED','RECOVERED'].includes(result.status)){
    if(previous.etag!==result.etag||hash(previous.data)!==hash(r))throw Error('Destination verification mismatch');
    stats.copied++;continue;
   }
  }
  if(previous?.data&&hash(previous.data)===hash(r))stats.unchanged++;
  else stats.conflicts++;
 }
 return stats;
}
// Only fixed reason codes cross the build boundary. No raw service errors.
export class MigrationReadError extends Error {
 constructor(reason){super(reason);this.name='MigrationReadError';this.reason=reason;}
}
export function validateLegacyMigrationRows(rows){
 if(!Array.isArray(rows)||rows.length>MAX_MIGRATION_ROWS)throw new MigrationReadError('invalid-inventory');
 const seen=new Set(),safe=[];
 for(const row of rows){
  const {slot,data}=row||{};
  if(!validSlot(slot)||seen.has(slot)||!data||!hex(data.key)||!TRANSLATION_LANGUAGES.includes(data.targetLanguage)||
    (slot.startsWith('detail-')&&slot!=='detail-'+data.key))throw new MigrationReadError('invalid-row');
  seen.add(slot);
  // Retain every exact claim; invalid or unknown content stays blocked.
  const complete=data.status==='complete'&&plain(data.description);
  safe.push({slot,data:{key:data.key,targetLanguage:data.targetLanguage,status:complete?'complete':'reserved',...(complete?{description:data.description}:{})}});
 }
 if(Buffer.byteLength(JSON.stringify(safe))>16*1024*1024)throw new MigrationReadError('size-limit');
 return safe;
}
export async function readLegacyMigrationRows(store){
 let result;
 try{result=await store.list();}catch{throw new MigrationReadError('list-failed');}
 if(!Array.isArray(result?.blobs)||result.blobs.length>MAX_MIGRATION_ROWS)throw new MigrationReadError('invalid-inventory');
 const slots=result.blobs.map(x=>x.key);
 if(new Set(slots).size!==slots.length||slots.some(k=>!validSlot(k)))throw new MigrationReadError('unexpected-slot');
 const rows=[];
 let size=0;
 for(let i=0;i<slots.length;i+=8){
  let batch;
  try{batch=await Promise.all(slots.slice(i,i+8).map(async slot=>{
   const entry=await store.getWithMetadata(slot,{type:'json'});
   return {slot,data:entry?.data};
  }));}catch{throw new MigrationReadError('read-failed');}
  const safe=validateLegacyMigrationRows(batch);
  size+=Buffer.byteLength(JSON.stringify(safe));
  if(size>16*1024*1024)throw new MigrationReadError('size-limit');
  rows.push(...safe);
 }
 return validateLegacyMigrationRows(rows);
}
