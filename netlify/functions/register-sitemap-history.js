import { getStore } from '@netlify/blobs';
import { readFile } from 'node:fs/promises';
import { HISTORY_STORE, HISTORY_KEY, HISTORY_MANIFEST, nextHistory } from '../../shared/sitemap-history.js';

export function createHistoryRecorder({ getStoreFn = getStore, loadManifest = () => readFile(HISTORY_MANIFEST, 'utf8'), log = console } = {}) {
  return async ({ deploy } = {}) => {
    if (deploy?.context !== 'production' || !deploy.publishedAt || !deploy.id || deploy.state !== 'ready') {
      return { status: 'skipped-unpublished' };
    }
    const manifest = JSON.parse(await loadManifest());
    const store = getStoreFn({ name: HISTORY_STORE, consistency: 'strong' });
    for (let attempt = 0; attempt < 4; attempt++) {
      const entry = await store.getWithMetadata(HISTORY_KEY, { type: 'json' });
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
      const result = await store.setJSON(HISTORY_KEY, next.state, entry ? { onlyIfMatch: entry.etag } : { onlyIfNew: true });
      if (result.modified) {
        log.info('[sitemap-history] recorded', { deploy: deploy.id, ...next.counts, total: Object.keys(next.state.pages).length, retired: Object.keys(next.state.retired).length, baselineMatched: manifest.baselineDeployId === (entry?.data?.deployId || null) });
        return { status: 'recorded', ...next.counts };
      }
    }
    log.error?.('[sitemap-history] concurrent write retry exhausted',{deploy:deploy.id});
    throw Error('Sitemap history concurrent write retry exhausted');
  };
}

export default { deploySucceeded: createHistoryRecorder() };
