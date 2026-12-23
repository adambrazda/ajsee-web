import {createSemanticPublication} from './semantic-publication.mjs';
import {createIsolatedRuntimeReader} from './isolated-runtime-reader.mjs';
import {writeConditional} from './e34-conditional.mjs';

// Dependency-injected test boundary; no credentials or production routing.
export function createIsolatedRuntimePublication({blobs,redis,namespace,renderEvidence,validateLocalized,validateBaseline,cacheBytes}){
 if(typeof namespace!=='string'||!/^opt-01e3g-test:[a-z0-9-]{12,80}$/.test(namespace)||
 typeof blobs?.getWithMetadata!=='function'||typeof blobs?.set!=='function'||
 typeof redis?.get!=='function'||typeof redis?.eval!=='function')throw Error('Invalid isolated publication configuration');
 const scoped=key=>{
  if(!/^(block|manifest)\/[a-f0-9]{64}$/.test(key))throw Error('Invalid object key');
  return namespace+'/'+key;
 };
 const publication=createSemanticPublication({
  blobs:{
   getWithMetadata:(key)=>blobs.getWithMetadata(scoped(key),{type:'json',consistency:'strong'}),
   setJSON:(key,value,condition)=>writeConditional(blobs,scoped(key),value,condition)
  },
  redis,key:namespace+':active',renderEvidence,validateLocalized,validateBaseline
 });
 const reader=createIsolatedRuntimeReader({blobs,redis,namespace,cacheBytes});
 return Object.freeze({publication,open:reader.open});
}
