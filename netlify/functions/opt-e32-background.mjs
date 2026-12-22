import {getDeployStore} from '@netlify/blobs';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,copyFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {tmpdir} from 'node:os';
import {gate,start} from '../../prototypes/opt-01c/e32-gate.mjs';
import {E22_RELEASE_DIGESTS} from '../../prototypes/opt-01c/daily-isolation.mjs';

const env={TZ:'UTC',LANG:'C.UTF-8',MALLOC_ARENA_MAX:'2',MALLOC_TRIM_THRESHOLD_:'65536',MALLOC_MMAP_THRESHOLD_:'131072'};
const flags=['--max-old-space-size=288','--max-semi-space-size=4','--expose-gc'];
const prefix='OPT-01F4E23_WORKER ';
export default async function run(req,ctx){
  const access=await gate(req,ctx,start,getDeployStore);
  if(!access) return;
  const {store}=access;
  const began=Date.now();
  if(!(await store.setJSON('claim',{status:'claimed',began},{onlyIfNew:true})).modified) return;
  const result={status:'running',firstDay:4,began,node:process.version,memoryMB:Number(process.env.AWS_LAMBDA_FUNCTION_MEMORY_SIZE)||null,days:[]};
  const save=async()=>{
    result.elapsedMs=Date.now()-began;
    result.parentPeak=process.resourceUsage().maxRSS*1024;
    result.upperBytes=result.parentPeak+Math.max(0,...result.days.map(d=>d.workerPeak));
    await store.setJSON('result',result);
  };
  let dir;
  try{
    dir=mkdtempSync(join(tmpdir(),'e32-'));
    await save();
    copyFileSync(resolve('generated/e32/day-three.json'),join(dir,'checkpoint.json'));
    for(let i=3;i<4;i++){
      const remaining=820000-(Date.now()-began);
      if(remaining<10000) throw Error('deadline');
      const child=spawnSync(process.execPath,[...flags,resolve('generated/e32/start.mjs'),'60','phase-checkpoints','4',String(i),join(dir,'checkpoint.json')],
        {env,encoding:'utf8',timeout:Math.min(remaining,480000),killSignal:'SIGKILL',maxBuffer:2**21});
      if(child.status!==0){
        result.exit=child.status;
        result.signal=child.signal;
        result.code=child.error?.code;
        result.lastPeak=Number([...String(child.stdout).matchAll(/"processPeakRssBytes":(\d+)/g)].at(-1)?.[1])||null;
        console.error('E32 worker failed',i,child.stderr?.slice(-700));
        throw Error('worker');
      }
      const lines=child.stdout.split('\n').filter(line=>line.startsWith(prefix));
      if(lines.length!==1) throw Error('protocol');
      const w=JSON.parse(lines[0].slice(prefix.length)),r=w.report;
      if(w.integrity!=='pass'||w.day!==i+1||w.cas!==i+2||w.evidenceBuilds!==3*(i+1)||w.externalCalls!==0||
        w.translationCalls!==0||r.selected!==300||r.artifactDigest!==E22_RELEASE_DIGESTS[i]||
        !Number.isSafeInteger(w.peakRssBytes)||w.peakRssBytes<=0||r.processPeakRssBytes>w.peakRssBytes) throw Error('parity');
      result.days.push({day:w.day,selected:r.selected,details:r.details,urls:r.indexedUrls,workerPeak:w.peakRssBytes,
        elapsedMs:w.elapsedMs,refreshMs:r.refreshMs,parity:true,externalCalls:w.externalCalls,translationCalls:w.translationCalls});
      await save();
    }
    result.status='complete';
  }catch(error){
    result.status='failed';
    result.stage=['worker','protocol','parity','deadline'].includes(error.message)?error.message:'runtime';
  }finally{
    if(dir){rmSync(dir,{recursive:true,force:true});result.cleaned=true;}
    await save();
    console.log('E32',JSON.stringify(result));
  }
}
