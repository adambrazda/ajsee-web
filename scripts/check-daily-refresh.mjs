import { pathToFileURL } from 'node:url';
import { dailySlot, GRACE_MS, classifyPublication, readDailyPublication } from '../shared/daily-refresh-schedule.js';

export async function checkDailyRefresh({clock=Date.now,readPublication=readDailyPublication,log=console}={}){
  const now=clock(),slot=dailySlot(now);
  let publication;
  try{publication=await readPublication();}catch{throw Error('Cannot verify current published refresh evidence');}
  const result=classifyPublication(publication.status,publication.deployId,now);
  if(result.state==='complete'){
    log.info('[daily-health] fresh publication verified',result);
    if(result.coverage==='previous-release'){
      log.info('[daily-health] previous complete ordinary release covers slot; scheduled trigger not proven',
        {coverageSlot:result.coverageSlot,deployId:result.deployId,oldestObservedAt:result.oldestObservedAt});
    }else if(result.kind==='ordinary')log.info('[daily-health] ordinary deployment; scheduled trigger not proven');
    return result;
  }
  if(result.state==='degraded'){
    log.info('[daily-health] fresh critical data published',result);
    throw Error('Optional sources degraded: '+result.degradedSources.join(', '));
  }
  if(result.state!=='invalid' && now-slot<GRACE_MS){
    log.info('[daily-health] pending within grace window',{state:result.state});return {state:'pending'};
  }
  throw Error('Daily refresh health failed: '+result.state+'; inspect Netlify before manual recovery');
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{await checkDailyRefresh();}catch(error){console.error(error.message);process.exitCode=1;}
}
