import { getStore } from '@netlify/blobs';
import { HISTORY_STORE,HISTORY_KEY,validateHistory } from '../../shared/sitemap-history.js';
import { dailySlot, classifyPublication, readDailyPublication } from '../../shared/daily-refresh-schedule.js';
import { validDeployId } from '../../shared/published-deploy.js';

const CHECK_OFFSET_MS = 50 * 60 * 1000;
const GRACE_MS = 30 * 60 * 1000;
const PING_PATTERN = /^https:\/\/hc-ping\.com\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createRefreshHeartbeat({
  enabled = () => process.env.AJSEE_REFRESH_HEARTBEAT_ENABLED === 'true',
  getPing = () => process.env.AJSEE_HEALTHCHECKS_PING_URL,
  clock = Date.now,
  fetchFn = fetch,
  readPublication = () => readDailyPublication({fetchFn}),
  getStoreFn = getStore,
  log = console
} = {}) {
  return async (_request, context) => {
    const deploy = context?.deploy;
    if (deploy?.context !== 'production' || deploy.published !== true || !validDeployId(deploy.id)) {
      log.info('[refresh-heartbeat] ignored nonpublished context');
      return;
    }
    if (!enabled()) {
      log.info('[refresh-heartbeat] disabled');
      return;
    }
    const now = clock();
    const slot = dailySlot(now);
    const due = slot + CHECK_OFFSET_MS;
    // Do not let an unscheduled manual invocation outside the expected window
    // postpone the independent missed-run alarm.
    if (now < due || now >= due + GRACE_MS) {
      log.info('[refresh-heartbeat] outside check window; no ping');
      return;
    }
    const url = getPing();
    if (typeof url !== 'string' || !PING_PATTERN.test(url)) {
      throw Error('Refresh heartbeat URL missing or invalid; no ping');
    }
    let publication;
    try {
      publication = await readPublication();
    } catch {
      throw Error('Refresh heartbeat could not verify canonical publication; no ping');
    }
    if (publication?.deployId !== deploy.id) {
      throw Error('Refresh heartbeat invoked on superseded deployment; no ping');
    }
    const checkedAt = clock();
    if (checkedAt < due || checkedAt >= due + GRACE_MS - 5000) {
      throw Error('Refresh heartbeat verification exceeded its window; no ping');
    }
    const result = classifyPublication(publication.status, publication.deployId, checkedAt);
    if (result.state !== 'complete') {
      log.info('[refresh-heartbeat] unhealthy publication; no ping', {state:result.state, slot:new Date(slot).toISOString()});
      throw Error('Refresh heartbeat: publication not complete; no ping');
    }
    if(publication.status.cityCatalog?.enabled===true){
      try{
        const history=validateHistory(await getStoreFn({name:HISTORY_STORE,consistency:'strong'}).get(HISTORY_KEY,{type:'json'}));
        const active=Object.keys(history.pages).filter(url=>/^https:\/\/ajsee\.cz\/udalosti\/akce-[0-9a-f]{24}\/$/.test(url)).length;
        if(history.deployId!==deploy.id||history.cityRegistry?.entries.length!==publication.status.cityCatalog.registered||active!==publication.status.cityCatalog.current)throw Error('Mismatch');
      }catch{throw Error('Refresh heartbeat city registry not recorded for published deploy; no ping');}
      if(clock()>=due+GRACE_MS-5000)throw Error('Refresh heartbeat registry verification exceeded its window; no ping');
    }
    // Success-only ping. No body, counts, URLs, credentials or event data.
    // Healthchecks alerts if the expected ping is absent after its grace period.
    let response;
    try {
      response = await fetchFn(url, {
        method:'POST', redirect:'error', cache:'no-store', signal:AbortSignal.timeout(4000)
      });
    } catch {
      throw Error('Refresh heartbeat delivery failed or ambiguous; no retry');
    }
    if (!response.ok) throw Error('Refresh heartbeat delivery rejected; no retry');
    log.info('[refresh-heartbeat] complete publication confirmed', {
      slot:new Date(slot).toISOString(), deployId:result.deployId, coverage:result.coverage, kind:result.kind
    });
  };
}

export default createRefreshHeartbeat();
// Keep the cron literal in config for Netlify's build-time schedule discovery.
export const config = {schedule:'27 4 * * *'};
export const HEARTBEAT_SCHEDULE = config.schedule;
