// Public, same-origin Ticketmaster proxies. Browser metadata is defence in depth,
// not authentication: non-browser requests still need platform/quota protection.
import { filterCalendarDay, validCalendarDay } from '../src/event-calendar.js';

function header(event, name) {
  return Object.entries(event?.headers || {}).find(([key]) => key.toLowerCase() === name)?.[1];
}

export function acceptsTicketmasterRequest(event) {
  const site = header(event, 'sec-fetch-site');
  if (site === 'cross-site' || site === 'same-site') return false;
  const origin = header(event, 'origin');
  if (origin === undefined || origin === null) return true;
  try {
    const target = new URL(event.rawUrl);
    const supplied = new URL(origin);
    return ['https:', 'http:'].includes(target.protocol) &&
      origin === supplied.origin && supplied.origin === target.origin;
  } catch { return false; }
}

const CONTROL = /[\u0000-\u001f\u007f]/;
const MAX_QUERY_LENGTH = 4096;
function boundedQuery(query) {
  const entries = Object.entries(query || {});
  return entries.length <= 32 && entries.every(([key, value]) =>
    key.length <= 64 && typeof value === 'string' && value.length <= 512 &&
    !CONTROL.test(key) && !CONTROL.test(value)) &&
    entries.reduce((sum, [key, value]) => sum + key.length + value.length, 0) <= MAX_QUERY_LENGTH;
}

const present = value => value !== undefined && value !== '';
const integer = (value, min, max) => /^\d{1,5}$/.test(value) && Number(value) >= min && Number(value) <= max;
const bounded = (value, max) => !present(value) || value.length <= max;
const countryList = value => !present(value) || /^[a-z]{2}(?:\s*,\s*[a-z]{2}){0,31}$/i.test(value.trim());
const locale = value => !present(value) || /^(?:\*|[a-z]{2}(?:-[a-z]{2})?)$/i.test(value);
const localTime = value => /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(value) &&
  Boolean(validCalendarDay(value.slice(0, 10)));
const absoluteTime = value => /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)$/.test(value) &&
  Boolean(validCalendarDay(value.slice(0, 10))) && Number.isFinite(Date.parse(value));

export function validTicketmasterEventsQuery(q = {}) {
  if (!boundedQuery(q)) return false;
  if (!bounded(q.keyword, 200) || !bounded(q.city, 160) || !bounded(q.country, 100) ||
      !bounded(q.segmentName, 100) || !bounded(q.classificationName, 160) ||
      !countryList(q.countryCode) || !countryList(q.countryCodes) || !locale(q.locale)) return false;
  if (present(q.size) && !integer(q.size, 1, 200)) return false;
  if (present(q.page) && !integer(q.page, 0, 999)) return false;
  if (Number(q.page || 0) * Number(q.size || 50) >= 1000) return false;
  for (const id of ['venueId', 'attractionId', 'dmaId', 'marketId']) {
    if (present(q[id]) && !/^[a-zA-Z0-9_,.-]{1,160}$/.test(q[id])) return false;
  }
  if (present(q.latlong)) {
    const pair = q.latlong.trim().split(',');
    if (pair.length !== 2 || !pair.every(part => /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(part.trim()))) return false;
    const [lat, lon] = pair.map(Number);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return false;
  }
  if (present(q.unit) && !['km', 'miles'].includes(q.unit.toLowerCase())) return false;
  if (present(q.radius)) {
    const max = q.unit?.toLowerCase() === 'miles' ? 500 : 804;
    if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(q.radius) || Number(q.radius) <= 0 || Number(q.radius) > max) return false;
  }
  for (const name of ['dateFrom', 'dateTo']) {
    if (present(q[name]) && !filterCalendarDay(q[name])) return false;
  }
  if (present(q.dateFrom) && present(q.dateTo) && filterCalendarDay(q.dateFrom) > filterCalendarDay(q.dateTo)) return false;
  for (const name of ['startDateTime', 'endDateTime']) {
    if (present(q[name]) && !absoluteTime(q[name])) return false;
  }
  if (present(q.startDateTime) && present(q.endDateTime) && Date.parse(q.startDateTime) > Date.parse(q.endDateTime)) return false;
  if (present(q.localStartDateTime)) {
    const pair = q.localStartDateTime.split(',');
    if (pair.length !== 2 || !pair.every(localTime) || pair[0] > pair[1]) return false;
  }
  for (const name of ['includeTBA', 'includeTBD']) {
    if (present(q[name]) && !['yes', 'no', 'only'].includes(q[name])) return false;
  }
  if (present(q.countryStrategy) && !['local', 'upstream', 'both', 'none'].includes(q.countryStrategy.toLowerCase())) return false;
  if (present(q.paginationMode) && q.paginationMode !== 'cursor') return false;
  if (present(q.sort) && !['nearest', 'latest', 'date,asc', 'date,desc'].includes(q.sort)) return false;
  return true;
}

export function validTicketmasterCityQuery(q = {}) {
  return boundedQuery(q) && bounded(q.keyword, 160) &&
    locale(q.locale) && countryList(q.countryCode) && countryList(q.countryCodes) &&
    (!present(q.size) || integer(q.size, 1, 100));
}

// Preserve only documented pagination codes used by the client. Never pass on
// arbitrary upstream error bodies, diagnostic URLs or exception messages.
export function safeTicketmasterError(status, body) {
  let errors = [];
  if (status === 400) {
    try {
      const parsed = JSON.parse(body);
      if (Array.isArray(parsed.errors)) {
        errors = [...new Set(parsed.errors.map(item => item?.code)
          .filter(code => code === 'DIS1035' || code === 'DIS1024'))].map(code => ({ code }));
      }
    } catch { /* malformed upstream errors stay generic */ }
  }
  return { error: 'Ticketmaster request failed', ...(errors.length ? { errors } : {}) };
}
