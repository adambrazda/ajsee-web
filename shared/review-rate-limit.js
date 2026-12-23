import {writeReviewRateCounter} from './storage/conditional-write-candidate.js';
import { createHmac, randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { getStore } from '@netlify/blobs';

export const RATE_STORE = 'review-engagement-rate-v1';
export const WINDOW_MS = 60_000;
export const WINDOW_LIMIT = 60;
export const RETENTION_MS = 3_600_000;

export function rateStoreName(scope) {
  const match = /^review-engagement-v1(-preview-\d+|-agent-[a-z0-9-]{1,48})?$/.exec(scope);
  if (!match) throw Error('invalid-rate-scope');
  return RATE_STORE + (match[1] || '');
}

export function createReviewRateLimiter({
  getStoreFn = getStore, env = process.env, now = Date.now
} = {}) {
  return async ({ scope, ip }) => {
    const secret = env.REVIEW_ENGAGEMENT_SALT || '';
    if (secret.length < 32 || typeof ip !== 'string' || !isIP(ip)) {
      throw Error('rate-configuration-unavailable');
    }
    const timestamp = now();
    const bucket = Math.floor(timestamp / WINDOW_MS);
    const retryAfter = Math.max(1, Math.ceil(((bucket + 1) * WINDOW_MS - timestamp) / 1000));
    const hash = createHmac('sha256', secret)
      .update('review-rate-v1:' + scope + ':' + bucket + ':' + ip).digest('hex');
    const key = 'minute/' + bucket + '/' + hash;
    const store = getStoreFn({ name: rateStoreName(scope), consistency: 'strong' });
    // Conditional writes avoid lost increments when functions run concurrently.
    let seen;
    for (let attempt = 0; attempt < 8; attempt++) {
      const current = await store.getWithMetadata(key, { type: 'json' });
      const count = current?.data?.count ?? 0;
      if (!Number.isSafeInteger(count) || count < 0 || (current && !current.etag)) {
        throw Error('invalid-rate-counter');
      }
      if (count >= WINDOW_LIMIT) return { allowed: false, retryAfter };
      // Retry only when another request moved the counter, not during an outage.
      const tag = current?.etag ?? null;
      if (attempt > 0 && tag === seen) break;
      seen = tag;
      const result = await writeReviewRateCounter({getStoreFn,name:rateStoreName(scope),key,count:count+1,operationId:randomUUID(),...(current?{previousEtag:current.etag}:{create:true})});
      if (['COMMITTED','RECOVERED'].includes(result.status)) return { allowed: true, retryAfter };
    }
    // A highly contended key or uncertain increment must never bypass the limit.
    return { allowed: false, retryAfter };
  };
}

export function isRateStore(name) {
  return /^review-engagement-rate-v1(?:-preview-\d+|-agent-[a-z0-9-]{1,48})?$/.test(name);
}

export async function cleanRateStore(store, timestamp) {
  const cutoff = Math.floor((timestamp - RETENTION_MS) / WINDOW_MS);
  const { blobs = [] } = await store.list({ prefix: 'minute/' });
  const expired = blobs.map(blob => blob.key).filter(key => {
    const match = /^minute\/(\d+)\/[a-f0-9]{64}$/.exec(key);
    return match && Number(match[1]) < cutoff;
  });
  for (let offset = 0; offset < expired.length; offset += 20) {
    await Promise.all(expired.slice(offset, offset + 20).map(key => store.delete(key)));
  }
  return expired.length;
}
