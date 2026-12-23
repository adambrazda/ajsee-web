import {createSemanticPublication} from './semantic-publication.mjs';
import {dailySlot} from '../../shared/daily-refresh-schedule.js';
import {validRunId} from '../../shared/daily-refresh.js';
import {setImmediate as yieldTurn} from 'node:timers/promises';
const protectedNames=['registry.json','history.json','localized-release.json','full-sources.json','title-sources.json','approvals.json','sitemap.xml','indexnow-manifest.json','dependent-pages.json'];
const validId=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
function ledger(files){
 const raw=files['daily-ledger.json'];
 if(raw===undefined){if(JSON.parse(files['refresh-status.json']).version!==1)throw Error('Explicit ledger migration required');return [];}
 const l=JSON.parse(raw);
 if(l.version!==1||!Array.isArray(l.runs)||l.runs.length>10000)throw Error('Invalid ledger');
 let last=-1;const ids=new Set();
 for(const r of l.runs){if(!validRunId(r.runId)||ids.has(r.runId)||!Number.isSafeInteger(r.slot)||dailySlot(r.slot)!==r.slot||r.slot<=last)throw Error('Invalid ledger order');last=r.slot;ids.add(r.runId);}
 return l.runs;
}
// All ledger changes and content share one CAS. Never expose raw backward rollback.
export function createMonotonicRefresh(options){return coordinator(options,false);}
export function createSemanticRefresh({storage,clock,prepare,validate,onProgress}){
 const publication=createSemanticPublication({...storage,onProgress});
 return Object.freeze({...coordinator({publication,clock,prepare,validate,onProgress},true),pointer:publication.pointer});
}
// Semantic publication reads verified immutable string assets. Copy the map,
// not the large strings; other coordinator adapters keep the original clone.
function copyBaseline(files,semantic){
 return semantic&&Object.values(files).every(v=>typeof v==='string')?{...files}:structuredClone(files);
}
function coordinator({publication,clock,prepare,validate,onProgress},semantic){
 if(typeof clock!=='function'||typeof prepare!=='function'||typeof validate!=='function')throw Error('Explicit dependencies required');
 if(onProgress!==undefined&&typeof onProgress!=='function')throw Error('Invalid progress observer');
 async function ledgerBaseline(){
  if(!semantic||typeof publication.readLedger!=='function')return baseline();
  const p=await publication.pointer();
  if(!validId(p.id))throw Error('Unstable baseline');
  const b=await publication.readLedger(p.id),q=await publication.pointer();
  if(b.id!==p.id||p.id!==q.id||p.revision!==q.revision)throw Error('Unstable baseline');
  return {p,runs:ledger(b.files)};
 }
 async function baseline(){
  const p=await publication.pointer(),b=await publication.read(),q=await publication.pointer();
  if(!b||!validId(p.id)||b.id!==p.id||p.id!==q.id||p.revision!==q.revision)throw Error('Unstable baseline');
  return {p,b,runs:ledger(b.files)};
 }
 // The staging scope owns all large logical assets. Only immutable release
 // identity and the expected pointer cross into the activation scope.
 async function stageCandidate(p,b,files,runs,kind,runId,slot){
  const candidate=Object.freeze({...files,'daily-ledger.json':JSON.stringify({version:1,runs}),'refresh-status.json':JSON.stringify({version:3,kind,runId,slot,parent:p.id,revision:p.revision+1})});
  ledger(candidate);
  if(await validate({previous:copyBaseline(b.files,semantic),candidate,kind})!==true)throw Error('Validation rejected');
  const id=await publication.stage(candidate,p.id);
  return {id,p,kind,slot};
 }
 async function activateStaged(staged){
  if(staged.status==='already-covered')return staged;
  // Wait until prepare/stage frames have exited before reopening both
  // releases for mandatory independent semantic activation. No forced GC.
  if(semantic){await yieldTurn();onProgress?.({phase:'staged-assets-released',processed:1});}
  const {id,p,kind,slot}=staged;
  if(kind==='refresh'&&dailySlot(clock())!==slot)throw Error('Refresh window changed');
  if(!await publication.activate(id,p))return {status:'conflict'};
  return {status:'activated',id};
 }
 async function prepareRefresh(runId){
   if(!validRunId(runId))throw Error('Invalid run');
   const slot=dailySlot(clock()),quick=await ledgerBaseline();
   if(quick.runs.some(r=>r.runId===runId||r.slot>=slot))return {status:'already-covered'};
   const {p,b,runs}=await baseline();
   if(runs.some(r=>r.runId===runId||r.slot>=slot))return {status:'already-covered'};
   const files=await prepare(copyBaseline(b.files,semantic),{slot,runId});
   // Conservative initial policy: changed protected data needs a later semantic validator.
   for(const name of protectedNames)if(!semantic&&files[name]!==b.files[name])throw Error('Protected asset changed: '+name);
   return stageCandidate(p,b,files,[...runs,{slot,runId}],'refresh',runId,slot);
 }
 async function prepareRestore(targetId){
   const {p,b,runs}=await baseline();
   if(!validId(targetId)||JSON.parse(b.manifest).parent!==targetId)throw Error('Wrong restore target');
   const target=await publication.readVerified(targetId);
   if(target.id!==targetId)throw Error('Restore integrity');
   // Preserve current protected assets and ledger; reject incompatible parent.
   for(const name of protectedNames)if(target.files[name]!==b.files[name])throw Error('Unsafe restore: '+name);
   return stageCandidate(p,b,{...b.files,'catalog.json':target.files['catalog.json']},runs,'restore',null,runs.at(-1)?.slot??null);
 }
 return {
  async refresh(runId){return activateStaged(await prepareRefresh(runId));},
  async restore(targetId){return activateStaged(await prepareRestore(targetId));},
  async inspect(runId){if(!validRunId(runId))throw Error('Invalid run');const {runs}=await ledgerBaseline();return {completed:runs.some(r=>r.runId===runId)};}
 };
}
