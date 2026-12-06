import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { readPublishedDeploy } from '../shared/published-deploy.js';
import { acceptsRefresh, validRunId } from '../shared/daily-refresh.js';

const ORIGIN = 'https://ajsee.cz';
export function validateHook(value){
  // No query/fragment/userinfo, no alternate host, no redirects.
  if(typeof value !== 'string' || !/^https:\/\/api\.netlify\.com\/build_hooks\/[a-f0-9]{24}$/.test(value))
    throw Error('NETLIFY_BUILD_HOOK is missing or invalid');
  return value;
}
export async function triggerDailyRefresh({hook, fetchFn=fetch, readPublished=()=>readPublishedDeploy({fetchFn}),
  clock=Date.now, pause=sleep, runId=randomBytes(16).toString('hex'), attempts=30, intervalMs=30000, log=console}={}){
  validateHook(hook);
  if(!validRunId(runId)) throw Error('Invalid correlation ID');
  const startedAt=clock();
  // One POST only: retrying an ambiguous network error could enqueue two builds.
  let response;
  try {
    response=await fetchFn(hook+'?trigger_branch=main',{method:'POST',redirect:'error',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({ajseeRunId:runId}),signal:AbortSignal.timeout(15000)});
  } catch { throw Error('Build hook request failed or was ambiguous; inspect Netlify before retrying'); }
  if(!response.ok) throw Error('Build hook rejected request (HTTP '+response.status+')');
  log.info('[daily-refresh] hook accepted; verifying actual production publication');
  for(let i=0;i<attempts;i++){
    await pause(intervalMs);
    try {
      const before=await readPublished();
      const r=await fetchFn(ORIGIN+'/data/refresh-status.json?deploy='+encodeURIComponent(before),{
        redirect:'error',cache:'no-store',headers:{Accept:'application/json','Cache-Control':'no-cache'},signal:AbortSignal.timeout(8000)});
      if(!r.ok || !/^application\/json\b/i.test(r.headers.get('content-type')||'')) continue;
      const status=await r.json();
      const after=await readPublished();
      if(before===after && acceptsRefresh(status,{deployId:after,runId,startedAt,now:clock()})){
        // The separately scheduled sitemap health workflow remains independent.
        log.info('[daily-refresh] fresh production deploy verified: '+after);
        return after;
      }
    } catch { /* bounded polling; errors never print the secret URL */ }
  }
  throw Error('Daily refresh not verified before deadline; inspect Netlify deploys and source logs');
}
if(process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href){
  try { await triggerDailyRefresh({hook:process.env.NETLIFY_BUILD_HOOK}); }
  catch(error){console.error(error.message);process.exitCode=1;}
}
