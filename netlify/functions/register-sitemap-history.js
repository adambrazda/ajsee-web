import { protectedWritesAllowed } from '../../shared/storage/protected-write-mode.js';
import { legacyHistoryAllowed } from '../../shared/storage/legacy-catalog-capability.js';
import { getStore } from '@netlify/blobs';
import { randomUUID } from 'node:crypto';
import { conditionalWrite, writeLegacySitemapHistory } from '../../shared/storage/conditional-write-candidate.js';
import { readFile } from 'node:fs/promises';
import { HISTORY_STORE, HISTORY_KEY, HISTORY_MANIFEST, nextHistory } from '../../shared/sitemap-history.js';

// Diagnostics compare the active URL sets actually committed to storage.
// Returned URLs are included in addedToSitemap; these are not the projection
// counters, which can compare against retained history.
const LOG_SAMPLE_LIMIT = 20;
export function summarizePublishedDelta(previous, current) {
  const prior = previous?.pages || {};
  const next = current.pages;
  const summarize = urls => ({count:urls.length, urls:urls.sort().slice(0,LOG_SAMPLE_LIMIT),
    omitted:Math.max(0,urls.length-LOG_SAMPLE_LIMIT)});
  if (!previous) return { initial:true, total:Object.keys(next).length };
  return {
    initial:false,
    changedContent:summarize(Object.keys(next).filter(url=>Object.hasOwn(prior,url)&&prior[url].hash!==next[url].hash)),
    changedDateOnly:summarize(Object.keys(next).filter(url=>Object.hasOwn(prior,url)&&prior[url].hash===next[url].hash&&prior[url].date!==next[url].date)),
    addedToSitemap:summarize(Object.keys(next).filter(url=>!Object.hasOwn(prior,url))),
    removedFromSitemap:summarize(Object.keys(prior).filter(url=>!Object.hasOwn(next,url)))
  };
}

export function createHistoryRecorder({ getStoreFn = getStore, loadManifest = () => readFile(HISTORY_MANIFEST, 'utf8'), log = console } = {}) {
  return async ({ deploy } = {}) => {
    if (deploy?.context !== 'production' || !deploy.publishedAt || !deploy.id || deploy.state !== 'ready') {
      return { status: 'skipped-unpublished' };
    }
    if (!protectedWritesAllowed() && !legacyHistoryAllowed(deploy)) return {status:'skipped-hold'};
    const manifest = JSON.parse(await loadManifest());
    if(manifest.cityRegistry&&manifest.activation?.mode!=='history')throw Error('Automatic registry recording requires verified publication activation');
    const store = getStoreFn({ name: HISTORY_STORE, consistency: 'strong' });
    let seen;
    for (let attempt = 0; attempt < 4; attempt++) {
      const entry = await store.getWithMetadata(HISTORY_KEY, { type: 'json' });
      // Retry only when another deployment moved the history, not during an outage.
      const tag = entry?.etag ?? null;
      if (attempt > 0 && tag === seen) break;
      seen = tag;
      let next;
      try {
        next = nextHistory(entry?.data ?? null, manifest, deploy);
      } catch (error) {
        log.error?.('[sitemap-history] recorder rejected publication', { deploy:deploy.id, baseline:manifest.baselineDeployId||null, stored:entry?.data?.deployId||null, reason:error.message });
        throw error;
      }
      if (!next) return { status: 'unchanged-deploy' };
      if (['live-floor','emergency'].includes(manifest.activation?.mode)) log.warn?.('[sitemap-history] published degraded fallback',{deploy:deploy.id,mode:manifest.activation.mode});
      if (manifest.baselineDeployId !== (entry?.data?.deployId || null)) {
        log.warn?.('[sitemap-history] shadow baseline mismatch', {deploy:deploy.id, baseline:manifest.baselineDeployId||null, stored:entry?.data?.deployId||null});
      }
      const condition=entry ? {previousEtag:entry.etag} : {create:true};
      const operationId=randomUUID();
      const result=protectedWritesAllowed()
        ? await conditionalWrite({store,key:HISTORY_KEY,data:next.state,operationId,...condition})
        : await writeLegacySitemapHistory({deploy,getStoreFn,manifest,previous:entry?.data??null,operationId,...condition});
      if (result.status === 'COMMITTED' || result.status === 'RECOVERED') {
        log.info('[sitemap-history] recorded', { deploy: deploy.id, ...next.counts, total: Object.keys(next.state.pages).length, retired: Object.keys(next.state.retired).length, baselineMatched: manifest.baselineDeployId === (entry?.data?.deployId || null) });
        log.info('[sitemap-history] published delta', {deploy:deploy.id, ...summarizePublishedDelta(entry?.data ?? null,next.state)});
        return { status: 'recorded', ...next.counts };
      }
    }
    log.error?.('[sitemap-history] uncertain write; retries stopped',{deploy:deploy.id});
    throw Error('Sitemap history uncertain write');
  };
}

export default { deploySucceeded: createHistoryRecorder() };
