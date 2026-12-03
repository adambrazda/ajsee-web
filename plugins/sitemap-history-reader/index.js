import { getStore } from '@netlify/blobs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { HISTORY_STORE, HISTORY_KEY, HISTORY_BASELINE, validateHistory } from '../../shared/sitemap-history.js';

export async function readBaseline({ env=process.env, getStoreFn=getStore, io=fs, log=console }={}) {
  await io.rm(HISTORY_BASELINE,{force:true});
  if (!env.DEPLOY_ID || !['production','deploy-preview'].includes(env.CONTEXT)) return;
  try {
    const history=await getStoreFn({name:HISTORY_STORE,consistency:'strong'}).get(HISTORY_KEY,{type:'json'});
    if (!history) { log.info('[sitemap-history] baseline missing'); return; }
    validateHistory(history);
    await io.mkdir(path.dirname(HISTORY_BASELINE),{recursive:true});
    await io.writeFile(HISTORY_BASELINE,JSON.stringify({deployId:env.DEPLOY_ID,history}),{mode:0o600});
    log.info('[sitemap-history] baseline loaded', {total:Object.keys(history.pages).length,retired:Object.keys(history.retired||{}).length});
  } catch {
    await io.rm(HISTORY_BASELINE,{force:true});
    log.warn('[sitemap-history] baseline unavailable; registry fallback');
  }
}
export const onPreBuild = () => readBaseline();
export const onEnd = () => fs.rm(HISTORY_BASELINE,{force:true});
