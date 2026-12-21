import {validateHistoryTransition} from './semantic-history.mjs';
import {createChunkedPublication} from './chunked.mjs';
// Isolated activation boundary. Renderer and policy checks are trusted dependencies.
export function createSemanticPublication({blobs,redis,key,renderEvidence,validateLocalized,validateBaseline}){
 for(const fn of [renderEvidence,validateLocalized,validateBaseline])if(typeof fn!=='function')throw Error('Mandatory semantic dependencies');
 const publication=createChunkedPublication({blobs,redis,key,compressDependentPages:true,validateSEO:async(next,previous)=>{
  if(!previous)return await validateBaseline(next.files)===true;
  const evidence=await renderEvidence(structuredClone(next.files),structuredClone(previous.files));
  validateHistoryTransition(previous.files,next.files,evidence);
  return await validateLocalized(structuredClone(next.files),structuredClone(previous.files),evidence)===true;
 }});
 // No raw backward rollback: restoration must be a new, validated forward release.
 return Object.freeze({pointer:publication.pointer,read:publication.read,readVerified:publication.readVerified,stage:publication.stage,activate:publication.activate});
}
