import { getStore } from '@netlify/blobs';
import { readFile } from 'node:fs/promises';
import { ORIGIN, KEY, KEY_URL, ENDPOINT, MANIFEST, STORE, validatePages, changedUrls } from '../../shared/indexnow.js';

const STATE = 'accepted';
const LEASE_MS = 120000;
const RETRY_MS = 3600000;
const result = (status, count = 0, http = null) => ({ status, count, http });

export function createIndexNow({ getStoreFn = getStore, loadManifest = () => readFile(MANIFEST,'utf8'),
  fetchFn = fetch, now = Date.now, log = console } = {}) {
  return async (_request, context) => {
    // Scheduled functions are not publicly callable. Also reject manual preview runs.
    if (context?.deploy?.context !== 'production' || context.deploy.published !== true) return result('skipped-non-production');
    try {
      const manifest = JSON.parse(await loadManifest());
      if (manifest.version !== 1) throw Error('Unknown manifest version');
      const current = validatePages(manifest.pages);
      const store = getStoreFn({ name: STORE, consistency: 'strong' });
      const entry = await store.getWithMetadata(STATE, { type: 'json' });
      const state = entry?.data || {};
      if (state.pages) validatePages(state.pages);
      if ((state.leaseUntil || 0) > now() || (state.retryAfter || 0) > now()) return result('deferred');
      const urls = changedUrls(state.pages,current);
      if (!urls.length) {
        log.info('[indexnow] unchanged', { count:0, deploy:context.deploy.id });
        return result('unchanged');
      }
      if (urls.length > 10000) throw Error('IndexNow delta exceeds batch limit');
      // Atomically reserve the submission; a manual run cannot race the scheduled run.
      const options = entry ? { onlyIfMatch: entry.etag } : { onlyIfNew: true };
      const lock = await store.setJSON(STATE,{...state,leaseUntil:now()+LEASE_MS},options);
      if (!lock.modified || !lock.etag) return result('concurrent');
      let http = null, stage = 'key-verification', detail = '';
      try {
        // Check the actual public verification file, not just its build artifact.
        const verification = await fetchFn(KEY_URL, {
          method:'GET', redirect:'manual', cache:'no-store',
          signal:AbortSignal.timeout(7000)
        });
        http = verification.status;
        const type = verification.headers.get('content-type') || '';
        if (http !== 200 || !/^text\/plain(?:;|$)/i.test(type)) {
          throw Error('Public key file unavailable or not plain text: HTTP ' + http + ' ' + type);
        }
        if ((await verification.text()).trim() !== KEY) throw Error('Public key file content mismatch');
        log.info('[indexnow] key verified', { http, deploy:context.deploy.id });
        stage = 'submission';
        http = null;
        const response = await fetchFn(ENDPOINT,{
          method:'POST', redirect:'error', signal:AbortSignal.timeout(10000),
          headers:{'Content-Type':'application/json; charset=utf-8'},
          body:JSON.stringify({host:new URL(ORIGIN).hostname,key:KEY,keyLocation:KEY_URL,urlList:urls})
        });
        http = response.status;
        if (![200,202].includes(http)) {
          // Limit external diagnostic text; never log request headers or full URL lists.
          try { detail = (await response.text()).replace(/[\x00-\x1f\x7f]/g,' ').slice(0,600); } catch {}
          throw Error('IndexNow HTTP ' + http);
        }
        const saved = await store.setJSON(STATE,{pages:current,acceptedAt:new Date(now()).toISOString(),http},{onlyIfMatch:lock.etag});
        if (!saved.modified) throw Error('IndexNow state write conflict');
        log.info('[indexnow] accepted', { count:urls.length,http,deploy:context.deploy.id });
        return result('accepted',urls.length,http);
      } catch (error) {
        // Never advance the accepted snapshot after failure; retry later.
        await store.setJSON(STATE,{...state,leaseUntil:0,retryAfter:now()+RETRY_MS},{onlyIfMatch:lock.etag});
        log.warn('[indexnow] retry deferred', { count:urls.length,http,stage,detail,message:error.message });
        return result('retry',urls.length,http);
      }
    } catch (error) {
      log.error('[indexnow] failed',error.message);
      return result('error');
    }
  };
}
const run = createIndexNow();
export default async (request,context) => {
  const outcome = await run(request,context);
  return new Response(JSON.stringify(outcome),{headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
};
export const config = { schedule: '*/15 * * * *' };
