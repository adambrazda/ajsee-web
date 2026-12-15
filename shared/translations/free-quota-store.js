import { getStore } from '@netlify/blobs';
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
   if(!previous||typeof previous.etag!=='string'||!previous.etag)throw Error('Missing existing quota ledger');
   const result=await store.setJSON(FREE_QUOTA_KEY,data,{onlyIfMatch:previous.etag});
   if(typeof result?.modified!=='boolean')throw Error('Uncertain free quota write');
   return result.modified;
  }
 };
}
