import {spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {E22_RELEASE_DIGESTS} from './daily-isolation.mjs';

export const workerEnv={TZ:'UTC',LANG:'C.UTF-8',MALLOC_ARENA_MAX:'2',MALLOC_TRIM_THRESHOLD_:'65536',MALLOC_MMAP_THRESHOLD_:'131072'};
export const workerFlags=['--max-old-space-size=288','--max-semi-space-size=4','--expose-gc'];
const prefix='OPT-01F4E23_WORKER ';
const progress='OPT-01F4E20_PHASE ';

export function verifyDay(w,day){
  const r=w?.report;
  if(!Number.isInteger(day)||day<1||day>4||w?.integrity!=='pass'||w.day!==day||
    w.cas!==day+1||w.evidenceBuilds!==3*day||w.externalCalls!==0||w.translationCalls!==0||
    r?.selected!==300||r.artifactDigest!==E22_RELEASE_DIGESTS[day-1]||
    !Number.isSafeInteger(w.peakRssBytes)||w.peakRssBytes<=0||
    !Number.isSafeInteger(r.processPeakRssBytes)||r.processPeakRssBytes<=0||r.processPeakRssBytes>w.peakRssBytes)
    throw Error('parity');
  return {day,selected:r.selected,details:r.details,urls:r.indexedUrls,workerPeak:w.peakRssBytes,
    elapsedMs:w.elapsedMs,refreshMs:r.refreshMs,parity:true,externalCalls:w.externalCalls,translationCalls:w.translationCalls};
}

// Poll the Linux child while it runs. Keep worker phase reports as a separate
// fallback for runtimes that restrict /proc. Neither replaces OS high-water marks.
export async function measureDay(day,entry,checkpoint,probe=null){
  const child=spawn(process.execPath,[...workerFlags,entry,'60','phase-checkpoints','4',String(day-1),checkpoint,...(probe?['deploy-probe']:[])],
    {env:workerEnv,timeout:680000,killSignal:'SIGKILL',stdio:['ignore','pipe','ignore',...(probe?['ipc']:[])]});
  let verified=false,failure;
  const inflight=new Set();
  if(probe)child.on('message',message=>{
    const task=probe.handle(message).then(result=>{
      if(child.connected) child.send({id:message.id,result},()=>{});
    }).catch(error=>{
      failure=error;
      if(child.connected) child.send({id:message.id,failed:true},()=>{});
    }).finally(()=>inflight.delete(task));
    inflight.add(task);
  });
  const sampled={intervalMs:250,samples:0,peakBytes:0,phaseSamples:0,phasePeakBytes:0};
  function sample(){
    try{
      const status=readFileSync('/proc/'+child.pid+'/status','utf8');
      const rss=Number(/^VmRSS:\s+(\d+)\s+kB$/m.exec(status)?.[1])*1024;
      if(rss>0){
        sampled.samples++;
        sampled.peakBytes=Math.max(sampled.peakBytes,process.memoryUsage.rss()+rss);
      }
    }catch{ /* Process exited or procfs unavailable. */ }
  }
  const timer=setInterval(sample,sampled.intervalMs);
  let report,invalid=false;
  const lines=createInterface({input:child.stdout,crlfDelay:Infinity});
  lines.on('line',line=>{
    try{
      if(line==='E34_VERIFIED lost-ack-recovered duplicate-skipped incompatible-restore-rejected')verified=true;
      if(line.startsWith(prefix)){
        if(report) invalid=true;
        report=JSON.parse(line.slice(prefix.length));
      }else if(line.startsWith(progress)){
        const {rssBytes}=JSON.parse(line.slice(progress.length));
        if(Number.isSafeInteger(rssBytes)&&rssBytes>0){
          sampled.phaseSamples++;
          sampled.phasePeakBytes=Math.max(sampled.phasePeakBytes,process.memoryUsage.rss()+rssBytes);
        }
      }
    }catch{invalid=true;}
  });
  try{
    await new Promise((resolve,reject)=>{
      child.once('error',reject);
      child.once('close',(code,signal)=>code===0?resolve():reject(Error(signal||'worker')));
    });
    if(probe&&!verified)throw Error('recovery');
    if(invalid||!report) throw Error('protocol');
    return {...verifyDay(report,day),sampled,...(probe?{recovered:true,unsafeRestoreRejected:true,refreshIO:report.report.refreshIO}:{})};
  }catch(error){
    throw failure||error;
  }finally{
    clearInterval(timer);
    await Promise.allSettled([...inflight]);
    lines.close();
  }
}
