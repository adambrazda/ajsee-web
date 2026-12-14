import { SALZBURG_GEOGRAPHY } from '../../shared/city/canonical.js';
import { fetchTicketmasterGuarded } from '../../shared/ticketmaster-quota.js';
import { runTicketmasterRequest } from '../../shared/ticketmaster-native-request.js';
import { withRequestDeadline } from '../../src/provider-request.js';
import { touchCache, storeBoundedCache } from '../../shared/bounded-ticketmaster-cache.js';
import { acceptsTicketmasterRequest, validTicketmasterCityQuery } from '../../shared/ticketmaster-api-security.js';

// netlify/functions/ticketmasterCitySuggest.js
// ---------------------------------------------------------
// City / country suggest for AJSEE.
// - Primary source for city suggestions: Ticketmaster Discovery API.
// - Local fallback for known cities.
// - Local country suggestions for one shared input: city OR country.
// - Stable response shape: { items: [...] }.
// - Accepts countryCode or countryCodes as CSV.
// - CORS/OPTIONS handling.
// - Tiny 30s in-memory cache.
//
// Key fixes:
// - Exact country query returns only the country item.
//   Example: France / Francie -> country FR, no fake city "France".
// - Known city query is locked to its primary country.
//   Example: Paris -> FR only, Budapest -> HU only, London -> GB only.
// - Invalid TM city noise with 0/0 coordinates is ignored.
// - City labels like "Paris France" are not accepted for strict known-city queries.
// - Country code aliases no longer steal known city prefixes.
//   Example: Berlin -> city DE, not Belgium / BE.
// ---------------------------------------------------------

const CACHE = globalThis.__tm_city_cache || (globalThis.__tm_city_cache = new Map());

export const CITY_MAX_CALLS = 4;
export const CITY_TOTAL_MS = 1400;
export const CITY_ATTEMPT_MS = 500;
export const CITY_MAX_IN_FLIGHT = 8;
export const CITY_CACHE_ENTRIES = 512;
export const CITY_CACHE_BYTES = 2 * 1024 * 1024;
const IN_FLIGHT = new Map();
let cooldownUntil = 0;

const cacheGet = (k) => {
  const e = CACHE.get(k);
  if (!e) return null;
  if (e.exp <= Date.now()) { CACHE.delete(k); return null; }
  touchCache(CACHE, k, e);
  return e.data;
};

const cacheSet = (k, data, ttlMs = 30_000) => {
  if (!data.items.length) return;
  storeBoundedCache(CACHE, k, { exp: Date.now() + ttlMs, data }, {
    maxEntries: CITY_CACHE_ENTRIES, maxBytes: CITY_CACHE_BYTES,
    expired: item => item.exp <= Date.now()
  });
};

function startCooldown(response) {
  const raw = response.headers?.get('Retry-After') || '';
  const seconds = /^\d+$/.test(raw) ? Number(raw) * 1000 : Date.parse(raw) - Date.now();
  const delay = Number.isFinite(seconds) && seconds > 0 ? seconds : 15 * 60_000;
  cooldownUntil = Math.max(cooldownUntil, Date.now() + Math.min(delay, 24 * 60 * 60_000));
}


function json(status, data, extraHeaders = {}) {
  return {
    statusCode: status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders
    },
    body: JSON.stringify(data)
  };
}

function mapLangToTm(l) {
  const k = String(l || 'en').toLowerCase();
  const m = {
    cs: 'cs-cz',
    sk: 'sk-sk',
    pl: 'pl-pl',
    de: 'de-de',
    hu: 'hu-hu',
    en: 'en-gb'
  };

  if (/^[a-z]{2}-[a-z]{2}$/i.test(k)) return k.toLowerCase();

  return m[k.slice(0, 2)] || 'en-gb';
}

const stripDiacritics = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

