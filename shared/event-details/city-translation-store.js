// Private site-wide state, not in dist, not in the sitemap history registry.
import { getStore } from '@netlify/blobs';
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
      const result=await store.setJSON(CITY_TRANSLATION_KEY,data,previous?{onlyIfMatch:previous.etag}:{onlyIfNew:true});
      if(typeof result?.modified!=='boolean')throw Error('Uncertain translation storage write');
      return result.modified;
    }
  };
}
