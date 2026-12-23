import { protectedWritesAllowed } from '../../shared/storage/protected-write-mode.js';
import { getStore } from '@netlify/blobs';
import { randomUUID } from 'node:crypto';
import { conditionalWrite } from '../../shared/storage/conditional-write-candidate.js';
import { readFile } from 'node:fs/promises';
import { ORIGIN, KEY, KEY_URL, ENDPOINT, MANIFEST, STORE, validatePages, changedUrls } from '../../shared/indexnow.js';

import { batchDigest as digest, manifestDigest as manifestHash, diagnoseIndexNow } from '../../shared/indexnow-reconciliation.js';

const STATE = 'accepted';

const knownRejection = http => [400,403,422,429].includes(http);
const LEASE_MS = 120000;
const HOUR_MS = 3600000;
const MAX_RETRY_HOURS = 24;
const verificationStatus = http => http === 200 ? 'confirmed' : http === 202 ? 'pending' : 'unknown';
// Older deployments stored retryAfter but no failure counter.
const previousFailures = state => Number.isSafeInteger(state.failureCount) && state.failureCount >= 0
  ? state.failureCount : state.retryAfter > 0 ? 1 : 0;
const acceptance = state => ({
  http: state.http ?? null,
  acceptedAt: state.acceptedAt ?? null,
  verification: verificationStatus(state.http),
  acceptedCount: Object.keys(state.pages || {}).length
});
const result = (status, count = 0, http = null) => ({ status, count, http });

