import { getStore } from '@netlify/blobs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { HISTORY_STORE, HISTORY_KEY, HISTORY_BASELINE, validateHistory } from '../../shared/sitemap-history.js';
import { readPublishedDeploy } from '../../shared/published-deploy.js';

export async function readBaseline({ env=process.env, getStoreFn=getStore, io=fs, log=console, readPublished=readPublishedDeploy }={}) {
  await io.rm(HISTORY_BASELINE,{force:true});
  if (!env.DEPLOY_ID || !['production','deploy-preview'].includes(env.CONTEXT)) return;
  try {
    const before=await Promise.resolve().then(()=>readPublished()).catch(()=>null);
    const history=await getStoreFn({name:HISTORY_STORE,consistency:'strong'}).get(HISTORY_KEY,{type:'json'});
    if (!history) { log.warn('[sitemap-history] baseline missing; registry fallback'); return; }
    validateHistory(history);
    const after=await Promise.resolve().then(()=>readPublished()).catch(()=>null);
    const verified=!!before && before===after && history.deployId===after;
    await io.mkdir(path.dirname(HISTORY_BASELINE),{recursive:true});
    await io.writeFile(HISTORY_BASELINE,JSON.stringify({deployId:env.DEPLOY_ID,publishedDeployId:verified?after:null,history}),{mode:0o600});
    if(verified) log.info('[sitemap-history] verified baseline loaded', {publishedDeployId:after,total:Object.keys(history.pages).length,retired:Object.keys(history.retired||{}).length});
    else log.warn('[sitemap-history] published baseline mismatch; date floor only',{before,after,stored:history.deployId});
  } catch {
    await io.rm(HISTORY_BASELINE,{force:true});
    log.warn('[sitemap-history] published identity or baseline unavailable; registry fallback');
  }
}
