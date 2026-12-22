import { getStore } from '@netlify/blobs';
import { randomUUID } from 'node:crypto';
import { conditionalWrite } from '../storage/conditional-write-candidate.js';
// Site-wide fixed key across deploy contexts and engine versions. Do not
// rotate this name or create a missing ledger from a request.
export const FREE_QUOTA_STORE='azure-f0-quota-v1';
export const FREE_QUOTA_KEY='subscription-ledger';
export function createFreeQuotaStore({getStoreFn=getStore}={}){
 const store=getStoreFn({name:FREE_QUOTA_STORE,consistency:'strong'});
 return {
  async read(){
   const entry=await store.getWithMetadata(FREE_QUOTA_KEY,{type:'json'});
   if(entry===null)return null;
   if(!entry||typeof entry.etag!=='string'||!entry.etag||!entry.data)throw Error('Invalid free quota storage metadata');
   return {data:entry.data,etag:entry.etag};
  },
  async compareAndSet(previous,data){
   if(!previous||typeof previous.etag!=='string'||!previous.etag.trim())throw Error('Missing existing quota ledger');
   const result=await conditionalWrite({store,key:FREE_QUOTA_KEY,data,operationId:randomUUID(),previousEtag:previous.etag});
   // Unknown is not a proven conflict. Never let the reservation loop retry it.
   if(result.status!=='COMMITTED'&&result.status!=='RECOVERED')throw Error('Uncertain free quota write');
   return true;
  }
 };
}
