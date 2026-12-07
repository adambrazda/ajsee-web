// Public evidence contains only allowlisted counts, timestamps and deploy/run IDs.
export const DAILY_HOOK_TITLE = 'AJSEE daily refresh';
export const SOURCE_KEYS = ['smsticket','colosseumticket-CZ','colosseumticket-SK','ticketmaster-CZ','ticketmaster-SK','ticketmaster-AT'];
// The Czech and Slovak local feeds and Czech Ticketmaster recommendations
// are critical; SK/AT Ticketmaster recommendation queries are supplemental.
export const OPTIONAL_SOURCE_KEYS = ['ticketmaster-SK','ticketmaster-AT'];
export const CRITICAL_SOURCE_KEYS = SOURCE_KEYS.filter(key=>!OPTIONAL_SOURCE_KEYS.includes(key));
export const MAX_SOURCE_AGE_MS = 2 * 60 * 60 * 1000;
const validId = id => typeof id === 'string' && /^[a-f0-9]{24}$/.test(id);
export const validRunId = id => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id);
const timestamp = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value) && Number.isFinite(Date.parse(value)) ? Date.parse(value) : NaN;
const validCount = (value, min) => Number.isSafeInteger(value) && value >= min;

export function makeRefreshStatus({sms, colosseum, home, env = {}, now = new Date()}){
  const end = +now;
  if (!Number.isFinite(end)) throw Error('Invalid refresh clock');
  const recent = value => Number.isFinite(timestamp(value)) && timestamp(value) <= end && end - timestamp(value) <= MAX_SOURCE_AGE_MS;
  const source = (count, observedAt, ok, min = 1) => ({
    count: validCount(count, 0) ? count : null,
    observedAt: Number.isFinite(timestamp(observedAt)) ? observedAt : null,
    fresh: !!(ok && validCount(count, min) && recent(observedAt))
  });
  const sources = {
    smsticket: source(sms?.events?.length, sms?.syncedAt,
      sms?.lastSyncStatus === 'ok' && sms?.lastSyncAttemptAt === sms?.syncedAt && sms?.count === sms?.events?.length)
  };
  for (const market of ['CZ','SK']){
    const m = colosseum?.markets?.[market];
    // The merged timestamp alone can be new even if a market retained old data.
    sources['colosseumticket-'+market] = source(m?.count, m?.generatedAt,
      !!m?.sourceUrl && m?.market === market && m?.generatedAt === colosseum?.generatedAt &&
      validCount(colosseum?.events?.length, 1) && colosseum?.count === colosseum?.events?.length);
  }
  for (const market of ['CZ','SK','AT']){
    const entry = home?.sources?.['ticketmaster-'+market];
    sources['ticketmaster-'+market] = source(entry?.count, entry?.observedAt, entry?.state === 'ok' &&
      entry?.observedAt === home?.generatedAt, 0);
  }
  const daily = env.CONTEXT === 'production' && env.INCOMING_HOOK_TITLE === DAILY_HOOK_TITLE;
  let runId = null;
  if (daily){
    const raw = env.INCOMING_HOOK_BODY || '{}';
    try { runId = JSON.parse(raw).ajseeRunId; }
    catch {
      // Netlify documents URL-encoded hook payloads; accept either representation.
      try { runId = JSON.parse(decodeURIComponent(raw)).ajseeRunId; } catch { /* fail closed below */ }
    }
    if (!validRunId(runId)) throw Error('Daily hook requires a valid correlation ID');
  }
  const deployId = validId(env.DEPLOY_ID) ? env.DEPLOY_ID : null;
  const criticalComplete = CRITICAL_SOURCE_KEYS.every(key => sources[key].fresh) &&
    validCount(home?.events?.length, 6) && recent(home?.generatedAt) &&
    home?.sources?.smsticket?.state === 'ok' && home?.sources?.colosseumticket?.state === 'ok';
  const degradedSources = OPTIONAL_SOURCE_KEYS.filter(key=>!sources[key].fresh);
  const complete = criticalComplete && degradedSources.length === 0;
  if (daily && (!criticalComplete || !deployId)) throw Error('Daily refresh refused: incomplete or stale critical sources or recommendation pool');
  return {version:1, deployId, generatedAt:now.toISOString(), runId, complete, criticalComplete, degradedSources, sources};
}

export function acceptsRefresh(status,{deployId,runId,startedAt,now = Date.now()}){
  if (!validId(deployId) || !validRunId(runId) || !Number.isFinite(startedAt) ||
      status?.version !== 1 || status.deployId !== deployId || status.runId !== runId || status.criticalComplete !== true) return false;
  const built = timestamp(status.generatedAt);
  if (!Number.isFinite(built) || built < startedAt - 5000 || built > now + 5000 || now - built > MAX_SOURCE_AGE_MS) return false;
  const fresh = key => {
    const s = status.sources?.[key], t = timestamp(s?.observedAt);
    return s?.fresh === true && validCount(s.count,key.startsWith('ticketmaster-')?0:1) &&
      t >= startedAt - 5000 && t <= built && built - t <= MAX_SOURCE_AGE_MS;
  };
  if (!CRITICAL_SOURCE_KEYS.every(fresh)) return false;
  const degraded = [];
  for (const key of OPTIONAL_SOURCE_KEYS) {
    const s = status.sources?.[key];
    if (fresh(key)) continue;
    // Unavailable/retained optional evidence must be explicitly present and
    // marked stale; missing entries or a false freshness claim are invalid.
    if (s?.fresh !== false || !(s.count === null || validCount(s.count,0)) ||
        !(s.observedAt === null || (Number.isFinite(timestamp(s.observedAt)) && timestamp(s.observedAt) <= built))) return false;
    degraded.push(key);
  }
  return status.complete === (degraded.length === 0) &&
    Array.isArray(status.degradedSources) && status.degradedSources.length === degraded.length &&
    degraded.every((key,i)=>status.degradedSources[i]===key);
}

export function validateHook(value){
  // No query/fragment/userinfo, no alternate host, no redirects.
  if(typeof value !== 'string' || !/^https:\/\/api\.netlify\.com\/build_hooks\/[a-f0-9]{24}$/.test(value))
    throw Error('NETLIFY_BUILD_HOOK is missing or invalid');
  return value;
}
