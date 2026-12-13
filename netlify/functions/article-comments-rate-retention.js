import { getStore, listStores } from '@netlify/blobs';

const RETENTION_MS = 24 * 60 * 60 * 1000;
const STORE_PATTERN = /^article-comments-v1(?:-local|-preview-[a-z0-9-]{1,40}|-branch-[a-z0-9-]{1,40})?$/;

// Only delete well-formed rate keys, never comment records or unknown keys.
// Existing legacy hashes use the same key shape and are covered as well.
export function isExpiredCommentRateKey(key, now) {
  if (typeof key !== 'string' || !Number.isFinite(now)) return false;
  const match = /^rate\/(\d{4}-\d{2}-\d{2})\/[a-f0-9]{64}\/(\d{1,12})$/.exec(key);
  if (!match) return false;
  const minute = Number(match[2]);
  const start = minute * 60_000;
  if (!Number.isSafeInteger(start) || start < 0 || start > 8.64e15) return false;
  return new Date(start).toISOString().slice(0, 10) === match[1]
    && start + 60_000 <= now - RETENTION_MS;
}

export function createCommentRateRetention({
  getStoreFn = getStore, listStoresFn = listStores, now = Date.now
} = {}) {
  return async (_request, context) => {
    if (context?.deploy?.context !== 'production' || context.deploy.published !== true) return;
    let deleted = 0;
    try {
      const timestamp = now();
      const { stores = [] } = await listStoresFn();
      for (const name of stores.filter(name => typeof name === 'string' && STORE_PATTERN.test(name))) {
        const store = getStoreFn({ name, consistency: 'strong' });
        for await (const page of store.list({ prefix: 'rate/', paginate: true })) {
          const expired = (page.blobs || []).map(blob => blob.key)
            .filter(key => isExpiredCommentRateKey(key, timestamp));
          for (let offset = 0; offset < expired.length; offset += 20) {
            await Promise.all(expired.slice(offset, offset + 20).map(key => store.delete(key)));
            deleted += Math.min(20, expired.length - offset);
          }
        }
      }
    } catch {
      console.warn('[article-comments-rate-retention] cleanup failed', { deleted });
      throw new Error('article-comments-rate-retention-failed');
    }
    console.info('[article-comments-rate-retention]', { deleted });
  };
}

export default createCommentRateRetention();
export const config = { schedule: '35 * * * *' };
