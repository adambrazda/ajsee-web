import { getStore } from '@netlify/blobs';
import {createApplicationRateLimiter} from '../../shared/application-rate-limit.js';
import { readFile } from 'node:fs/promises';
import { HISTORY_STORE, HISTORY_KEY, HISTORY_MANIFEST } from '../../shared/sitemap-history.js';
import { CANDIDATE_XML, candidateMatches } from '../../shared/sitemap-candidate.js';

function deadline(promise, ms=2000) {
  let timer;
  return Promise.race([promise,new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(Error('History read timed out')),ms);
  })]).finally(()=>clearTimeout(timer));
}

// Diagnostic endpoint only; /sitemap.xml stays static during this stage.
// Preview never reads live Blobs. Production selects the candidate only when
// the immutable build artifact exactly matches the committed production state.
export function createCandidateHandler({
  read=path=>readFile(path,'utf8'), getStoreFn=getStore, log=console,
  rateLimiter=createApplicationRateLimiter()
}={}) {
  return async (request,context={})=>{
    const headers={'Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store',
      'X-Robots-Tag':'noindex, nofollow','Content-Type':'application/xml; charset=utf-8'};
    const reply=(body,status,mode)=>new Response(request.method==='HEAD'?null:body,{
      status,headers:{...headers,'X-AJSEE-Sitemap-Mode':mode,...(mode==='verified-candidate'?{'Netlify-CDN-Cache-Control':'public, max-age=60, durable'}:{})}
    });
    if (!['GET','HEAD'].includes(request.method)) return new Response(null,{status:405,headers:{...headers,Allow:'GET, HEAD'}});
    try {
      const admission=await rateLimiter({scope:'sitemapCandidate',ip:context.ip,origin:new URL(request.url).origin});
      if(admission?.allowed===false)return new Response(null,{status:429,headers:{...headers,'Retry-After':String(admission.retryAfter)}});
      if(admission?.allowed!==true)throw Error('Invalid admission');
    } catch { return reply(null,503,'rate-limiter-unavailable'); }
    let fallback;
    try { fallback=await read('dist/sitemap.xml'); }
    catch { return reply(null,503,'unavailable'); }
    const deploy=context.deploy;
    let fallbackMode='registry';
    try {
      const manifest=JSON.parse(await read(HISTORY_MANIFEST));
      if(manifest.activation) fallbackMode=manifest.activation.mode==='history'?'unverified-static':manifest.activation.mode;
      if (!deploy?.id || manifest.deployId!==deploy.id || !manifest.baselineDeployId) return reply(fallback,200,fallbackMode);
      if (deploy.context==='deploy-preview') return reply(await read(CANDIDATE_XML),200,'preview-candidate');
      if (deploy.context!=='production' || deploy.published!==true) return reply(fallback,200,'registry');
      const state=await deadline(getStoreFn({name:HISTORY_STORE,consistency:'strong'}).get(HISTORY_KEY,{type:'json'}));
      if (candidateMatches(manifest,state,deploy.id)) return reply(await read(CANDIDATE_XML),200,'verified-candidate');
      log.warn?.('[sitemap-candidate] committed history differs; registry fallback',{deploy:deploy.id});
    } catch { log.warn?.('[sitemap-candidate] verification unavailable; registry fallback'); }
    return reply(fallback,200,fallbackMode);
  };
}
export default createCandidateHandler();

// Public diagnostic admission is enforced in the handler, not a platform rule.
export const config={};