export function createIndexNow({ getStoreFn = getStore, loadManifest = () => readFile(MANIFEST,'utf8'),
  fetchFn = fetch, now = Date.now, log = console } = {}) {
  return async (_request, context) => {
    // Scheduled functions are not publicly callable. Also reject manual preview runs.
    if (context?.deploy?.context !== 'production' || context.deploy.published !== true) return result('skipped-non-production');
    if (!protectedWritesAllowed()) return result('skipped-hold');
    try {
      const manifest = JSON.parse(await loadManifest());
      if (manifest.version !== 1) throw Error('Unknown manifest version');
      const current = validatePages(manifest.pages);
      const store = getStoreFn({ name: STORE, consistency: 'strong' });
      const entry = await store.getWithMetadata(STATE, { type: 'json' });
      const state = entry?.data || {};
      if (state.pages) validatePages(state.pages);
      const timestamp = now();
      const diagnostic = diagnoseIndexNow(entry,{now:timestamp,manifest});
      if (['invalid-state','baseline-mismatch'].includes(diagnostic.status)) {
        log.error('[indexnow] invalid stored state; no submission',diagnostic);
        return result('reconciliation-required');
      }
      const reason = state.leaseUntil > timestamp ? 'lease' : state.retryAfter > timestamp ? 'retry' : null;
      if (reason) {
        log.info('[indexnow] deferred', {
          reason, nextEligibleAt: new Date(reason === 'lease' ? state.leaseUntil : state.retryAfter).toISOString(),
          failureCount: previousFailures(state), deploy:context.deploy.id, ...acceptance(state)
        });
        return result('deferred');
      }
      if (Object.hasOwn(state,'pendingSubmission')) {
        log.error('[indexnow] unresolved submission; manual reconciliation required', diagnoseIndexNow(entry,{now:timestamp,manifest}));
        return result('reconciliation-required');
      }
      const urls = changedUrls(state.pages,current);
      if (!urls.length) {
        log.info('[indexnow] unchanged', { count:0, deploy:context.deploy.id, ...acceptance(state) });
        return result('unchanged');
      }
      if (urls.length > 10000) throw Error('IndexNow delta exceeds batch limit');
      const prior=state.pages || {};
      const addedCount=urls.filter(url=>!Object.hasOwn(prior,url)).length;
      const removedCount=urls.filter(url=>!Object.hasOwn(current,url)).length;
      const changedCount=urls.length-addedCount-removedCount;
      // Atomically reserve the submission; a manual run cannot race the scheduled run.
      const operationId = randomUUID();
      const lock = await conditionalWrite({store,key:STATE,data:{...state,leaseUntil:now()+LEASE_MS,pendingSubmission:{version:1,operationId,at:new Date(now()).toISOString(),deployId:context.deploy.id,batchHash:digest(urls),manifestHash:manifestHash(current),baselineHash:manifestHash(prior),count:urls.length}},operationId,...(entry?{previousEtag:entry.etag}:{create:true})});
      if (lock.status !== 'COMMITTED' && lock.status !== 'RECOVERED') {
        log.warn('[indexnow] reservation uncertain; no submission', { deploy:context.deploy.id });
        return result('reservation-uncertain');
      }
      if(!protectedWritesAllowed())return result('skipped-hold');
      let http = null, stage = 'key-verification', detail = '', acknowledged;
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
        const ownership=await store.getWithMetadata(STATE,{type:'json',consistency:'strong'});
        if(ownership?.etag!==lock.etag||ownership.data?.pendingSubmission?.operationId!==operationId||ownership.data.leaseUntil<=now()) {
          stage='submission';http=null;
          throw Error('IndexNow reservation no longer valid');
        }
        stage = 'submission';
        http = null;
        if(!protectedWritesAllowed())return result('skipped-hold');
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
        acknowledged = {
          ...(state.lastRecovery?{lastRecovery:state.lastRecovery}:{}),
          ...(state.recoveryHistory?{recoveryHistory:state.recoveryHistory}:{}),
          pages:current, acceptedAt:new Date(now()).toISOString(), http,
          verification:verificationStatus(http), failureCount:0, retryAfter:0, leaseUntil:0
        };
      } catch (error) {
        // A lost transport response or server error may follow acceptance. Keep the durable hold.
        if (stage === 'submission' && !knownRejection(http)) throw Error('IndexNow submission uncertain; reconciliation required');
        // Never advance the accepted snapshot after a known failure; retry later.
        const failureCount = Math.min(Number.MAX_SAFE_INTEGER, previousFailures(state) + 1);
        const retryHours = Math.min(MAX_RETRY_HOURS, 2 ** Math.min(failureCount - 1, 5));
        const retryAfter = now() + retryHours * HOUR_MS;
        const saved = await conditionalWrite({store,key:STATE,data:{
          ...state, leaseUntil:0, retryAfter, failureCount,
          lastFailure:{http,stage,at:new Date(now()).toISOString()}
        },operationId:randomUUID(),previousEtag:lock.etag});
        if (saved.status !== 'COMMITTED' && saved.status !== 'RECOVERED') throw Error('IndexNow retry state uncertain; reconciliation required');
        const diagnostic = {
          count:urls.length,http,stage,detail,message:error.message,failureCount,retryHours,
          retryAfter:new Date(retryAfter).toISOString(),deploy:context.deploy.id
        };
        if (failureCount >= 3) log.error('[indexnow] retry deferred', diagnostic);
        else log.warn('[indexnow] retry deferred', diagnostic);
        return result('retry',urls.length,http);
      }
        const saved = await conditionalWrite({store,key:STATE,data:acknowledged,operationId:randomUUID(),previousEtag:lock.etag});
        if (saved.status !== 'COMMITTED' && saved.status !== 'RECOVERED') throw Error('IndexNow acknowledgement uncertain; reconciliation required');
        log.info('[indexnow] accepted', { count:urls.length, addedCount, changedCount, removedCount, deploy:context.deploy.id, ...acceptance(acknowledged) });
        if (http === 202) log.warn('[indexnow] key validation pending', {
          http, acceptedAt:acknowledged.acceptedAt, action:'Check Bing Webmaster Tools; do not resend unchanged URLs'
        });
        return result('accepted',urls.length,http);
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
