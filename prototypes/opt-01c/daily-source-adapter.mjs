import {buildFullSourcePreview} from '../../scripts/build-full-source-preview.mjs';
import {rebuildDailyLocalization} from './daily-localization.mjs';

// Offline adapter: reconstruct private source evidence from the planner's inputs.
export async function prepareDailyLocalization({planned,previous,input,now,deployId,translationPolicy}){
 if(!(input.fullSms instanceof Map))throw Error('Full SMS source map required');
 const args={manifest:planned.manifest,snapshot:planned.snapshot,feeds:input.feeds,fullSms:input.fullSms,now,deployId};
 const bundle=await buildFullSourcePreview({...args,inMemory:true});
 return rebuildDailyLocalization({...args,bundle,previous,translationPolicy});
}
