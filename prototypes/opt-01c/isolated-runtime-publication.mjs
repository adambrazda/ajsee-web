import {createSemanticPublication} from './semantic-publication.mjs';
import {createIsolatedRuntimeReader} from './isolated-runtime-reader.mjs';
import {createDailyCatalogPipeline} from './daily-catalog-pipeline.mjs';
import {writeConditional} from './e34-conditional.mjs';

// Dependency-injected test boundary; no credentials or production routing.
function scopedStorage({blobs,redis,namespace}){
 if(typeof namespace!=='string'||!/^opt-01e3g-test:[a-z0-9-]{12,80}$/.test(namespace)||
 typeof blobs?.getWithMetadata!=='function'||typeof blobs?.set!=='function'||
 typeof redis?.get!=='function'||typeof redis?.eval!=='function')throw Error('Invalid isolated publication configuration');
 const scoped=key=>{
  if(!/^(block|manifest)\/[a-f0-9]{64}$/.test(key))throw Error('Invalid object key');
  return namespace+'/'+key;
 };
 return {
  blobs:{
   getWithMetadata:(key)=>blobs.getWithMetadata(scoped(key),{type:'json',consistency:'strong'}),
   setJSON:(key,value,condition)=>writeConditional(blobs,scoped(key),value,condition)
  },
  redis,key:namespace+':active'
 };
}
export function createIsolatedRuntimePublication({blobs,redis,namespace,renderEvidence,validateLocalized,validateBaseline,cacheBytes}){
 const publication=createSemanticPublication({...scopedStorage({blobs,redis,namespace}),renderEvidence,validateLocalized,validateBaseline});
 const reader=createIsolatedRuntimeReader({blobs,redis,namespace,cacheBytes});
 return Object.freeze({publication,open:reader.open});
}

// Compose the actual monotonic daily pipeline, not the older version-2 coordinator.
export function createIsolatedDailyRuntime({blobs,redis,namespace,cacheBytes,...dependencies}){
 const storage=scopedStorage({blobs,redis,namespace});
 const pipeline=createDailyCatalogPipeline({...dependencies,storage});
 const reader=createIsolatedRuntimeReader({blobs,redis,namespace,cacheBytes});
 return Object.freeze({refresh:pipeline.refresh,inspect:pipeline.inspect,restore:pipeline.restore,open:reader.open});
}
