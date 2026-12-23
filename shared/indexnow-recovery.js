import { protectedWritesAllowed } from './storage/protected-write-mode.js';
import { createHash, randomUUID } from 'node:crypto';
import { diagnoseIndexNow } from './indexnow-reconciliation.js';
import { conditionalWrite } from './storage/conditional-write-candidate.js';

const digest = v => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const token = v => typeof v==='string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v);
const deny = status => ({status});
// Internal candidate only. No live verifier or endpoint is provided.
// verifyAuthorization must independently authenticate the operator AND verify
// external evidence bound to every field of the supplied challenge.
export async function recoverIndexNow({store,manifest,expectedEtag,authorization,verifyAuthorization,now=Date.now}={}) {
  if(!protectedWritesAllowed())return deny('blocked');
  if(typeof verifyAuthorization!=='function'||typeof expectedEtag!=='string'||!expectedEtag.trim()||!authorization) return deny('denied');
  try {
    const entry=await store.getWithMetadata('accepted',{type:'json',consistency:'strong'});
    if(!entry||entry.etag!==expectedEtag) return deny('stale');
    const timestamp=now();
    const d=diagnoseIndexNow(entry,{now:timestamp,manifest});
    if(d.status!=='unresolved-hold'||d.manifestMatch!=='match'||!d.baselineMatches||d.leaseUntil<Date.parse(entry.data.pendingSubmission.at)+120000||timestamp-d.leaseUntil<60000) return deny('blocked');
    const challenge=Object.freeze({etag:entry.etag,operationId:d.operationId,deployId:d.deployId,batchHash:d.batchHash,manifestHash:d.manifestHash,baselineHash:d.baselineHash,count:d.count});
    const pages=structuredClone(manifest.pages);
    const state=structuredClone(entry.data);
    const proof=await verifyAuthorization(authorization,challenge);
    const decisionTime=now();
    if(!proof||proof.authorized!==true||proof.challengeHash!==digest(challenge)||!token(proof.actor)||!token(proof.evidenceId)||!token(proof.authorizationId)||
      !Number.isSafeInteger(proof.expiresAt)||proof.expiresAt<=decisionTime||decisionTime<timestamp||
      !['not-submitted','accepted'].includes(proof.outcome)||
      (proof.outcome==='accepted'&&(![200,202].includes(proof.http)||!Number.isSafeInteger(proof.acceptedAt)||proof.acceptedAt<Date.parse(state.pendingSubmission.at)||proof.acceptedAt>decisionTime))) return deny('denied');
    // Never truncate consumed authorizations or silently fall back from corrupt history.
    const hasHistory=Object.hasOwn(state,'recoveryHistory');
    const hasLast=Object.hasOwn(state,'lastRecovery');
    const history=hasHistory?state.recoveryHistory:(hasLast?[state.lastRecovery]:[]);
    if(!Array.isArray(history)||history.length>=1000||history.some(item=>!item||!token(item.authorizationId))) return deny('blocked');
    if(new Set(history.map(item=>item.authorizationId)).size!==history.length||
       (hasLast&&(!history.length||digest(history.at(-1))!==digest(state.lastRecovery))))return deny('blocked');
    if(history.some(item=>item.authorizationId===proof.authorizationId)) return deny('denied');
    const {pendingSubmission,...next}=state;
    next.leaseUntil=0;
    next.retryAfter=0;
    if(proof.outcome==='accepted'){
      Object.assign(next,{pages,http:proof.http,acceptedAt:new Date(proof.acceptedAt).toISOString(),verification:proof.http===200?'confirmed':'pending',failureCount:0});
      delete next.lastFailure;
    }
    next.lastRecovery={...challenge,actor:proof.actor,evidenceId:proof.evidenceId,authorizationId:proof.authorizationId,outcome:proof.outcome,at:new Date(decisionTime).toISOString()};
    next.recoveryHistory=[...history,next.lastRecovery];
    const operationId=randomUUID();
    const outcome=proof.outcome;
    const result=await conditionalWrite({store,key:'accepted',data:next,previousEtag:entry.etag,operationId});
    if(!['COMMITTED','RECOVERED'].includes(result.status))return deny('uncertain');
    try {
      const final=await store.getWithMetadata('accepted',{type:'text',consistency:'strong'});
      const meta=final?.metadata;
      if(final?.etag!==result.etag||!meta||Object.keys(meta).length!==3||
         meta.ajseeOperationId!==operationId||meta.ajseePayloadHash!==digest(next)||
         meta.ajseeMetadataHash!==digest({})||final.data!==JSON.stringify(next))return deny('uncertain');
      return {status:'resolved',outcome};
    }catch{return deny('uncertain');}
  }catch{return deny('unavailable');}
}
