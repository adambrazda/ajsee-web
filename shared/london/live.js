// London concerts and sport from Ticketmaster. Theatre and attractions are sold
// only through our TodayTix site, so Ticketmaster theatre never appears here.
import { mapTicketmasterEvent } from '../../src/adapters/ticketmaster.js';
import { fetchTicketmasterGuarded } from '../ticketmaster-quota.js';

const SEGMENTS = { concert: 'KZFzniwnSyZfZ7v7nJ', sport: 'KZFzniwnSyZfZ7v7nE' };
const LIMIT = 24, FRESH = 3 * 86400000;
const EXTRA = /\b(?:parking|car park|coach|shuttle|vip|hospitality|package|premium|upgrade|fast[\s-]?track|add[\s-]?on|lounge|dining|suite|box office test|camping|tour of|stadium tour|membership|season ticket)\b/i;
const line = value => String(value ?? '').replace(/\s+/g, ' ').trim();

// Some UK sport is sold on other platforms, where our commission does not apply.
export function onTicketmasterUk(href) {
  try {
    let url = new URL(href, 'https://ajsee.cz');
    for (const key of ['to', 'u']) if (url.searchParams.get(key)) url = new URL(url.searchParams.get(key));
    return /(?:^|\.)(?:ticketmaster\.co|ticketweb)\.uk$/.test(url.hostname);
  } catch { return false; }
}

export function selectLive(raw, kind, now = new Date()) {
  const items = [];
  for (const source of raw) {
    const venue = source?._embedded?.venues?.[0];
    if (!source?.id || !source.name || venue?.country?.countryCode !== 'GB' || !/^(?:greater )?london$/i.test(line(venue.city?.name)) || EXTRA.test(source.name)) continue;
    const event = mapTicketmasterEvent(source, 'en'), day = event.dateAvailability;
    if (event.category !== kind || event.saleStatus !== 'onsale' || !/^\d{4}-\d{2}-\d{2}$/.test(day.startLocalDate) || day.dateTBA || day.dateTBD) continue;
    const expiresAt = Date.parse(source.dates?.start?.dateTime || day.startLocalDate + 'T18:00:00Z');
    // The same tour on more nights is one card with its nearest date.
    const name = line(source._embedded.attractions?.[0]?.name || source.name).toLowerCase(), image = String(event.image || '');
    if (!(expiresAt > +now) || !/^https:\/\/s1\.ticketm\.net\//.test(image) || !onTicketmasterUk(event.url)) continue;
    const item = { id: event.id, name, title: line(source.name), kind, date: day.startLocalDate, time: day.timeTBA || day.noSpecificTime ? '' : line(day.startLocalTime).slice(0, 5), venue: line(venue.name), image, href: event.url, expiresAt };
    const known = items.findIndex(other => other.name === name);
    if (known < 0) items.push(item); else if (item.expiresAt < items[known].expiresAt) items[known] = item;
  }
  return items.slice(0, LIMIT).map(({ name, ...item }) => item).sort((a, b) => a.expiresAt - b.expiresAt);
}

export function currentLive(live, now = new Date()) {
  if (live?.version !== 1 || !Array.isArray(live.items) || !(+now - Date.parse(live.observedAt) < FRESH)) return [];
  return live.items.filter(item => item.expiresAt > +now + 3600000 && onTicketmasterUk(item.href));
}

export async function readLive({ env = process.env, now = new Date(), fetchGuarded = fetchTicketmasterGuarded, previous = async () => null, log = console } = {}) {
  const apiKey = env.TM_API_KEY || env.TICKETMASTER_API_KEY, items = [];
  let failed = !apiKey || env.AJSEE_TM_QUOTA_MODE !== 'enforce' || !['deploy-preview', 'production'].includes(env.CONTEXT);
  for (const [kind, segmentId] of Object.entries(SEGMENTS)) {
    if (failed) break;
    const url = new URL('https://app.ticketmaster.com/discovery/v2/events.json'), iso = value => new Date(value).toISOString().replace(/\.\d{3}Z$/, 'Z');
    for (const [key, value] of Object.entries({ apikey: apiKey, countryCode: 'GB', city: 'London', segmentId, locale: 'en', size: '100', sort: 'relevance,desc', startDateTime: iso(+now + 6 * 3600000), endDateTime: iso(+now + 365 * 86400000) })) url.searchParams.set(key, value);
    try {
      const response = await fetchGuarded(url, { signal: AbortSignal.timeout(12000) }, { lane: 'public', env, maxWaitMs: 1100 });
      if (!response.ok) throw Error('HTTP ' + response.status);
      items.push(...selectLive((await response.json())?._embedded?.events ?? [], kind, now));
    } catch (error) { failed = true; log.warn('[london] concerts and sport unavailable:', error?.code || error.message); }
  }
  if (!failed && items.length) return { version: 1, observedAt: now.toISOString(), items };
  const old = await previous();
  return currentLive(old, now).length ? old : { version: 1, observedAt: now.toISOString(), items: [] };
}
