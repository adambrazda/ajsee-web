import {validateHistoryTransition} from './semantic-history.mjs';
import {createChunkedPublication} from './chunked.mjs';
import {DEFAULT_VERIFICATION_CACHE} from './verification-cache.mjs';
import {setImmediate as yieldTurn} from 'node:timers/promises';
// Isolated activation boundary. Renderer and policy checks are trusted dependencies.
export function createSemanticPublication({blobs,redis,key,renderEvidence,validateLocalized,validateBaseline,onProgress}){
 for(const fn of [renderEvidence,validateLocalized,validateBaseline])if(typeof fn!=='function')throw Error('Mandatory semantic dependencies');
 if(onProgress!==undefined&&typeof onProgress!=='function')throw Error('Invalid progress observer');
 const publication=createChunkedPublication({blobs,redis,key,compressDependentPages:true,verificationCacheBytes:DEFAULT_VERIFICATION_CACHE,streamStageVerification:true,validateSEO:async(next,previous)=>{
  if(!previous)return await validateBaseline(next.files)===true;
  // Strong-read verification has finished; its cache and parsing workspace
  // are no longer needed by the renderer.
  await yieldTurn();onProgress?.({phase:'activation-inputs-verified',processed:1});
  const evidence=await renderEvidence({...next.files},{...previous.files});
  validateHistoryTransition(previous.files,next.files,evidence);
  await yieldTurn();onProgress?.({phase:'activation-history-verified',processed:1});
  return await validateLocalized({...next.files},{...previous.files},evidence)===true;
 }});
 // No raw backward rollback: restoration must be a new, validated forward release.
 return Object.freeze({pointer:publication.pointer,readLedger:publication.readLedger,read:publication.read,readVerified:publication.readVerified,stage:publication.stage,activate:publication.activate});
}
