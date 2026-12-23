import {createShadowReader} from './shadow-reader.mjs';

// Read-only integration boundary. No environment, SDK construction or production keys.
export function createIsolatedRuntimeReader({blobs,redis,namespace,cacheBytes}){
 if(typeof namespace!=='string'||!/^opt-01e3g-test:[a-z0-9-]{12,80}$/.test(namespace)||
    typeof blobs?.getWithMetadata!=='function'||typeof redis?.get!=='function')
  throw Error('Invalid isolated reader configuration');
 const reader=createShadowReader({
  cacheBytes,
  blobs:{async getWithMetadata(key){
   if(!/^(block|manifest)\/[a-f0-9]{64}$/.test(key))throw Error('Invalid object key');
   return blobs.getWithMetadata(namespace+'/'+key,{type:'json',consistency:'strong'});
  }},
  async readPointer(){
   const raw=await redis.get(namespace+':active');
   return typeof raw==='string'?JSON.parse(raw):raw;
  }
 });
 return Object.freeze({open:reader.open});
}
