import { protectedWritesAllowed } from '../storage/protected-write-mode.js';
import {createHash,randomUUID} from 'node:crypto';
import {diagnoseTranslation} from './translation-reconciliation.js';
import {checkState} from '../event-details/city-translation-worker.js';
import {translationKey} from '../event-details/city-translation-plan.js';
import {conditionalWrite} from '../storage/conditional-write-candidate.js';
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const token=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(v);
const confirmed=r=>['COMMITTED','RECOVERED'].includes(r.status);
const out=status=>({status});
// Internal candidate only. Verifier must independently establish original
// invocation termination, result provenance, current rights and authorization.
// No translator, quota mutation, claim release or automatic retry.
export async function recoverTranslation({workerStore,quotaStore,key,engine,subscriptionId,expectedOperationId,job,description,authorization,verifyAuthorization,clock=()=>new Date()}={}){
 if(!protectedWritesAllowed())return out('blocked');
 if(!authorization||typeof verifyAuthorization!=='function'||!token(expectedOperationId))return out('denied');
 try{
  const args={workerStore,quotaStore,key,engine,subscriptionId,expectedOperationId};
  const read=(store,k)=>store.getWithMetadata(k,{type:'json',consistency:'strong'});
  const observe=()=>Promise.all([read(workerStore,'state'),read(quotaStore,'subscription-ledger')]);
  const initial=await observe();
  const d=await diagnoseTranslation({...args,now:clock()});
  if(!['unresolved-hold','failed'].includes(d.status)||d.quota!=='protected')return out('blocked');
  const current=await observe();
  if(digest(initial)!==digest(current))return out('stale');
  const [worker,quota]=current;
  if(worker.metadata?.ajseePayloadHash!==digest(worker.data)||worker.metadata?.ajseeMetadataHash!==digest({})||Object.keys(worker.metadata).length!==3)return out('blocked');
  const claim=worker.data.claims.find(c=>c.key===key);
  if(!claim||claim.operationId!==expectedOperationId)return out('blocked');
  const {provider,sourceLanguage,targetLanguage,recipeVersion,sourceText}=job;
  if(translationKey(provider,sourceLanguage,sourceText,targetLanguage,recipeVersion)!==key||typeof description!=='string'||description===sourceText||description.length<30)return out('denied');
  const at=clock();
  const row={key,provider,sourceLanguage,targetLanguage,recipeVersion,description,engine,translatedAt:at.toISOString()};
  const next={...worker.data,claims:worker.data.claims.filter(c=>c.key!==key),entries:[...worker.data.entries,row]};
  checkState(next,engine,at);
  const challenge=Object.freeze({key,engine,subscriptionId,operationId:expectedOperationId,workerEtag:worker.etag,workerHash:digest(worker),quotaEtag:quota.etag,quotaHash:digest(quota),resultHash:digest(row),claimedAt:claim.claimedAt});
  const proof=await verifyAuthorization(authorization,challenge);
  const valid=()=>proof&&proof.authorized===true&&proof.quiescent===true&&proof.resultVerified===true&&proof.rightsVerified===true&&proof.challengeHash===digest(challenge)&&token(proof.authorizationId)&&token(proof.actor)&&token(proof.evidenceId)&&Number.isSafeInteger(proof.expiresAt)&&proof.expiresAt>+clock();
  if(!valid())return out('denied');
  const stable=async()=>digest(await observe())===digest(current);
  if(!await stable()||!valid())return out('stale');
  const auditKey='translation-recovery-authorizations/'+digest(proof.authorizationId);
  if(await read(workerStore,auditKey)!==null)return out('denied');
  const audit={version:1,kind:'translation-recovery-intent',challengeHash:digest(challenge),authorizationId:proof.authorizationId,actor:proof.actor,evidenceId:proof.evidenceId,at:clock().toISOString()};
  const auditId=randomUUID();
  const reserved=await conditionalWrite({store:workerStore,key:auditKey,data:audit,operationId:auditId,create:true});
  if(!confirmed(reserved))return out('uncertain');
  const savedAudit=await read(workerStore,auditKey);
  if(savedAudit?.etag!==reserved.etag||savedAudit.metadata?.ajseeOperationId!==auditId||savedAudit.metadata?.ajseePayloadHash!==digest(audit)||digest(savedAudit.data)!==digest(audit))return out('uncertain');
  if(!await stable()||!valid())return out('stale');
  const mutationId=randomUUID();
  const saved=await conditionalWrite({store:workerStore,key:'state',data:next,operationId:mutationId,previousEtag:worker.etag});
  if(!confirmed(saved))return out('uncertain');
  const final=await read(workerStore,'state');
  return out(final?.etag===saved.etag&&final.metadata?.ajseeOperationId===mutationId&&final.metadata?.ajseePayloadHash===digest(next)&&digest(final.data)===digest(next)?'restored':'uncertain');
 }catch{return out('unavailable');}
}
