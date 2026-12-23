import { protectedWritesAllowed } from '../../shared/storage/protected-write-mode.js';
import { legacySchedulerAllowed } from '../../shared/storage/legacy-catalog-capability.js';
import { randomBytes } from 'node:crypto';
import { getStore } from '@netlify/blobs';
import { conditionalWrite, writeLegacySchedulerClaim } from '../../shared/storage/conditional-write-candidate.js';
import { validDeployId } from '../../shared/published-deploy.js';
import { validateHook, validRunId } from '../../shared/daily-refresh.js';
import { dailySlot, classifyPublication, readDailyPublication } from '../../shared/daily-refresh-schedule.js';

export function createDailyScheduler({
  enabled=()=>process.env.AJSEE_NETLIFY_DAILY_BUILD_ENABLED==='true',
  getHook=()=>process.env.NETLIFY_BUILD_HOOK,
  getStoreFn=getStore, fetchFn=fetch, clock=Date.now, newRunId=()=>randomBytes(16).toString('hex'),
  readPublication=()=>readDailyPublication({fetchFn:(url,opts)=>fetchFn(url,{...opts,signal:AbortSignal.any([opts.signal,AbortSignal.timeout(2500)])})}),
  log=console
}={}) {
  return async (_request,context)=>{
    const deploy=context?.deploy;
    if(deploy?.context!=='production'||deploy.published!==true||!validDeployId(deploy.id)) {
      log.info('[daily-scheduler] ignored nonpublished context');return;
    }
    if(!protectedWritesAllowed()&&!legacySchedulerAllowed(deploy)){log.info('[daily-scheduler] protected writes held');return;}
    if(!enabled()){log.info('[daily-scheduler] disabled');return;}
    const hook=validateHook(getHook());
    const now=clock(),slot=dailySlot(now);
    let publication;
    try{publication=await readPublication();}catch{throw Error('Daily scheduler could not verify current production; no hook submitted');}
    if(publication.deployId!==deploy.id)throw Error('Daily scheduler invoked on superseded deployment; no hook submitted');
    const result=classifyPublication(publication.status,publication.deployId,now);
    if(result.state==='invalid')throw Error('Daily scheduler invalid refresh evidence; no hook submitted');
    if(['complete','degraded'].includes(result.state)){
      const decision = result.coverage==='previous-release'
        ? '[daily-scheduler] skip: complete previous release covers slot; no hook submitted'
        : '[daily-scheduler] already refreshed';
      log.info(decision,{slot:new Date(slot).toISOString(),...result});return;
    }
    const runId=newRunId();
    if(!validRunId(runId))throw Error('Invalid scheduler correlation ID');
    const store=getStoreFn({name:'daily-production-refresh-v1',consistency:'strong'});
    const prior=await store.getWithMetadata('latest',{type:'json'});
    if(prior && (typeof prior.etag!=='string'||!prior.etag.trim()||!Number.isSafeInteger(prior.data?.slot)||dailySlot(prior.data.slot)!==prior.data.slot))throw Error('Invalid daily scheduler claim');
    if(prior && prior.data.slot>=slot){log.info('[daily-scheduler] slot already claimed',{slot:new Date(slot).toISOString()});return;}
    const data={slot,runId,claimedAt:new Date(now).toISOString()};
    const condition=prior?{previousEtag:prior.etag}:{create:true};
    const claim=protectedWritesAllowed()
      ? await conditionalWrite({store,key:'latest',data,operationId:runId,...condition})
      : await writeLegacySchedulerClaim({deploy,getStoreFn,data,...condition});
    if(claim.status!=='COMMITTED'&&claim.status!=='RECOVERED'){
      log.info('[daily-scheduler] uncertain or concurrent slot claim; no hook submitted');return;
    }
    log.info('[daily-scheduler] slot claimed',{slot:new Date(slot).toISOString(),runId});
    if(!protectedWritesAllowed()&&!legacySchedulerAllowed(deploy))return;
    let response;
    try{
      response=await fetchFn(hook+'?trigger_branch=main',{method:'POST',redirect:'error',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({ajseeRunId:runId}),signal:AbortSignal.timeout(8000)});
    }catch{throw Error('Daily scheduler hook failed or ambiguous; claim retained, inspect Netlify before manual recovery');}
    if(!response.ok)throw Error('Daily scheduler hook rejected (HTTP '+response.status+'); claim retained');
    log.info('[daily-scheduler] hook accepted; publication not yet verified',{slot:new Date(slot).toISOString(),runId});
  };
}
export default createDailyScheduler();
export const config={schedule:'37 3 * * *'};
