import {createHash} from 'node:crypto';
import {checkState} from '../event-details/city-translation-worker.js';
import {validate} from './free-quota.js';
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const entry=v=>v&&typeof v.etag==='string'&&v.etag.trim()&&v.data;
const result=(status,quota='unknown')=>({status,quota,canAutoRecover:false});
function integrity(row){
 const m=row.metadata;
 if(m===undefined||m===null)return 'legacy';
 if(typeof m!=='object'||Array.isArray(m))return 'invalid';
 if(Object.keys(m).length===0)return 'legacy';
 return Object.keys(m).length===3&&typeof m.ajseeOperationId==='string'&&m.ajseeOperationId.trim()&&m.ajseePayloadHash===digest(row.data)&&m.ajseeMetadataHash===digest({})?'protected':'invalid';
}
// Inject raw strong-consistency stores; never instantiate a live adapter here.
// Two observations detect visible changes, not a transactional snapshot.
export async function diagnoseTranslation({workerStore,quotaStore,key,engine,subscriptionId,expectedOperationId,now=new Date()}={}){
 if(!hex(key)||typeof engine!=='string'||!engine.trim()||engine.length>100||typeof subscriptionId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(subscriptionId)||!(now instanceof Date)||!Number.isFinite(+now))return result('invalid-input');
 try{
  const read=()=>Promise.all([workerStore.getWithMetadata('state',{type:'json',consistency:'strong'}),quotaStore.getWithMetadata('subscription-ledger',{type:'json',consistency:'strong'})]);
  const first=await read(),second=await read();
  if(digest(first)!==digest(second))return result('unstable');
  const [worker,quota]=second;
  if(!entry(quota)||integrity(quota)==='invalid')return result('invalid-quota','invalid');
  try{validate(quota.data,subscriptionId,Math.floor(+now/86400000));}catch{return result('invalid-quota','invalid');}
  const q=integrity(quota);
  if(worker===null)return result('no-state',q);
  if(!entry(worker)||integrity(worker)==='invalid')return result('invalid-state',q);
  try{checkState(worker.data,engine,now);}catch{return result('invalid-state',q);}
  const claim=worker.data.claims.find(c=>c.key===key);
  const cached=worker.data.entries.find(c=>c.key===key);
  if(cached)return result(expectedOperationId!==undefined?'identity-unverified':'completed',q);
  if(!claim)return result('no-record',q);
  if(!claim.operationId)return result('legacy-hold',q);
  if(expectedOperationId!==undefined&&claim.operationId!==expectedOperationId)return result('identity-mismatch',q);
  return result(claim.status==='failed'?'failed':'unresolved-hold',q);
 }catch{return result('unavailable');}
}
