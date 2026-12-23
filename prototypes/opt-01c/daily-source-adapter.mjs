import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildFullSourcePreview} from '../../scripts/build-full-source-preview.mjs';
import {rebuildDailyLocalization} from './daily-localization.mjs';

// Offline adapter: reconstruct private source evidence from the planner's inputs.
export async function prepareDailyLocalization({planned,previous,input,now,deployId,translationPolicy}){
 if(!(input.fullSms instanceof Map))throw Error('Full SMS source map required');
 const args={manifest:planned.manifest,snapshot:planned.snapshot,feeds:input.feeds,fullSms:input.fullSms,now,deployId};
 const dir=await mkdtemp(join(tmpdir(),'opt-daily-source-'));
 try{
  await buildFullSourcePreview({...args,dir});
  const bundle=JSON.parse(await readFile(join(dir,'sources.json'),'utf8'));
  return rebuildDailyLocalization({...args,bundle,previous,translationPolicy});
 }finally{await rm(dir,{recursive:true,force:true});}
}
