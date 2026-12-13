import test from 'node:test';
import assert from 'node:assert/strict';
import { createCommentRateRetention, isExpiredCommentRateKey, config } from '../netlify/functions/article-comments-rate-retention.js';

const now = Date.UTC(2026, 11, 13, 12);
const key = (timestamp, hash = 'a'.repeat(64)) =>
  'rate/' + new Date(timestamp).toISOString().slice(0, 10) + '/' + hash + '/' + Math.floor(timestamp / 60_000);
const old = key(now - 25 * 3600_000);
const boundary = key(now - 24 * 3600_000);
const fresh = key(now - 60_000);
const comment = 'comments/approved/review/test/cs/123';
const malformed = old.replace(/rate\/\d{4}-\d{2}-\d{2}/, 'rate/2020-01-01');

test('only expired, valid minute buckets are selected, with full window retention', () => {
  assert.equal(isExpiredCommentRateKey(old, now), true);
  assert.equal(isExpiredCommentRateKey(boundary, now), false);
  assert.equal(isExpiredCommentRateKey(fresh, now), false);
  assert.equal(isExpiredCommentRateKey(malformed, now), false);
  assert.equal(isExpiredCommentRateKey(comment, now), false);
  assert.equal(isExpiredCommentRateKey(key(now - 25 * 3600_000, 'invalid'), now), false);
});

test('published production scheduler scans only comment stores and deletes only old rate keys across pages', async () => {
  const calls = [], deleted = [];
  const handler = createCommentRateRetention({
    now: () => now,
    listStoresFn: async () => ({ stores: ['article-comments-v1', 'article-comments-v1-preview-364', 'article-comments-v1-backup', 'review-engagement-v1'] }),
    getStoreFn: ({name}) => {
      calls.push(name);
      return {
        async *list(options) {
          assert.deepEqual(options, {prefix:'rate/', paginate:true});
          yield {blobs:[{key:old}, {key:comment}]};
          yield {blobs:[{key:fresh}, {key:malformed}, {key:boundary}]};
        },
        async delete(key) { deleted.push([name,key]); }
      };
    }
  });
  for (const context of [undefined, {deploy:{context:'deploy-preview',published:true}}, {deploy:{context:'production',published:false}}]) {
    await handler(null, context);
  }
  assert.deepEqual(calls, []);
  await handler(null, {deploy:{context:'production',published:true}});
  assert.deepEqual(calls, ['article-comments-v1','article-comments-v1-preview-364']);
  assert.deepEqual(deleted, calls.map(name => [name,old]));
  assert.equal(config.schedule, '35 * * * *');
});