function foldText(value = '') {
  return stripDiacritics(value)
    .replace(/ß/g, 'ss')
    .replace(/ł/g, 'l')
    .replace(/[’'`´]/g, '')
    .replace(/[().,;:/\\\-+_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compact(value = '') {
  return foldText(value).replace(/[^a-z0-9]/g, '');
}

function hasUsableCoords(lat, lon) {
  const la = Number(lat);
  const lo = Number(lon);

  if (lat == null || lon == null || String(lat).trim() === '' || String(lon).trim() === '' ||
      !Number.isFinite(la) || !Number.isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) return false;

  // TM occasionally returns 0/0 for noisy synthetic venue labels.
  if (Math.abs(la) < 0.0001 && Math.abs(lo) < 0.0001) return false;

  return true;
}

const COUNTRY_LABELS = {
  CZ: { cs: 'Česko', en: 'Czechia', de: 'Tschechien', sk: 'Česko', pl: 'Czechy', hu: 'Csehország' },
  SK: { cs: 'Slovensko', en: 'Slovakia', de: 'Slowakei', sk: 'Slovensko', pl: 'Słowacja', hu: 'Szlovákia' },
  PL: { cs: 'Polsko', en: 'Poland', de: 'Polen', sk: 'Poľsko', pl: 'Polska', hu: 'Lengyelország' },
  HU: { cs: 'Maďarsko', en: 'Hungary', de: 'Ungarn', sk: 'Maďarsko', pl: 'Węgry', hu: 'Magyarország' },

  DE: { cs: 'Německo', en: 'Germany', de: 'Deutschland', sk: 'Nemecko', pl: 'Niemcy', hu: 'Németország' },
  AT: { cs: 'Rakousko', en: 'Austria', de: 'Österreich', sk: 'Rakúsko', pl: 'Austria', hu: 'Ausztria' },
  CH: { cs: 'Švýcarsko', en: 'Switzerland', de: 'Schweiz', sk: 'Švajčiarsko', pl: 'Szwajcaria', hu: 'Svájc' },

  GB: { cs: 'Velká Británie', en: 'United Kingdom', de: 'Vereinigtes Königreich', sk: 'Veľká Británia', pl: 'Wielka Brytania', hu: 'Egyesült Királyság' },
  IE: { cs: 'Irsko', en: 'Ireland', de: 'Irland', sk: 'Írsko', pl: 'Irlandia', hu: 'Írország' },

  FR: { cs: 'Francie', en: 'France', de: 'Frankreich', sk: 'Francúzsko', pl: 'Francja', hu: 'Franciaország' },
  NL: { cs: 'Nizozemsko', en: 'Netherlands', de: 'Niederlande', sk: 'Holandsko', pl: 'Holandia', hu: 'Hollandia' },
  BE: { cs: 'Belgie', en: 'Belgium', de: 'Belgien', sk: 'Belgicko', pl: 'Belgia', hu: 'Belgium' },

  IT: { cs: 'Itálie', en: 'Italy', de: 'Italien', sk: 'Taliansko', pl: 'Włochy', hu: 'Olaszország' },
  ES: { cs: 'Španělsko', en: 'Spain', de: 'Spanien', sk: 'Španielsko', pl: 'Hiszpania', hu: 'Spanyolország' },

  DK: { cs: 'Dánsko', en: 'Denmark', de: 'Dänemark', sk: 'Dánsko', pl: 'Dania', hu: 'Dánia' },
  SE: { cs: 'Švédsko', en: 'Sweden', de: 'Schweden', sk: 'Švédsko', pl: 'Szwecja', hu: 'Svédország' },
  FI: { cs: 'Finsko', en: 'Finland', de: 'Finnland', sk: 'Fínsko', pl: 'Finlandia', hu: 'Finnország' },
  NO: { cs: 'Norsko', en: 'Norway', de: 'Norwegen', sk: 'Nórsko', pl: 'Norwegia', hu: 'Norvégia' }
};

const COUNTRY_ALIASES = Object.create(null);

function addCountryAliases(code, aliases) {
  const cc = String(code || '').trim().toUpperCase();

  if (!COUNTRY_LABELS[cc]) return;

  for (const alias of aliases) {
    const key = compact(alias);

    if (key) {
      COUNTRY_ALIASES[key] = cc;
    }
  }
}

addCountryAliases('CZ', [
  'CZ',
  'Czechia',
  'Czech Republic',
  'Česko',
  'Cesko',
  'Česká republika',
  'Ceska republika',
  'Czechy',
  'Tschechien'
]);

addCountryAliases('SK', [
  'SK',
  'Slovakia',
  'Slovensko',
  'Slovenská republika',
  'Slovenska republika'
]);

addCountryAliases('PL', [
  'PL',
  'Poland',
  'Polsko',
  'Polska'
]);

addCountryAliases('HU', [
  'HU',
  'Hungary',
  'Maďarsko',
  'Madarsko',
  'Magyarország',
  'Magyarorszag',
  'Węgry',
  'Wegry',
  'Ungarn'
]);

addCountryAliases('DE', [
  'DE',
  'Germany',
  'Německo',
  'Nemecko',
  'Deutschland',
  'Niemcy',
  'Germania'
]);

addCountryAliases('AT', [
  'AT',
  'Austria',
  'Rakousko',
  'Rakúsko',
  'Österreich',
  'Osterreich'
]);

addCountryAliases('CH', [
  'CH',
  'Switzerland',
  'Švýcarsko',
  'Svycarsko',
  'Švajčiarsko',
  'Szwajcaria',
  'Schweiz',
  'Suisse',
  'Svizzera'
]);

addCountryAliases('GB', [
  'GB',
  'UK',
  'United Kingdom',
  'Great Britain',
  'Britain',
  'England',
  'Scotland',
  'Wales',
  'Northern Ireland',
  'Velká Británie',
  'Velka Britanie',
  'Spojené království',
  'Spojene kralovstvi',
  'Anglie',
  'Wielka Brytania',
  'Egyesült Királyság'
]);

addCountryAliases('IE', [
  'IE',
  'Ireland',
  'Irsko',
  'Írsko',
  'Irlandia',
  'Éire',
  'Eire'
]);

addCountryAliases('FR', [
  'FR',
  'France',
  'Francie',
  'Francúzsko',
  'Francuzsko',
  'Francja',
  'Franciaország',
  'Franciaorszag',
  'Francia',
  'Frankreich'
]);

addCountryAliases('NL', [
  'NL',
  'Netherlands',
  'The Netherlands',
  'Nizozemsko',
  'Holandsko',
  'Holandia',
  'Nederland',
  'Holland',
  'Niederlande'
]);

addCountryAliases('BE', [
  'BE',
  'Belgium',
  'Belgie',
  'Belgicko',
  'Belgia',
  'Belgique',
  'België',
  'Belgien'
]);

addCountryAliases('IT', [
  'IT',
  'Italy',
  'Itálie',
  'Italie',
  'Taliansko',
  'Włochy',
  'Wlochy',
  'Italia',
  'Italien'
]);

addCountryAliases('ES', [
  'ES',
  'Spain',
  'Španělsko',
  'Spanelsko',
  'Španielsko',
  'Spanielsko',
  'Hiszpania',
  'España',
  'Espana',
  'Spanien'
]);

addCountryAliases('DK', [
  'DK',
  'Denmark',
  'Dánsko',
  'Dansko',
  'Dania',
  'Danmark',
  'Dänemark'
]);

addCountryAliases('SE', [
  'SE',
  'Sweden',
  'Švédsko',
  'Svedsko',
  'Szwecja',
  'Sverige',
  'Schweden'
]);

addCountryAliases('FI', [
  'FI',
  'Finland',
  'Finsko',
  'Fínsko',
  'Finlandia',
  'Suomi',
  'Finnland'
]);

addCountryAliases('NO', [
  'NO',
  'Norway',
  'Norsko',
  'Nórsko',
  'Norwegia',
  'Norge',
  'Norwegen'
]);

function parseAllowedCountryCodes(raw = '') {
  const source = String(raw || '').trim();

  if (!source) {
    return new Set();
  }

  return new Set(
    source
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean)
  );
}

function makeCcChecker(allowedSet) {
  return (cc) => {
    const normalized = String(cc || '').trim().toUpperCase().slice(0, 2);

    if (!allowedSet || !allowedSet.size) return true;
    if (!normalized) return false;

    return allowedSet.has(normalized);
  };
}

function countryLabelForCode(code, lang = 'cs') {
  const cc = String(code || '').trim().toUpperCase();
  const l = String(lang || 'cs').slice(0, 2).toLowerCase();
  const labels = COUNTRY_LABELS[cc];

  return labels?.[l] || labels?.cs || labels?.en || cc;
}

function exactCountryCodeForKeyword(keyword = '', isAllowedCC = () => true) {
  const q = compact(keyword);

  if (!q) return '';

  const fromAlias = COUNTRY_ALIASES[q] || '';

  if (fromAlias && isAllowedCC(fromAlias)) {
    return fromAlias;
  }

  const directCode = q.toUpperCase();

  if (COUNTRY_LABELS[directCode] && isAllowedCC(directCode)) {
    return directCode;
  }

  return '';
}

function countryItemForCode(code, locale = 'cs', score = 10000) {
  const cc = String(code || '').trim().toUpperCase();
  const label = countryLabelForCode(cc, locale);

  return {
    type: 'country',
    kind: 'country',
    isCountry: true,
    label,
    value: label,
    name: label,
    city: '',
    countryCode: cc,
    score,
    source: 'local-country'
  };
}

function countrySuggestionsForKeyword(keyword = '', locale = 'cs', isAllowedCC = () => true, limit = 10) {
  const q = compact(keyword);

  if (q.length < 2) return [];

  const out = [];
  const seen = new Set();

  for (const [aliasKey, cc] of Object.entries(COUNTRY_ALIASES)) {
    if (!isAllowedCC(cc)) continue;

    const directCode = q === compact(cc);
    const exactAlias = aliasKey === q;

    // Important:
    // Short country codes such as BE must not behave as loose prefixes,
    // otherwise Berlin would be suggested as Belgium.
    const prefix = aliasKey.length >= 4 && aliasKey.startsWith(q);
    const reversePrefix = aliasKey.length >= 4 && q.length >= 4 && q.startsWith(aliasKey);
    const contains = aliasKey.length >= 4 && q.length >= 4 && aliasKey.includes(q);

    if (!directCode && !exactAlias && !prefix && !reversePrefix && !contains) {
      continue;
    }

    if (seen.has(cc)) continue;
    seen.add(cc);

    const label = countryLabelForCode(cc, locale);

    out.push({
      type: 'country',
      kind: 'country',
      isCountry: true,
      label,
      value: label,
      name: label,
      city: '',
      countryCode: cc,
      score:
        (directCode ? 10000 : 0) +
        (exactAlias ? 9500 : 0) +
        (prefix ? 8000 : 0) +
        (contains ? 1000 : 0) +
        Math.max(0, 80 - label.length),
      source: 'local-country'
    });
  }

  return out
    .sort((a, b) => (b.score || 0) - (a.score || 0) || a.label.localeCompare(b.label))
    .slice(0, limit);
}

const EXONYM_TO_CANON = {
  // London
  londyn: 'london',
  london: 'london',
  londra: 'london',
  londen: 'london',
  londres: 'london',

  // Vienna
  viden: 'vienna',
  vieden: 'vienna',
  wien: 'vienna',
  vienna: 'vienna',
  wiedeń: 'vienna',
  becs: 'vienna',

  // Paris
  pariz: 'paris',
  paris: 'paris',
  parigi: 'paris',
  paryz: 'paris',

  // Budapest
  budapest: 'budapest',
  budapeszt: 'budapest',
  budapesta: 'budapest',

  // Berlin
  berlin: 'berlin',

  // Amsterdam / Madrid
  amsterdam: 'amsterdam',
  amsterodam: 'amsterdam',
  madrid: 'madrid',
  madryt: 'madrid',

  // Rome
  rim: 'rome',
  rome: 'rome',
  roma: 'rome',

  // Munich
  mnichov: 'munich',
  munchen: 'munich',
  munich: 'munich',

  // Prague
  praha: 'prague',
  prag: 'prague',
  praga: 'prague',
  prague: 'prague',

  // Warsaw / Krakow
  varsava: 'warsaw',
  warsaw: 'warsaw',
  warschau: 'warsaw',
  warszawa: 'warsaw',
  krakov: 'krakow',
  krakow: 'krakow',
  krakau: 'krakow'
};

const SYNS = {
  prague: ['praha', 'prague', 'prag', 'praga', 'prága'],
  brno: ['brno', 'brünn'],
  vienna: ['wien', 'vienna', 'vídeň', 'viden', 'viedeň', 'wiedeń', 'bécs'],
  salzburg: SALZBURG_GEOGRAPHY.aliases,
  bratislava: ['bratislava', 'pressburg', 'pozsony'],
  berlin: ['berlin', 'berlín'],

  budapest: ['budapest', 'budapešť', 'budapeszt', 'budapesta'],
  munich: ['münchen', 'munchen', 'munich', 'mnichov'],
  krakow: ['krakow', 'kraków', 'krakov', 'krakau'],
  warsaw: ['warsaw', 'warszawa', 'warschau', 'varšava', 'varsava'],
  ostrava: ['ostrava', 'ostrawa', 'ostrau', 'osztrava'],
  pilsen: ['plzeň', 'plzen', 'pilsen'],

  london: ['london', 'londyn', 'londýn', 'londra', 'londen', 'londres'],
  paris: ['paris', 'paříž', 'pariz', 'paríž', 'parigi', 'paryż'],
  amsterdam: ['amsterdam', 'amsterodam'],
  madrid: ['madrid', 'madryt'],

  rome: ['rome', 'řím', 'rim', 'roma']
};

const LOCAL_CITY_FALLBACKS = {
  prague: { name: 'Prague', countryCode: 'CZ', lat: 50.0755, lon: 14.4378 },
  brno: { name: 'Brno', countryCode: 'CZ', lat: 49.1951, lon: 16.6068 },
  ostrava: { name: 'Ostrava', countryCode: 'CZ', lat: 49.8209, lon: 18.2625 },

  vienna: { name: 'Vienna', countryCode: 'AT', lat: 48.2082, lon: 16.3738 },
  salzburg: SALZBURG_GEOGRAPHY,
  berlin: { name: 'Berlin', countryCode: 'DE', lat: 52.52, lon: 13.405 },
  munich: { name: 'Munich', countryCode: 'DE', lat: 48.1351, lon: 11.582 },

  warsaw: { name: 'Warsaw', countryCode: 'PL', lat: 52.2297, lon: 21.0122 },
  krakow: { name: 'Kraków', countryCode: 'PL', lat: 50.0647, lon: 19.945 },

  budapest: { name: 'Budapest', countryCode: 'HU', lat: 47.4979, lon: 19.0402 },

  london: { name: 'London', countryCode: 'GB', lat: 51.5072, lon: -0.1276 },
  paris: { name: 'Paris', countryCode: 'FR', lat: 48.8566, lon: 2.3522 },
  amsterdam: { name: 'Amsterdam', countryCode: 'NL', lat: 52.3676, lon: 4.9041 },
  dublin: { name: 'Dublin', countryCode: 'IE', lat: 53.3498, lon: -6.2603 },

  madrid: { name: 'Madrid', countryCode: 'ES', lat: 40.4168, lon: -3.7038 },
  barcelona: { name: 'Barcelona', countryCode: 'ES', lat: 41.3874, lon: 2.1686 },

  milan: { name: 'Milan', countryCode: 'IT', lat: 45.4642, lon: 9.19 },
  rome: { name: 'Rome', countryCode: 'IT', lat: 41.9028, lon: 12.4964 }
};

const synToKey = new Map(
  Object.entries(SYNS).flatMap(([key, arr]) => arr.map((v) => [stripDiacritics(v), key]))
);

function getPrimaryCountryForCityKey(queryKey = '') {
  return String(LOCAL_CITY_FALLBACKS[queryKey]?.countryCode || '').toUpperCase();
}

const collapseToBaseCity = (name) => {
  if (!name) return name;

  let s = String(name).trim();

  s = s.replace(/\s*[-–]\s*.+$/, '');
  s = s.split(',')[0].trim();
  s = s.replace(/\s+(?:\d+|[IVXLCDM]+)\.?$/i, '').trim();
  s = s.replace(/\s+\d+\s*-.+$/i, '').trim();
  s = s.replace(/^paris\s+\d+\w?\b.*$/i, 'Paris');
  s = s.replace(/^london\s+(borough|zone)\b.*$/i, 'London');

  return s;
};

const normCityKey = (name) => {
  const base = collapseToBaseCity(name);
  const n = stripDiacritics(base);

  return synToKey.get(n) || n;
};

function buildQueryContext(qRaw) {
  const qn = stripDiacritics(qRaw);
  const qCompact = compact(qRaw);
  const canonFromExonym = EXONYM_TO_CANON[qn] || EXONYM_TO_CANON[qCompact] || null;

  const queryKey =
    synToKey.get(qn) ||
    synToKey.get(qCompact) ||
    (canonFromExonym ? synToKey.get(stripDiacritics(canonFromExonym)) : '') ||
    canonFromExonym ||
    '';

  const querySynonyms = queryKey && SYNS[queryKey]
    ? SYNS[queryKey]
    : [];

  const primaryCountry = getPrimaryCountryForCityKey(queryKey);

  const candidateVariants = Array.from(
    new Set([qRaw, qn, canonFromExonym, ...querySynonyms].filter(Boolean))
  );

  const isStrictKnownCity = !!(queryKey && primaryCountry);

  const isRelevantName = (name) => {
    const nameKey = normCityKey(name);

    // For exact known city query, do not let TM noise through.
    // Example: Paris -> only city-key paris, not "Paris France" or unrelated Paris venue labels.
    if (isStrictKnownCity) {
      return nameKey === queryKey;
    }

    if (queryKey && nameKey === queryKey) return true;

    const ln = stripDiacritics(collapseToBaseCity(name));

    return candidateVariants.some((c) => {
      const cn = stripDiacritics(c);
      return ln.startsWith(cn) || ln.includes(cn);
    });
  };

  return {
    qn,
    qCompact,
    canonFromExonym,
    queryKey,
    querySynonyms,
    primaryCountry,
    isStrictKnownCity,
    candidateVariants,
    isRelevantName
  };
}

function makeCityListFromBucket(bucket, { qn, queryKey, size }) {
  const itemsRaw = Array.from(bucket.values()).map((x) => {
    const ln = stripDiacritics(x.namePref);
    const starts = ln.startsWith(qn);
    const contains = !starts && ln.includes(qn);
    const sameSynonymGroup = queryKey && normCityKey(x.namePref) === queryKey;

    const boost =
      (sameSynonymGroup ? 12 : 0) +
      (starts ? 10 : 0) +
      (contains ? 5 : 0);

    return { ...x, score: (x.score || 0) + boost };
  });

  return itemsRaw
    .sort((a, b) => b.score - a.score || a.namePref.localeCompare(b.namePref))
    .slice(0, size)
    .map((x) => ({
      type: 'city',
      kind: 'city',
      label: x.namePref,
      value: x.namePref,
      name: x.namePref,
      city: x.namePref,
      countryCode: x.countryCode,
      lat: x.lat,
      lon: x.lon,
      score: x.score,
      source: x.source || 'ticketmaster'
    }));
}

function mergeItems(countryItems = [], cityItems = [], size = 10) {
  const out = [];
  const seen = new Set();

  for (const item of [...countryItems, ...cityItems]) {
    if (!item) continue;

    const type = item.type || item.kind || (item.city ? 'city' : 'country');
    const label = item.label || item.name || item.city || item.value || '';
    const cc = String(item.countryCode || '').toUpperCase();

    if (!label && type !== 'country') continue;

    const key = type === 'country'
      ? `country|${cc}`
      : `city|${compact(label)}|${cc}`;

    if (seen.has(key)) continue;

    seen.add(key);
    out.push(item);
  }

  return out.slice(0, size);
}

export const legacyHandler = async (event, { cacheOnly = false } = {}) => {
  try {
    if (!acceptsTicketmasterRequest(event)) return json(403, { items: [], error: 'Origin not allowed' });
    if (event?.httpMethod === 'OPTIONS') {
      return {
        statusCode: 204,
        headers: { 'content-length': '0' },
        body: ''
      };
    }

    if (event?.httpMethod !== 'GET') {
      return json(405, { items: [], error: 'Method not allowed' });
    }

    const API_KEY =
      process.env.TM_API_KEY ||
      process.env.TICKETMASTER_API_KEY;

    const BASE =
      (process.env.TM_BASE_URL || 'https://app.ticketmaster.com/discovery/v2').replace(/\/+$/, '');

    const url = new URL(
      event?.rawUrl ||
      `http://local/?${new URLSearchParams(event?.queryStringParameters || {}).toString()}`
    );

    if (!validTicketmasterCityQuery(Object.fromEntries(url.searchParams))) {
      return json(400, { items: [], error: 'Invalid query parameters' });
    }

    const uiLocaleRaw = (url.searchParams.get('locale') || 'en').trim();
    const uiLocale = uiLocaleRaw.toLowerCase();
    const tmLocale = mapLangToTm(uiLocale);

    const qRaw = (url.searchParams.get('keyword') || '').trim();
    const qn = stripDiacritics(qRaw);

    if (qn.length < 2) return json(200, { items: [] });

    const ccParamRaw = (url.searchParams.get('countryCode') || url.searchParams.get('countryCodes') || '').trim();
    const allowedSet = parseAllowedCountryCodes(ccParamRaw);
    const isAllowedCC = makeCcChecker(allowedSet);

    const size = Math.max(1, Math.min(50, parseInt(url.searchParams.get('size') || '10', 10)));

    const ctx = buildQueryContext(qRaw);

    const cacheKey = JSON.stringify({
      l: tmLocale,
      ui: uiLocale,
      q: qRaw.normalize('NFC').toLowerCase(),
      cc: Array.from(allowedSet.values()).sort().join(','),
      s: size,
      strictCity: ctx.isStrictKnownCity ? `${ctx.queryKey}|${ctx.primaryCountry}` : '',
      exactCountry: exactCountryCodeForKeyword(qRaw, isAllowedCC) || ''
    });

    const cached = cacheGet(cacheKey);
    if (cached) return json(200, cached, { 'x-ajsee-city-status': 'complete' });

    // Exact country query should not be mixed with noisy TM city results.
    // Example: France -> only country FR, not city "France" GB/IE.
    const exactCountryCode = exactCountryCodeForKeyword(qRaw, isAllowedCC);

    if (exactCountryCode) {
      const payload = {
        items: [countryItemForCode(exactCountryCode, uiLocale, 20000)].slice(0, size)
      };

      cacheSet(cacheKey, payload);
      return json(200, payload);
    }

    const countryItems = countrySuggestionsForKeyword(qRaw, uiLocale, isAllowedCC, size);
    const bucket = new Map();

    const add = (name, countryCode, lat, lon, w = 1, source = 'ticketmaster') => {
      if (!name || !ctx.isRelevantName(name)) return;

      const cc = String(countryCode || '').toUpperCase().slice(0, 2);
      if (!isAllowedCC(cc)) return;

      // Strict known-city queries are locked to their primary country.
      // Example: Paris -> FR only, Budapest -> HU only.
      if (ctx.isStrictKnownCity && ctx.primaryCountry && cc !== ctx.primaryCountry) {
        return;
      }

      // TM sometimes emits synthetic venue labels with 0/0 coordinates.
      // We keep local fallback without coords check, but reject broken TM geo noise.
      if (source === 'ticketmaster' && !hasUsableCoords(lat, lon)) {
        return;
      }

      const base = collapseToBaseCity(name);
      const key = `${normCityKey(base)}|${cc}`;

      const cur = bucket.get(key) || {
        namePref: base,
        countryCode: cc,
        lat: undefined,
        lon: undefined,
        score: 0,
        source
      };

      cur.score += w;

      if (hasUsableCoords(lat, lon) && !hasUsableCoords(cur.lat, cur.lon)) {
        cur.lat = Number(lat);
        cur.lon = Number(lon);
      }

      const bestNow = stripDiacritics(cur.namePref);
      const candN = stripDiacritics(base);
      const better =
        (candN.startsWith(qn) && !bestNow.startsWith(qn)) ||
        (base.length < cur.namePref.length && (candN.startsWith(qn) === bestNow.startsWith(qn)));

      if (better) cur.namePref = base;

      bucket.set(key, cur);
    };

    const addLocalFallbacks = () => {
      const keys = new Set();

      if (ctx.queryKey) keys.add(ctx.queryKey);

      const directKey = synToKey.get(qn) || synToKey.get(ctx.qCompact);
      if (directKey) keys.add(directKey);

      if (ctx.canonFromExonym) {
        const canonKey = synToKey.get(stripDiacritics(ctx.canonFromExonym)) || ctx.canonFromExonym;
        if (canonKey) keys.add(canonKey);
      }

      for (const key of keys) {
        const fallback = LOCAL_CITY_FALLBACKS[key];
        if (!fallback) continue;

        if (!isAllowedCC(fallback.countryCode)) continue;

        add(
          fallback.name,
          fallback.countryCode,
          fallback.lat,
          fallback.lon,
          80,
          'local-city'
        );
      }
    };

    addLocalFallbacks();

    const currentPayload = () => ({
      items: mergeItems(countryItems, makeCityListFromBucket(bucket, {
        qn, queryKey: ctx.queryKey, size
      }), size)
    });
    const partial = () => ({ payload: currentPayload(), status: 'partial' });
    const reply = result => json(200, result.payload, { 'x-ajsee-city-status': result.status });

    // A strict known city already has an established local coordinate pair and
    // remote alternatives cannot improve its identity. Do not query upstream.
    if (ctx.isStrictKnownCity || bucket.size >= size) {
      const payload = currentPayload();
      cacheSet(cacheKey, payload);
      return reply({ payload, status: 'complete' });
    }

    // On admission storage failure never join or start remote work. Known
    // local places and fresh saved results above remain available.
    if (cacheOnly) {
      const payload = currentPayload();
      return payload.items.length
        ? reply({ payload, status: 'partial' })
        : json(503, { items: [], error: 'Ticketmaster temporarily unavailable' }, {
            'retry-after': '1', 'x-ajsee-city-status': 'partial'
          });
    }

    const pending = IN_FLIGHT.get(cacheKey);
    if (pending) return reply(await pending);
    if (!API_KEY || cooldownUntil > Date.now() || IN_FLIGHT.size >= CITY_MAX_IN_FLIGHT) {
      return reply(partial());
    }

    const collect = async () => {
      const deadline = performance.now() + CITY_TOTAL_MS;
      // Preserve direct city, keyword and event fallback before another locale.
      const plan = [
        ['/venues.json', { city: qRaw, size: Math.min(size * 2, 100) }, tmLocale],
        ['/venues.json', { keyword: qRaw, size: Math.min(size * 3, 100) }, tmLocale],
        ['/events.json', { keyword: qRaw, size: Math.min(size * 2, 100) }, tmLocale],
        ['/venues.json', { city: qn, size: Math.min(size * 2, 100) }, tmLocale === 'en-gb' ? 'en' : 'en-gb']
      ];
      for (const [path, params, locale] of plan.slice(0, CITY_MAX_CALLS)) {
        if (bucket.size >= size) break;
        const remaining = Math.floor(deadline - performance.now());
        if (remaining <= 0 || cooldownUntil > Date.now()) return partial();
        try {
          const u = new URL(BASE + path);
          u.search = new URLSearchParams({ apikey: API_KEY, locale, ...params });
          // The deadline covers headers AND the response body. A transport
          // ignoring AbortSignal still cannot hold the caller indefinitely.
          const result = await withRequestDeadline(async signal => {
            const response = await fetchTicketmasterGuarded(u.toString(), { headers: { accept: 'application/json' }, signal }, { maxWaitMs: 0 });
            if (response.status === 429) startCooldown(response);
            if (!response.ok) return null;
            return await response.json();
          }, Math.min(CITY_ATTEMPT_MS, remaining));
          if (!result || typeof result !== 'object' || Array.isArray(result)) return partial();
          const venues = path === '/events.json'
            ? (result._embedded?.events || []).flatMap(e => e?._embedded?.venues || [])
            : result._embedded?.venues || [];
          for (const v of venues) {
            add(v?.city?.name, v?.country?.countryCode || v?.country?.name,
              v?.location?.latitude, v?.location?.longitude, params.city ? 3 : 1);
          }
        } catch {
          console.warn('[citySuggest] Bounded upstream request failed');
          return partial();
        }
      }
      const payload = currentPayload();
      cacheSet(cacheKey, payload);
      return { payload, status: 'complete' };
    };

    // Register before any asynchronous transport starts; share only identical
    // locale, original query, country scope and size.
    const job = Promise.resolve().then(collect);
    IN_FLIGHT.set(cacheKey, job);
    try {
      return reply(await job);
    } finally {
      if (IN_FLIGHT.get(cacheKey) === job) IN_FLIGHT.delete(cacheKey);
    }
  } catch (err) {
    console.error('[ticketmasterCitySuggest] Request failed');
    return json(200, { items: [] }, { 'x-ajsee-city-status': 'partial' });
  }
};

// The Personal plan permits only two platform rules; reserve those for AI.
// This endpoint uses the shared application-level client and provider gates.
export default async function (request, context) {
  return runTicketmasterRequest(request, legacyHandler, { endpoint: 'cities', ip: context?.ip });
}

export const config = { path: '/.netlify/functions/ticketmasterCitySuggest' };
