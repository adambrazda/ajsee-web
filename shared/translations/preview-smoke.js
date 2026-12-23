import { protectedWritesAllowed } from '../storage/protected-write-mode.js';
import {randomUUID} from 'node:crypto';
import {conditionalWrite} from '../storage/conditional-write-candidate.js';
// Operator-only one-time preview smoke. No recovery, automatic seed or retry.
import { getStore } from '@netlify/blobs';
import { createAzureF0Translator } from './azure-f0.js';
import { createFreeQuotaReservation, newFreeQuotaLedger } from './free-quota.js';
import { createFreeQuotaStore, FREE_QUOTA_STORE, FREE_QUOTA_KEY } from './free-quota-store.js';
export const SMOKE_CONFIRMATION='exclusive-resource-prior-usage-at-most-1000';
export const SMOKE_HEADER='x-ajsee-translation-smoke';
export const SMOKE_TEXT='Objevte nezapomenutelné kulturní zážitky s AJSEE.';
export const SMOKE_CLAIM='operator-smoke-v1';
const SEED=1000;
export async function runPreviewSmoke({verifyFreeResource,subscriptionId,fetchImpl,getStoreFn=getStore,clock=()=>new Date()}){
 let translationCalls=0, reserved=false;
 if(!protectedWritesAllowed())return {status:'blocked',translationCalls,reserved};
 try{
  const translator=createAzureF0Translator({
   verifyFreeResource,
   reserveFreeCharacters:async ({characters})=>{
    if(characters!==SMOKE_TEXT.length)return false;
    const raw=getStoreFn({name:FREE_QUOTA_STORE,consistency:'strong'});
    const store=createFreeQuotaStore({getStoreFn:()=>raw});
    if(await store.read()!==null)return false;
    // Independent durable claim: never repeat even on ambiguous write or lost response.
    const claim=await conditionalWrite({store:raw,key:SMOKE_CLAIM,data:{version:1,kind:'operator-smoke'},operationId:randomUUID(),create:true});
    if(!['COMMITTED','RECOVERED'].includes(claim.status))return false;
    const seed=await conditionalWrite({store:raw,key:FREE_QUOTA_KEY,data:newFreeQuotaLedger({subscriptionId,initialCharacters:SEED,now:clock()}),operationId:randomUUID(),create:true});
    if(!['COMMITTED','RECOVERED'].includes(seed.status))return false;
    reserved=await createFreeQuotaReservation({subscriptionId,store,clock})({characters});
    return reserved;
   },
   fetchImpl:(url,init)=>{translationCalls++;return fetchImpl(url,init);}
  });
  const translated=await translator.translate({sourceLanguage:'cs',targetLanguage:'en',sourceText:SMOKE_TEXT});
  return {status:200,body:{ok:true,sku:'F0',sourceLanguage:'cs',targetLanguage:'en',sourceText:SMOKE_TEXT,translated,priorUsageReserve:SEED,charactersReserved:SMOKE_TEXT.length,translationCalls,translationEnabled:false}};
 }catch{
  return {status:503,body:{ok:false,error:'smoke-unavailable-or-already-claimed',charactersReserved:reserved?SMOKE_TEXT.length:0,translationCalls,translationEnabled:false}};
 }
}
