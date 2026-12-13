// Server only: one atomic quota per actual Ticketmaster credential.
import { createHash, createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import { withRequestDeadline } from '../src/provider-request.js';
import { SHARED_CACHE_MAX_BYTES, SHARED_CACHE_TTL_SECONDS } from './ticketmaster-shared-cache.js';

export const TOTAL_DAILY = 4200;
export const PUBLIC_DAILY = 3500;
export const REDIS_TIMEOUT_MS = 700;
export const CLIENT_LIMITS = Object.freeze({ events: 60, cities: 30 });

// Only remember confirmed denials, never grants. This reduces repeated Redis
// calls from an already throttled client without relaxing the shared limit.
const CLIENT_DENIALS = new Map();
const MAX_CLIENT_DENIALS = 2048;
function rememberClientDenial(key, retryMs) {
  const now = Date.now();
  for (const [k, until] of CLIENT_DENIALS) if (until <= now) CLIENT_DENIALS.delete(k);
  CLIENT_DENIALS.delete(key);
  while (CLIENT_DENIALS.size >= MAX_CLIENT_DENIALS) {
    CLIENT_DENIALS.delete(CLIENT_DENIALS.keys().next().value);
  }
  CLIENT_DENIALS.set(key, now + Math.min(60000, Math.max(0, retryMs)));
}

// A fixed 60-second window starts with the first accepted request. The key
// expires automatically; rejected requests cannot extend the window.
export const CLIENT_RATE_SCRIPT = `
local count = redis.call('GET', KEYS[1])
if not count then
  redis.call('SET', KEYS[1], 1, 'PX', 60000)
  return {1, 'granted', 60000}
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 or not tonumber(count) or tonumber(count) < 1 then
  return redis.error_reply('invalid client counter')
end
if tonumber(count) >= tonumber(ARGV[1]) then return {0, 'client', ttl} end
redis.call('INCR', KEYS[1])
return {1, 'granted', ttl}
`;


// Keep admission atomic; a shared result is read only after a grant. A bad
// cache entry cannot undo or bypass the existing per-client counter.
export const CLIENT_RATE_CACHE_SCRIPT = `
local function cached()
  local value = redis.pcall('GET', KEYS[2])
  if type(value) ~= 'string' or string.len(value) > ${SHARED_CACHE_MAX_BYTES} then return '' end
  return value
end
` + CLIENT_RATE_SCRIPT.replace("return {1, 'granted', 60000}", "return {1, 'granted', 60000, cached()}")
  .replace("return {1, 'granted', ttl}", "return {1, 'granted', ttl, cached()}");

// Redis owns the clock. Two most recent grants implement a rolling second.
// A UTC-day rollover resets daily counts, not pacing or provider cooldown.
export const QUOTA_SCRIPT = "\nlocal clock = redis.call('TIME')\nlocal now = tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)\nlocal day = math.floor(now / 86400000)\nlocal v = redis.call('HMGET', KEYS[1], 'day','total','public','older','newer','cooldown')\nlocal total = 0\nlocal public = 0\nif tonumber(v[1]) == day then\n  total = tonumber(v[2]) or 0\n  public = tonumber(v[3]) or 0\nend\nlocal older = tonumber(v[4]) or 0\nlocal newer = tonumber(v[5]) or 0\nlocal cooldown = tonumber(v[6]) or 0\nif ARGV[1] == 'cooldown' then\n  cooldown = math.max(cooldown, now + tonumber(ARGV[2]))\n  redis.call('HSET', KEYS[1], 'cooldown', cooldown)\n  redis.call('PEXPIRE', KEYS[1], 172800000)\n  return {1, 'recorded', cooldown-now}\nend\nif cooldown > now then return {0, 'cooldown', cooldown-now} end\nlocal reset = (day+1)*86400000-now\nif total >= tonumber(ARGV[2]) then return {0, 'daily', reset} end\nif ARGV[1] == 'public' and public >= tonumber(ARGV[3]) then return {0, 'reserve', reset} end\nif older > 0 and now-older < 1000 then return {0, 'pace', 1000-(now-older)} end\ntotal = total + 1\nif ARGV[1] == 'public' then public = public + 1 end\nredis.call('HSET', KEYS[1], 'day',day,'total',total,'public',public,'older',newer,'newer',now,'cooldown',cooldown)\nredis.call('PEXPIRE', KEYS[1], 172800000)\nreturn {1, 'granted', 0}\n";

export class TicketmasterQuotaError extends Error {
  constructor(reason = 'unavailable', retryMs = 0) {
    super('Ticketmaster quota unavailable');
    this.name = 'TicketmasterQuotaError';
    this.code = 'TM_QUOTA_DENIED';
    this.reason = reason;
    this.retryMs = retryMs;
  }
}

function settings(env) {
  const mode = env.AJSEE_TM_QUOTA_MODE || 'off';
  if (mode === 'off') return null;
  if (mode !== 'enforce') throw new TicketmasterQuotaError();
  try {
    const url = new URL(env.AJSEE_TM_QUOTA_REDIS_URL);
    if (url.protocol !== 'https:' || !/^[a-z0-9-]+\.upstash\.io$/i.test(url.hostname) ||
        url.port || url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
        typeof env.AJSEE_TM_QUOTA_REDIS_TOKEN !== 'string' || !env.AJSEE_TM_QUOTA_REDIS_TOKEN.trim()) {
      throw new Error('invalid configuration');
    }
    return { url: url.origin, token: env.AJSEE_TM_QUOTA_REDIS_TOKEN };
  } catch { throw new TicketmasterQuotaError(); }
}

function quotaKey(url) {
  const key = url.searchParams.get('apikey');
  if (url.protocol !== 'https:' || url.hostname !== 'app.ticketmaster.com' ||
      url.username || url.password || url.port || !url.pathname.startsWith('/discovery/v2/') || !key) {
    throw new TicketmasterQuotaError();
  }
  return 'ajsee:tm:quota:v1:' + createHash('sha256').update(key).digest('hex');
}

function checkAbort(signal) {
  if (signal?.aborted) throw new TicketmasterQuotaError();
}

async function redisCommand(config, key, args, { fetchImpl, signal, script = QUOTA_SCRIPT, cacheKey = '' }) {
  checkAbort(signal);
  const started = performance.now();
  let outcome = 'unavailable';
  try {
    const result = await withRequestDeadline(async deadlineSignal => {
      const combined = signal ? AbortSignal.any([signal, deadlineSignal]) : deadlineSignal;
      const response = await fetchImpl(config.url, {
        method: 'POST', redirect: 'error', signal: combined,
        headers: { authorization: 'Bearer ' + config.token, 'content-type': 'application/json' },
        body: JSON.stringify(['EVAL', script, cacheKey ? 2 : 1, key, ...(cacheKey ? [cacheKey] : []), ...args.map(String)])
      });
      if (!response.ok) throw new Error('quota storage unavailable');
      const body = await response.json();
      if (body.error) throw new Error('quota storage rejected command');
      return body.result;
    }, REDIS_TIMEOUT_MS);
    checkAbort(signal);
    const expectedLength = cacheKey && result?.[0] === 1 ? 4 : 3;
    if (!Array.isArray(result) || result.length !== expectedLength ||
        (expectedLength === 4 && (typeof result[3] !== 'string' || Buffer.byteLength(result[3],'utf8') > SHARED_CACHE_MAX_BYTES)) ||
        ![0, 1].includes(result[0]) || !Number.isSafeInteger(result[2]) || result[2] < 0 ||
        !(result[0] === 1 ? ['granted', 'recorded'] : ['pace', 'cooldown', 'daily', 'reserve', 'client']).includes(result[1])) {
      throw new Error('invalid quota response');
    }
    outcome = result[1];
    return result;
  } catch { throw new TicketmasterQuotaError(); }
  finally {
    // Fixed labels only: never emit keys, IPs, URLs, credentials or queries.
    console.info('[ticketmaster-quota] redis timing', {
      operation: (script === CLIENT_RATE_SCRIPT || script === CLIENT_RATE_CACHE_SCRIPT) ? 'client' : args[0] === 'cooldown' ? 'cooldown' : 'provider',
      outcome, durationMs: Math.round(performance.now() - started)
    });
  }
}

// No raw IP or query enters Redis. Trust only Netlify context.ip, not headers.
// Scope to endpoint, not hostname: preview/custom aliases share the limit.
export async function checkTicketmasterClientRate({ endpoint, ip }, {
  env = process.env, quotaFetch = globalThis.fetch, signal, cacheKey = ''
} = {}) {
  const config = settings(env);
  if (!config) return { allowed: true, retryMs: 0 };
  if (!Object.hasOwn(CLIENT_LIMITS, endpoint) || typeof ip !== 'string' || !isIP(ip)) {
    throw new TicketmasterQuotaError();
  }
  const digest = createHmac('sha256', config.token)
    .update('ajsee-tm-client-v1:' + endpoint + ':' + ip.toLowerCase()).digest('hex');
  const key = 'ajsee:tm:client:v1:' + endpoint + ':' + digest;
  checkAbort(signal);
  const memoKey = config.url + '|' + key;
  const remaining = (CLIENT_DENIALS.get(memoKey) || 0) - Date.now();
  if (remaining > 0) return { allowed: false, retryMs: remaining };
  CLIENT_DENIALS.delete(memoKey);
  if (cacheKey && (endpoint !== 'events' || !/^ajsee:tm:catalogue:v1:[a-f0-9]{64}$/.test(cacheKey))) throw new TicketmasterQuotaError();
  const [allowed, reason, retryMs, cachedBody] = await redisCommand(config, key, [CLIENT_LIMITS[endpoint]], {
    fetchImpl: quotaFetch, signal, script: cacheKey ? CLIENT_RATE_CACHE_SCRIPT : CLIENT_RATE_SCRIPT, cacheKey
  });
  if (allowed === 1 && reason === 'granted') return { allowed: true, retryMs, ...(cacheKey ? {cachedBody} : {}) };
  if (allowed === 0 && reason === 'client') {
    rememberClientDenial(memoKey, retryMs);
    return { allowed: false, retryMs };
  }
  throw new TicketmasterQuotaError();
}

// Best-effort bounded write, never a quota reservation and never retried.
// NX preserves the original 120-second expiry under concurrent misses.
export async function writeTicketmasterSharedCache(key, body, {
  env = process.env, quotaFetch = globalThis.fetch, signal
} = {}) {
  const started = Date.now();
  const bytes = typeof body === 'string' ? Buffer.byteLength(body,'utf8') : 0;
  let outcome = 'skipped';
  let reason = 'validation';
  let stage = 'configuration';
  let httpStatus;
  try {
    const config = settings(env);
    if (!config || !/^ajsee:tm:catalogue:v1:[a-f0-9]{64}$/.test(key) ||
        typeof body !== 'string' || bytes > SHARED_CACHE_MAX_BYTES || signal?.aborted) return;
    const value = await withRequestDeadline(async deadlineSignal => {
      stage = 'transport';
      const response = await quotaFetch(config.url, {
        method: 'POST', redirect: 'error',
        signal: signal ? AbortSignal.any([signal,deadlineSignal]) : deadlineSignal,
        headers: {authorization: 'Bearer '+config.token, 'content-type':'application/json'},
        body: JSON.stringify(['SET',key,body,'EX',SHARED_CACHE_TTL_SECONDS,'NX'])
      });
      if (!response.ok) {
        stage = 'http';
        if (Number.isInteger(response.status) && response.status >= 100 && response.status <= 599) httpStatus = response.status;
        throw Error('shared cache write unavailable');
      }
      stage = 'invalid-json';
      const payload = await response.json();
      stage = 'invalid-response';
      if (payload?.error) { stage = 'redis-error'; throw Error('shared cache write unavailable'); }
      if (!payload || ![null,'OK'].includes(payload.result)) throw Error('shared cache write unavailable');
      return payload.result;
    },350);
    outcome = value === 'OK' ? 'stored' : 'already-present';
    reason = 'none';
  } catch (error) {
    outcome = 'unavailable';
    reason = error?.code === 'PROVIDER_TIMEOUT' ? 'timeout' : signal?.aborted ? 'caller-aborted' : stage;
  } finally {
    console.info('[ticketmaster-shared-cache] write', {
      outcome, reason, durationMs: Math.max(0, Date.now() - started), bytes,
      ...(httpStatus !== undefined ? { httpStatus } : {})
    });
  }
}

function cooldownDuration(response, now) {
  const retry = response.headers?.get('retry-after') || '';
  const retryMs = /^\d+$/.test(retry) ? Number(retry)*1000 : Date.parse(retry)-now;
  const rawReset = response.headers?.get('rate-limit-reset') || '';
  const n = Number(rawReset);
  const reset = n > 1e10 ? n : n > 1e9 ? n*1000 : Date.parse(rawReset);
  const duration = Math.max(Number.isFinite(retryMs) ? retryMs : 0, Number.isFinite(reset) ? reset-now : 0);
  return Math.min(86400000, (duration > 0 ? duration : 900000) + 5000);
}

// A lost/ambiguous reservation is never refunded or retried. Only an explicit
// pacing denial may wait briefly and try again. A caller abort cannot trigger
// a late upstream request. Local/cache hits never enter this function.
export async function fetchTicketmasterGuarded(input, init = {}, {
  lane = 'public', env = process.env, fetchImpl = globalThis.fetch,
  quotaFetch = globalThis.fetch, now = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  maxWaitMs = lane === 'maintenance' ? 3500 : 1100
} = {}) {
  const config = settings(env);
  if (!config) return fetchImpl(input, init);
  if (!['public','maintenance'].includes(lane)) throw new TicketmasterQuotaError();
  const url = new URL(input);
  const key = quotaKey(url);
  const started = now();
  let granted = false;
  for (let attempt = 0; attempt < 6; attempt++) {
    const [allowed, reason, retryMs] = await redisCommand(config, key,
      [lane, TOTAL_DAILY, PUBLIC_DAILY], { fetchImpl: quotaFetch, signal: init.signal });
    if (allowed === 1 && reason === 'granted') { granted = true; break; }
    if (allowed !== 0 || reason !== 'pace' || retryMs < 1 || now()-started+retryMs+10 > maxWaitMs) {
      throw new TicketmasterQuotaError(allowed === 0 ? reason : 'unavailable', retryMs);
    }
    await sleep(retryMs+10);
    checkAbort(init.signal);
  }
  if (!granted) throw new TicketmasterQuotaError('pace', 1000);
  checkAbort(init.signal);
  const response = await fetchImpl(input, { ...init, redirect: 'error' });
  if (response.status === 429) {
    try {
      const r = await redisCommand(config, key, ['cooldown', cooldownDuration(response, now())],
        { fetchImpl: quotaFetch });
      if (r[0] !== 1 || r[1] !== 'recorded') throw new Error('not recorded');
    } catch { console.warn('[ticketmaster-quota] shared cooldown recording unavailable'); }
  }
  return response;
}
