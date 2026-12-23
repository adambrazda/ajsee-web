import { protectedWritesAllowed } from './storage/protected-write-mode.js';
import {createHash,randomUUID} from 'node:crypto';
import {diagnoseModeration} from './moderation-reconciliation.js';
import {conditionalWrite} from './storage/conditional-write-candidate.js';
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const token=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(v);
const confirmed=r=>['COMMITTED','RECOVERED'].includes(r.status);
const out=status=>({status});
// Internal candidate: verifier must authenticate operator, bind evidence to challenge,
// and independently establish that the original invocation has ended.
// Never delete source: Blobs has no atomic cross-key compare-and-delete.
export async function recoverModeration({store,key,authorization,verifyAuthorization,now=Date.now}={}){
 if(!protectedWritesAllowed())return out('blocked');
 if(!authorization||typeof verifyAuthorization!=='function')return out('denied');
 try{
  const d=await diagnoseModeration(store,key);
  if(d.status==='completed')return out('completed');
  if(d.status!=='destination-missing')return out('blocked');
  const read=k=>store.getWithMetadata(k,{type:'json',consistency:'strong'});
  const ck='moderation-claims/'+createHash('sha256').update(key).digest('hex');
  const claim=await read(ck),source=await read(key);
  const c=claim.data;
  if(source.etag!==c.sourceEtag||digest(source.data)!==c.sourceHash||claim.metadata?.ajseePayloadHash!==digest(c))return out('blocked');
  const challenge=Object.freeze({keyHash:digest(key),claimEtag:claim.etag,claimHash:digest(c),operationId:c.operationId,sourceEtag:c.sourceEtag,sourceHash:c.sourceHash,destinationHash:c.destinationHash,decision:c.destinationStatus});
  const proof=await verifyAuthorization(authorization,challenge);
  if(!proof||proof.authorized!==true||proof.quiescent!==true||proof.challengeHash!==digest(challenge)||!token(proof.authorizationId)||!token(proof.actor)||!token(proof.evidenceId)||!Number.isSafeInteger(proof.expiresAt)||proof.expiresAt<=now()||typeof proof.originalModerator!=='string'||!proof.originalModerator.trim()||proof.originalModerator.length>254)return out('denied');
  const destination={...source.data,status:c.destinationStatus,moderatedAt:c.claimedAt,moderatedBy:proof.originalModerator};
  if(digest(destination)!==c.destinationHash)return out('denied');
  const stable=async()=>{
   if((await diagnoseModeration(store,key)).status!=='destination-missing')return false;
   const [cc,ss]=await Promise.all([read(ck),read(key)]);
   return cc?.etag===claim.etag&&digest(cc.data)===challenge.claimHash&&ss?.etag===source.etag&&digest(ss.data)===c.sourceHash;
  };
  if(!await stable()||proof.expiresAt<=now())return out('stale');
  // Durable, single-use authorization reservation, not a completion record.
  const auditKey='moderation-recovery-authorizations/'+digest(proof.authorizationId);
  if(await read(auditKey)!==null)return out('denied');
  const audit={version:1,challengeHash:digest(challenge),actor:proof.actor,evidenceId:proof.evidenceId,authorizationId:proof.authorizationId,at:new Date(now()).toISOString(),kind:'destination-recovery-intent'};
  const auditId=randomUUID();
  const reserved=await conditionalWrite({store,key:auditKey,data:audit,operationId:auditId,create:true});
  if(!confirmed(reserved))return out('uncertain');
  const savedAudit=await read(auditKey);
  const meta=savedAudit?.metadata;
  if(savedAudit?.etag!==reserved.etag||!meta||Object.keys(meta).length!==3||
     meta.ajseeOperationId!==auditId||meta.ajseePayloadHash!==digest(audit)||
     meta.ajseeMetadataHash!==digest({})||digest(savedAudit.data)!==digest(audit))return out('uncertain');
  if(!await stable()||proof.expiresAt<=now())return out('stale');
  const destinationKey=key.replace('comments/pending/','comments/'+c.destinationStatus+'/');
  const metadata={type:'article-comment',status:c.destinationStatus,postType:destination.postType,postId:destination.postId,language:destination.language};
  const saved=await conditionalWrite({store,key:destinationKey,data:destination,operationId:c.destinationOperationId,create:true,metadata});
  if(!confirmed(saved))return out('uncertain');
  return out((await diagnoseModeration(store,key)).status==='cleanup-pending'?'destination-restored':'uncertain');
 }catch{return out('unavailable');}
}
