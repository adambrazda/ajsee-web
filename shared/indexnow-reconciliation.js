import { createHash } from 'node:crypto';
import { validatePages, changedUrls } from './indexnow.js';

export const batchDigest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const manifestDigest = pages => batchDigest(Object.entries(pages).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0));
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const id = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const time = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const invalid = () => ({status:'invalid-state',canAutoRelease:false});
export function diagnoseIndexNow(entry,{now=Date.now(),manifest=null}={}) {
  if (!Number.isFinite(now)) return invalid();
  if (entry === null) return {status:'empty',canAutoRelease:false};
  if (!plain(entry?.data) || typeof entry.etag !== 'string' || !entry.etag.trim()) return invalid();
  const state=entry.data;
  try { if (state.pages !== undefined) validatePages(state.pages); } catch { return invalid(); }
  for(const key of ['leaseUntil','retryAfter']) if(state[key]!==undefined && (!Number.isSafeInteger(state[key])||state[key]<0)) return invalid();
  const accepted={count:Object.keys(state.pages||{}).length,http:[200,202].includes(state.http)?state.http:null,at:time(state.acceptedAt)?state.acceptedAt:null};
  const leaseActive=(state.leaseUntil||0)>now;
  const base={accepted,leaseActive,leaseUntil:state.leaseUntil||0,retryAfter:state.retryAfter||0,canAutoRelease:false};
  if(state.pendingSubmission===undefined) return {...base,status:leaseActive?'active-lease':base.retryAfter>now?'retry-deferred':'idle'};
  const p=state.pendingSubmission;
  if(!plain(p)||!id(p.operationId)||!time(p.at)||Date.parse(p.at)>now) return invalid();
  if(p.version===undefined && Object.keys(p).every(k=>['operationId','at'].includes(k))) return {...base,status:'legacy-hold',operationId:p.operationId,ageMs:now-Date.parse(p.at)};
  if(p.version!==1||!id(p.deployId)||!hash(p.batchHash)||!hash(p.manifestHash)||!hash(p.baselineHash)||!Number.isSafeInteger(p.count)||p.count<1||p.count>10000) return invalid();
  const baselineMatches=manifestDigest(state.pages||{})===p.baselineHash;
  let manifestMatch='unavailable';
  if(manifest!==null){
    try{
      if(manifest.version!==1)throw Error('version');
      const pages=validatePages(manifest.pages);
      const urls=changedUrls(state.pages,pages);
      manifestMatch=manifestDigest(pages)===p.manifestHash&&batchDigest(urls)===p.batchHash&&urls.length===p.count?'match':'mismatch';
    }catch{manifestMatch='invalid';}
  }
  return {...base,status:!baselineMatches?'baseline-mismatch':leaseActive?'active-hold':'unresolved-hold',
    operationId:p.operationId,deployId:p.deployId,ageMs:now-Date.parse(p.at),count:p.count,
    batchHash:p.batchHash,manifestHash:p.manifestHash,baselineHash:p.baselineHash,baselineMatches,manifestMatch};
}
// Internal only: no HTTP endpoint, no default store, no mutation or transport.
export async function readIndexNowDiagnostic(store,options) {
  try { return diagnoseIndexNow(await store.getWithMetadata('accepted',{type:'json',consistency:'strong'}),options); }
  catch { return {status:'unavailable',canAutoRelease:false}; }
}
