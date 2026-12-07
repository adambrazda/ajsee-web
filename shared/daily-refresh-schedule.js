import { acceptsRefresh, validRunId, SOURCE_KEYS } from './daily-refresh.js';
import { readPublishedDeploy, validDeployId } from './published-deploy.js';

export const DAILY_SCHEDULE = '37 3 * * *';
export const GRACE_MS = 40 * 60 * 1000;
const DAY_MS = 86400000;
export function dailySlot(now = Date.now()) {
  if (!Number.isFinite(now)) throw Error('Invalid clock');
  const date = new Date(now);
  date.setUTCHours(3,37,0,0);
  return +date > now ? +date - DAY_MS : +date;
}

export function classifyPublication(status, deployId, now = Date.now()) {
  const built = Date.parse(status?.generatedAt);
  const slot = dailySlot(now);
  if (!validDeployId(deployId) || status?.version !== 1 || status.deployId !== deployId ||
      (status.runId !== null && !validRunId(status.runId)) ||
      typeof status.generatedAt !== 'string' || !Number.isFinite(built) || built > now + 5000 ||
      typeof status.criticalComplete !== 'boolean' || typeof status.complete !== 'boolean' ||
      !Array.isArray(status.degradedSources) ||
      !SOURCE_KEYS.every(key => typeof status.sources?.[key]?.fresh === 'boolean')) return {state:'invalid'};
  if (built < slot - 5000) return {state:'stale'};
  if (!status.criticalComplete) return {state:status.complete?'invalid':'incomplete'};
  // Check observations against the build's own clock, then separately enforce
  // daily-slot freshness. A valid ordinary deploy is not proof of scheduling.
  const correlation = status.runId ?? '0'.repeat(32);
  if (!acceptsRefresh({...status,runId:correlation},{deployId,runId:correlation,startedAt:slot,now:built})) return {state:'incomplete'};
  return {state:status.complete?'complete':'degraded',kind:status.runId===null?'ordinary':'hook',
    deployId,runId:status.runId,degradedSources:status.degradedSources};
}

export async function readDailyPublication({fetchFn=fetch,readPublished=()=>readPublishedDeploy({fetchFn})}={}) {
  const before = await readPublished();
  if (!validDeployId(before)) throw Error('Invalid production identity');
  const response = await fetchFn('https://ajsee.cz/data/refresh-status.json?deploy='+encodeURIComponent(before),{
    method:'GET',redirect:'error',cache:'no-store',headers:{Accept:'application/json','Cache-Control':'no-cache'},signal:AbortSignal.timeout(5000)});
  if (!response.ok || !/^application\/json\b/i.test(response.headers.get('content-type')||'')) throw Error('Refresh marker unavailable');
  const status = await response.json();
  const after = await readPublished();
  if (before !== after || status?.deployId !== before) throw Error('Production identity changed or marker mismatched');
  return {deployId:before,status};
}
