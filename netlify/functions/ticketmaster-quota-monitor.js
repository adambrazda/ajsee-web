import { createHash } from 'node:crypto';
import { TOTAL_DAILY, PUBLIC_DAILY } from '../../shared/ticketmaster-quota.js';
import { withRequestDeadline } from '../../src/provider-request.js';
import { readPublishedDeploy, validDeployId } from '../../shared/published-deploy.js';

const HOUR = 3600000;
const DAY = 86400000;
const OFFSET = 15 * 60000;
const WINDOW = 10 * 60000;
const PING_PATTERN = /^https:\/\/hc-ping\.com\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COUNTER_PATTERN = /^(0|[1-9]\d*)$/;
const LIMIT_RATIO = 0.8;

function integer(value) {
  if (typeof value !== 'string' && typeof value !== 'number') throw Error('invalid counter');
  if (!COUNTER_PATTERN.test(String(value))) throw Error('invalid counter');
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw Error('invalid counter');
  return n;
}

function readConfig(env) {
  if (env.AJSEE_TM_QUOTA_MODE !== 'enforce') throw Error('quota mode not enforced');
  const url = new URL(env.AJSEE_TM_QUOTA_REDIS_URL);
  const token = env.AJSEE_TM_QUOTA_REDIS_TOKEN;
  const apiKey = env.TM_API_KEY || env.TICKETMASTER_API_KEY;
  if (url.protocol !== 'https:' || !/^[a-z0-9-]+\.upstash\.io$/i.test(url.hostname) ||
      url.username || url.password || url.port || url.search || url.hash || url.pathname !== '/' ||
      typeof token !== 'string' || !token.trim() || typeof apiKey !== 'string' || !apiKey.trim()) {
    throw Error('invalid monitor config');
  }
  return { url: url.origin, token,
    key: 'ajsee:tm:quota:v1:' + createHash('sha256').update(apiKey).digest('hex') };
}

// Exactly one read-only Redis command. No client admission, provider reservation,
// cooldown updates, retries, or direct calls to Ticketmaster.
export async function readQuotaSnapshot({ env = process.env, fetchFn = fetch, clock = Date.now } = {}) {
  try {
    const { url, token, key } = readConfig(env);
    const result = await withRequestDeadline(async signal => {
      const response = await fetchFn(url, {
        method: 'POST', redirect: 'error', cache: 'no-store', signal,
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify(['HMGET', key, 'day', 'total', 'public', 'cooldown'])
      });
      if (!response.ok) throw Error('redis unavailable');
      const body = await response.json();
      if (body.error) throw Error('redis unavailable');
      return body.result;
    }, 1500);
    if (!Array.isArray(result) || result.length !== 4) throw Error('invalid snapshot');
    const [day, total, publicCount, cooldown] = result.map(integer);
    const now = clock();
    const utcDay = Math.floor(now / DAY);
    if (day > utcDay || publicCount > total || cooldown > now + DAY + 60000) throw Error('invalid snapshot');
    return { total: day === utcDay ? total : 0, publicCount: day === utcDay ? publicCount : 0,
      cooldownActive: cooldown > now, previousDay: day !== utcDay };
  } catch {
    // No original errors, Redis body, URLs, token or credential digest in logs.
    throw Error('Ticketmaster quota monitor: snapshot unavailable');
  }
}

export function classifyQuota(snapshot) {
  if (snapshot.cooldownActive) return 'cooldown';
  if (snapshot.total >= TOTAL_DAILY || snapshot.publicCount >= PUBLIC_DAILY) return 'exhausted';
  if (snapshot.total >= Math.ceil(TOTAL_DAILY * LIMIT_RATIO) ||
      snapshot.publicCount >= Math.ceil(PUBLIC_DAILY * LIMIT_RATIO)) return 'high-usage';
  return 'healthy';
}

export function createQuotaMonitor({
  env = process.env, clock = Date.now, fetchFn = fetch, log = console,
  readSnapshot = () => readQuotaSnapshot({ env, clock, fetchFn }),
  readDeploy = () => readPublishedDeploy({ fetchFn })
} = {}) {
  return async (_request, context) => {
    const deploy = context?.deploy;
    if (deploy?.context !== 'production' || deploy.published !== true || !validDeployId(deploy.id)) return;
    if (env.AJSEE_TM_MONITOR_ENABLED !== 'true') return;
    const start = clock();
    const due = Math.floor(start / HOUR) * HOUR + OFFSET;
    if (start < due || start >= due + WINDOW) return;
    const ping = env.AJSEE_TM_MONITOR_PING_URL;
    if (typeof ping !== 'string' || !PING_PATTERN.test(ping) ||
        ping.toLowerCase() === String(env.AJSEE_HEALTHCHECKS_PING_URL || '').toLowerCase()) {
      throw Error('Ticketmaster quota monitor: missing, invalid or reused heartbeat URL');
    }
    const snapshot = await readSnapshot();
    const state = classifyQuota(snapshot);
    log.info('[ticketmaster-quota-monitor]', {
      state, total: snapshot.total, public: snapshot.publicCount,
      totalLimit: TOTAL_DAILY, publicLimit: PUBLIC_DAILY,
      cooldownActive: snapshot.cooldownActive, previousDay: snapshot.previousDay
    });
    if (state !== 'healthy') throw Error('Ticketmaster quota monitor: ' + state);
    let currentDeploy;
    try { currentDeploy = await readDeploy(); }
    catch { throw Error('Ticketmaster quota monitor: publication unverified'); }
    if (currentDeploy !== deploy.id || clock() >= due + WINDOW - 5000 || clock() < due) {
      throw Error('Ticketmaster quota monitor: superseded or late invocation');
    }
    try {
      const response = await withRequestDeadline(signal => fetchFn(ping, {
        method: 'POST', redirect: 'error', cache: 'no-store', signal
      }), 4000);
      if (!response.ok) throw Error('ping rejected');
    } catch { throw Error('Ticketmaster quota monitor: heartbeat failed; no retry'); }
    log.info('[ticketmaster-quota-monitor] heartbeat delivered');
  };
}

export default createQuotaMonitor();
export const config = { schedule: '15 * * * *' };
