import {writeConditional} from '../../prototypes/opt-01c/e34-conditional.mjs';
import {createDeployProbe} from '../../prototypes/opt-01c/e34-storage.mjs';
import {getDeployStore} from '@netlify/blobs';
import {mkdtempSync,rmSync,copyFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {tmpdir} from 'node:os';
import {gate,start} from '../../prototypes/opt-01c/e32-gate.mjs';
import {measureDay} from '../../prototypes/opt-01c/e33-measure.mjs';
import {isolatedRssUpperBound} from '../../prototypes/opt-01c/daily-isolation.mjs';

export default async function run(req,ctx){
  const access=await gate(req,ctx,start,getDeployStore);
  if(!access) return;
  const {store,day}=access;
  const began=Date.now();
  if(!(await writeConditional(store,'claim-'+day,{status:'claimed',began},{onlyIfNew:true})).modified) return;
  const result={status:'running',day,began,node:process.version,memoryMB:Number(process.env.AWS_LAMBDA_FUNCTION_MEMORY_SIZE)||null};
  const key='result-'+day;
  const stats=result.storage={};
  const probe=createDeployProbe(store,stats);
  let dir;
  try{
    dir=mkdtempSync(join(tmpdir(),'e34-'));
    await store.setJSON(key,result);
    const checkpoint=join(dir,'checkpoint.json');
    if(day>1) copyFileSync(resolve('generated/e32/day-'+(day-1)+'.json'),checkpoint);
    await probe.seed(checkpoint);
    result.seedMs=Date.now()-began;
    await store.setJSON(key,result);
    const metrics=await measureDay(day,resolve('generated/e32/start.mjs'),checkpoint,probe);
    if(!stats.staleRejected||!metrics.recovered)throw Error('recovery');
    result.preCleanupMs=Date.now()-began;
    Object.assign(result,metrics,{status:'complete'});
  }catch(error){
    result.status='failed';
    result.stage=['worker','protocol','parity','SIGKILL','recovery','conditional-write','operation-budget','object-budget','stale-swap','unexpected-swap','missing-seed','duplicate-seed','wrong-revision','uncertain-write'].includes(error.message)?error.message:'runtime';
  }finally{
    try{
      await probe.cleanup();
      result.blobsCleaned=true;
    }catch{result.blobsCleaned=false;result.status='failed';result.stage='cleanup';}
    if(dir){rmSync(dir,{recursive:true,force:true});result.cleaned=true;}
    result.totalMs=Date.now()-began;
    result.parentPeak=process.resourceUsage().maxRSS*1024;
    if(result.status==='complete'){
      result.upperBytes=isolatedRssUpperBound(result.parentPeak,[result.workerPeak]);
      result.reservePass=result.memoryMB===1024&&result.upperBytes<=0.9*1024**3;
    }
    await store.setJSON(key,result);
    console.log('E34',JSON.stringify(result));
  }
}
