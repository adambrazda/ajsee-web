// Private site-wide state, not in dist, not in the sitemap history registry.
import { getStore } from '@netlify/blobs';
import { randomUUID } from 'node:crypto';
import { conditionalWrite } from '../storage/conditional-write-candidate.js';
export const CITY_TRANSLATION_STORE='city-detail-translations-v1';
export const CITY_TRANSLATION_KEY='state';
export function createCityTranslationStore({getStoreFn=getStore}={}){
  const store=getStoreFn({name:CITY_TRANSLATION_STORE,consistency:'strong'});
  return {
    async read(){
      const entry=await store.getWithMetadata(CITY_TRANSLATION_KEY,{type:'json'});
      if(entry===null)return null;
      if(!entry||typeof entry.etag!=='string'||!entry.etag||!entry.data)throw Error('Invalid translation storage metadata');
      return {data:entry.data,etag:entry.etag};
    },
    async compareAndSet(previous,data){
      const result=await conditionalWrite({store,key:CITY_TRANSLATION_KEY,data,operationId:randomUUID(),...(previous===null?{create:true}:{previousEtag:previous?.etag})});
      // UNKNOWN must throw: false would trigger the worker's contention retry.
      if(result.status!=='COMMITTED'&&result.status!=='RECOVERED')throw Error('Uncertain translation storage write');
      return true;
    }
  };
}
