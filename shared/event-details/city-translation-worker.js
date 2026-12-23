import { protectedWritesAllowed } from '../storage/protected-write-mode.js';
import { randomUUID } from 'node:crypto';
import { MAX_TRANSLATION_OUTPUT } from '../translations/translation-limits.js';
// Explicitly invoked, server-side worker. Not a public handler, scheduled
// function or build hook. No automatic retries of uncertain translation requests.
import { planCityTranslations,validateTranslationPolicy,validateTranslationCache } from './city-translation-plan.js';
import { validateTranslationDemands } from '../translations/demand.js';
const MAX_RECORDS=5000,MAX_BYTES=8*1024*1024;
const utcDay=now=>now.toISOString().slice(0,10);
const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(s);
const hex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const validTime=(s,now)=>typeof s==='string'&&Number.isFinite(Date.parse(s))&&Date.parse(s)<=+now;
const bytes=value=>Buffer.byteLength(JSON.stringify(value),'utf8');
const empty=(engine,now)=>({version:1,engine,day:utcDay(now),jobs:0,characters:0,entries:[],claims:[]});
export function checkState(state,engine,now){
  if(!state||state.version!==1||state.engine!==engine||
    !/^\d{4}-\d{2}-\d{2}$/.test(state.day||'')||state.day>utcDay(now)||
    !Number.isInteger(state.jobs)||state.jobs<0||state.jobs>500||
    !Number.isInteger(state.characters)||state.characters<0||state.characters>500000||
    !Array.isArray(state.claims)||!Array.isArray(state.entries)||
    state.claims.length+state.entries.length>MAX_RECORDS||bytes(state)>MAX_BYTES)throw Error('Invalid translation worker state');
  const cache=validateTranslationCache({version:1,entries:state.entries},now),keys=new Set(cache.keys());
  if(state.entries.some(x=>x.engine!==engine))throw Error('Translation engine mismatch');
  for(const c of state.claims){
    if(!c||!(Object.keys(c).length===3&&!Object.hasOwn(c,'operationId')||Object.keys(c).length===4&&uuid(c.operationId))||!hex(c.key)||keys.has(c.key)||!validTime(c.claimedAt,now)||!['reserved','failed'].includes(c.status))throw Error('Invalid translation claim');
    keys.add(c.key);
  }
  return state;
}
async function readState(store,engine,now){
  const previous=await store.read();
  return {previous,state:previous?checkState(previous.data,engine,now):empty(engine,now)};
}
// Read-only cache access uses exactly the same state validation as the writer.
export async function readCityTranslationCache({store,engine,now=new Date()}){
  const {state}=await readState(store,engine,now);
  return {version:1,entries:state.entries};
}
async function reserve({store,translator,manifest,snapshot,policy,demands,trustedVariantsById,fullSourcesById,clock}){
  for(let attempt=0;attempt<5;attempt++){
    const now=clock(),{previous,state}=await readState(store,translator.engine,now);
    const day=utcDay(now),jobs=state.day===day?state.jobs:0,characters=state.day===day?state.characters:0;
    if(jobs>=policy.maxJobs||characters>=policy.maxSourceCharacters||state.entries.length+state.claims.length>=MAX_RECORDS)return null;
    const limits={...policy,maxJobs:policy.maxJobs-jobs,maxSourceCharacters:policy.maxSourceCharacters-characters};
    const plan=planCityTranslations({manifest,snapshot,policy:limits,demands,trustedVariantsById,fullSourcesById,cache:{version:1,entries:state.entries},blockedKeys:new Set(state.claims.map(x=>x.key)),now});
    const job=plan.jobs[0];if(!job)return null;
    const operationId=randomUUID();
    const next={...state,day,jobs:jobs+1,characters:characters+job.sourceText.length,claims:[...state.claims,{key:job.key,claimedAt:now.toISOString(),status:'reserved',operationId}]};
    if(bytes(next)>MAX_BYTES)return null;
    if(await store.compareAndSet(previous,next)){
      const verified=await readState(store,translator.engine,clock());
      const claim=verified.state.claims.find(x=>x.key===job.key);
      if(claim?.operationId!==operationId||claim.status!=='reserved')throw Error('Translation reservation ownership changed');
      return {job,operationId};
    }
  }
  throw Error('Translation reservation contention');
}
async function settle({store,translator,job,operationId,description,clock}){
  for(let attempt=0;attempt<5;attempt++){
    const now=clock(),{previous,state}=await readState(store,translator.engine,now);
    const claim=state.claims.find(x=>x.key===job.key);
    if(!claim||claim.status!=='reserved'||claim.operationId!==operationId)throw Error('Missing translation reservation');
    let next;
    if(description===null)next={...state,claims:state.claims.map(x=>x.key===job.key?{...x,status:'failed'}:x)};
    else{
      const {sourceText,...metadata}=job;
      next={...state,claims:state.claims.filter(x=>x.key!==job.key),entries:[...state.entries,{...metadata,description,engine:translator.engine,translatedAt:now.toISOString()}]};
      checkState(next,translator.engine,now);
    }
    if(await store.compareAndSet(previous,next))return;
  }
  throw Error('Translation settlement contention');
}
export async function runCityTranslationWorker({manifest,snapshot,policy,demands=[],trustedVariantsById=new Map(),fullSourcesById=null,activation=false,context='',createStore,createTranslator,clock=()=>new Date(),maxPerRun=5}){
  validateTranslationPolicy(policy,clock());
  const stats={status:'disabled',completed:0,failed:0};
  if(!protectedWritesAllowed()||!policy.enabled||activation!==true||context!=='production')return stats;
  if(!Number.isInteger(maxPerRun)||maxPerRun<1||maxPerRun>10)throw Error('Invalid translation run limit');
  const requested=validateTranslationDemands(demands);
  if(!requested.size)return {...stats,status:'no-demand'};
  const preliminary=planCityTranslations({manifest,snapshot,policy,demands,trustedVariantsById,fullSourcesById,now:clock()});
  if(!preliminary.jobs.length)return {...stats,status:'no-work'};
  const translator=createTranslator(),store=createStore();
  if(!translator||typeof translator.engine!=='string'||!translator.engine||translator.engine.length>100||typeof translator.translate!=='function')throw Error('Invalid translation worker adapter');
  stats.status='complete';
  for(let i=0;i<maxPerRun;i++){
    const reservation=await reserve({store,translator,manifest,snapshot,policy,demands,trustedVariantsById,fullSourcesById,clock});
    if(!reservation)break;
    const {job,operationId}=reservation;
    if(!protectedWritesAllowed())return {...stats,status:'held'};
    let description;
    try{
      description=await translator.translate(job);
      if(typeof description!=='string'||description===job.sourceText||description.trim()!==description||description.length<30||description.length>MAX_TRANSLATION_OUTPUT||/[<>\u0000-\u001f\u007f]/.test(description))throw Error('Invalid translation');
    }catch{
      // A failure might have consumed quota. Keep the claim and reserved budget.
      await settle({store,translator,job,operationId,description:null,clock});
      stats.failed++;stats.status='service-failed';break;
    }
    // If persistence fails, the reserved key still prevents another translation call.
    await settle({store,translator,job,operationId,description,clock});
    stats.completed++;
  }
  return stats;
}
