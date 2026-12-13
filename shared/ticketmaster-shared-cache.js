// Deliberately narrow server-side pilot. No public CDN cache, no arbitrary
// user input in shared keys; only the canonical first-page catalogue.
import { createHash } from 'node:crypto';

export const SHARED_CACHE_TTL_SECONDS = 120;
export const SHARED_CACHE_MAX_BYTES = 256 * 1024;
const MARKETS = Object.freeze({
  GB: ['London','en'], DE: ['Berlin','en'], FR: ['Paris','fr-fr'],
  AT: ['Vienna','de-at'], CZ: ['Prague','cs-cz'], SK: ['Bratislava','sk-sk']
});
const ALLOWED_KEYS = new Set(['city','countryCode','countryStrategy','locale','segmentName','size','page','sort','paginationMode']);
const SEGMENTS = new Set(['','Music','Sports','Arts & Theatre']);

// Netlify runtime metadata, not request headers, determines deployment scope.
// Missing metadata disables this experiment. No production activation.
export function sharedEventCacheKey(url, query, deploy, env = process.env) {
  const credential = env.TM_API_KEY || env.TICKETMASTER_API_KEY;
  if (env.AJSEE_TM_QUOTA_MODE !== 'enforce' || !credential ||
      deploy?.context !== 'deploy-preview' || !/^[a-f0-9]{24}$/.test(deploy.id || '') ||
      url.origin !== 'https://deploy-preview-362--ajsee-demo.netlify.app' ||
      url.pathname !== '/.netlify/functions/ticketmasterEvents' ||
      !Object.keys(query).every(key => ALLOWED_KEYS.has(key))) return '';
  const market = query.countryCode;
  if (!Object.hasOwn(MARKETS,market)) return '';
  const [city,locale] = MARKETS[market];
  const segment = query.segmentName || '';
  if (!SEGMENTS.has(segment) || query.locale !== (market === 'FR' && segment === 'Music' ? '*' : locale) ||
      !['12','50'].includes(query.size) || query.page !== '0' || query.sort !== 'date,asc' ||
      ![undefined,'cursor'].includes(query.paginationMode)) return '';
  if (query.city !== undefined ? query.city !== city || query.countryStrategy !== 'both'
      : query.countryStrategy !== undefined) return '';
  // Only 6 x 2 places x 4 segments x 2 sizes x 2 page modes = 192 slots
  // per deploy/credential (at most 48 MiB of values, and all expire).
  const identity = JSON.stringify([deploy.id,credential,market,query.city || '',segment,
    query.locale,query.size,query.paginationMode || '']);
  return 'ajsee:tm:catalogue:v1:' + createHash('sha256').update(identity).digest('hex');
}

export function validSharedEventBody(body, country, env = process.env) {
  const credential = env.TM_API_KEY || env.TICKETMASTER_API_KEY;
  if (!credential || typeof body !== 'string' || Buffer.byteLength(body,'utf8') > SHARED_CACHE_MAX_BYTES ||
      body.includes(credential) || body.includes(encodeURIComponent(credential)) ||
      body.includes(new URLSearchParams({key:credential}).toString().slice(4))) return false;
  try {
    const data = JSON.parse(body);
    const events = data?._embedded?.events;
    const page = data?.page;
    return !data.error && !data.errors && !data._ajseeProxy && !data._ajseePageInfo &&
      Array.isArray(events) && events.length > 0 && events.length <= 50 &&
      events.every(event => typeof event?.id === 'string' && event.id.length > 0 &&
        event?._embedded?.venues?.[0]?.country?.countryCode === country) &&
      Number.isSafeInteger(page?.totalElements) && page.totalElements >= events.length &&
      Number.isSafeInteger(page?.totalPages) && page.totalPages >= 1 && page.number === 0;
  } catch { return false; }
}
