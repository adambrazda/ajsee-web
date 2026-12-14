import { withRequestDeadline } from '../../src/provider-request.js';
import { readPublishedDeploy, validDeployId } from '../../shared/published-deploy.js';

export const MONTHLY_LIMIT = 500000;
const HOUR = 3600000;
const OFFSET = 5 * 60000;
const WINDOW = 10 * 60000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PING = /^https:\/\/hc-ping\.com\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readConfig(env) {
  const id = env.AJSEE_UPSTASH_USAGE_DB_ID;
  const email = env.AJSEE_UPSTASH_USAGE_EMAIL;
  const key = env.AJSEE_UPSTASH_USAGE_API_KEY;
  if (typeof id !== 'string' || !UUID.test(id) ||
      typeof email !== 'string' || !/^[^\s:@]+@[^\s:@]+$/.test(email) ||
      typeof key !== 'string' || !key || /\s/.test(key)) {
    throw Error('Upstash usage monitor: invalid configuration');
  }
  return { id, authorization: 'Basic ' + Buffer.from(email + ':' + key, 'utf8').toString('base64') };
}

export function classifyMonthlyUsage(commands) {
  if (!Number.isSafeInteger(commands) || commands < 0) throw Error('Upstash usage monitor: invalid count');
  if (commands >= MONTHLY_LIMIT) return 'exhausted';
  if (commands >= 450000) return 'critical';
  if (commands >= 350000) return 'elevated';
  if (commands >= 250000) return 'warning';
  if (commands >= 100000) return 'watch';
  return 'healthy';
}

// Management API only: one GET, never a Redis data-plane command.
// Do not log the response, database ID, email, credential or request URL.
export async function readMonthlyUsage({ env = process.env, fetchFn = fetch } = {}) {
  const { id, authorization } = readConfig(env);
  try {
    const commands = await withRequestDeadline(async signal => {
      const response = await fetchFn('https://api.upstash.com/v2/redis/stats/' + id, {
        method: 'GET', redirect: 'error', cache: 'no-store', signal,
        headers: { authorization, accept: 'application/json' }
      });
      if (!response.ok || !(response.headers.get('content-type') || '').toLowerCase().startsWith('application/json')) {
        throw Error('stats unavailable');
      }
      const body = await response.json();
      if (!body || typeof body !== 'object' || Array.isArray(body) || body.error) throw Error('invalid stats');
      const count = body.total_monthly_requests;
      classifyMonthlyUsage(count);
      return count;
    }, 3500);
    return commands;
  } catch {
    throw Error('Upstash usage monitor: stats unavailable');
  }
}

function readPings(env) {
  const warning = env.AJSEE_UPSTASH_USAGE_WARNING_PING_URL;
  const critical = env.AJSEE_UPSTASH_USAGE_CRITICAL_PING_URL;
  const urls = [warning, critical];
  const known = [env.AJSEE_HEALTHCHECKS_PING_URL, env.AJSEE_TM_MONITOR_PING_URL]
    .filter(x => typeof x === 'string').map(x => x.toLowerCase());
  if (urls.some(x => typeof x !== 'string' || !PING.test(x)) ||
      warning.toLowerCase() === critical.toLowerCase() ||
      urls.some(x => known.includes(x.toLowerCase()))) {
    throw Error('Upstash usage monitor: missing, invalid or reused heartbeat URL');
  }
  return { warning, critical };
}

export function createUpstashUsageMonitor({
  env = process.env, clock = Date.now, fetchFn = fetch, log = console,
  readUsage = () => readMonthlyUsage({ env, fetchFn }),
  readDeploy = () => readPublishedDeploy({ fetchFn })
} = {}) {
  return async (_request, context) => {
    const deploy = context?.deploy;
    if (deploy?.context !== 'production' || deploy.published !== true || !validDeployId(deploy.id)) return;
    if (env.AJSEE_UPSTASH_USAGE_ENABLED !== 'true') return;
    const start = clock();
    const due = Math.floor(start / HOUR) * HOUR + OFFSET;
    if (start < due || start >= due + WINDOW) return;
    const pings = readPings(env);
    const isCurrent = async () => {
      try {
        const current = await withRequestDeadline(() => readDeploy(), 5000);
        const now = clock();
        return current === deploy.id && now >= due && now < due + WINDOW - 5000;
      } catch {
        return false;
      }
    };
    if (!await isCurrent()) throw Error('Upstash usage monitor: publication unverified or late');
    let commands, state;
    try {
      commands = await readUsage();
      state = classifyMonthlyUsage(commands);
    } catch {
      throw Error('Upstash usage monitor: stats unavailable');
    }
    log.info('[upstash-usage-monitor]', {
      state, commands, limit: MONTHLY_LIMIT,
      remaining: Math.max(0, MONTHLY_LIMIT - commands),
      percent: Math.round(commands / MONTHLY_LIMIT * 10000) / 100,
      warning: commands >= 250000, critical: commands >= 450000
    });
    if (!await isCurrent()) throw Error('Upstash usage monitor: superseded or late invocation');

    // Separate success-only checks allow escalation at 90% even if the 50%
    // check is already down. Unknown stats send neither success heartbeat.
    const send = async (label, url) => {
      try {
        const response = await withRequestDeadline(signal => fetchFn(url, {
          method: 'POST', redirect: 'error', cache: 'no-store', signal
        }), 4000);
        if (!response.ok) throw Error('ping rejected');
      } catch {
        throw Error('Upstash usage monitor: heartbeat failed; no retry');
      }
      log.info('[upstash-usage-monitor] heartbeat delivered', { check: label });
    };
    const pending = [];
    if (commands < 250000) pending.push(send('warning', pings.warning));
    if (commands < 450000) pending.push(send('critical', pings.critical));
    const results = await Promise.allSettled(pending);
    if (results.some(x => x.status === 'rejected')) throw Error('Upstash usage monitor: heartbeat failed; no retry');
    if (commands >= 250000) throw Error('Upstash usage monitor: ' + state);
  };
}

export default createUpstashUsageMonitor();
export const config = { schedule: '5 * * * *' };
