// Historical AJSEE /go/ routes only. Frozen from the active rows of
// AJSEE Shortlinks (tab gid 0) on 2026-12-13. Do not generate new shortlinks.
// Keep routing through tmOutbound; do not copy raw URLs or historical click IDs.
const LEGACY_SHORTLINKS = [
  {"slug":"eros-ramazzotti","to":"https://www.ticketmaster.cz/event/eros-ramazzotti-una-storia-importante-tickets/1671836439","eid":"Z698xZu0Z16v_sOU8y","cc":"CZ","source":"ig_story","placement":"story_link"},
  {"slug":"night-of-the-jumps-freestyle-mx-world-championship","to":"https://www.ticketmaster.de/event/night-of-the-jumps-freestyle-mx-world-championship-tickets/1130441386","eid":"1130441386","cc":"DE","source":"ig_story","placement":"story_link"},
  {"slug":"event-Z698xZu0Z1kfbOyZv","to":"https://www.ticketmaster.cz/event/eric-johnson-texaphonic-europe-tour-2026-vstupenky/518839001","eid":"Z698xZu0Z1kfbOyZv","cc":"CZ","source":"ig_story","placement":"story_link"},
  {"slug":"event-518839001","to":"https://www.ticketmaster.cz/event/eric-johnson-texaphonic-europe-tour-2026-vstupenky/518839001","eid":"518839001","cc":"CZ","source":"ig_story","placement":"story_link"},
  {"slug":"cirque-du-soleil-alize","to":"https://www.ticketmaster.de/event/cirque-du-soleil-alize-tickets/1649065315","eid":"1649065315","cc":"DE","source":"ig_story","placement":"story_link"},
  {"slug":"event-1734180958","to":"https://www.ticketmaster.cz/event/zz-top-vstupenky/1734180958","eid":"1734180958","cc":"CZ","source":"ig_story","placement":"story_link"},
  {"slug":"1gy5a-mamma-mia-the-party","to":"https://theatre.ticketmaster.co.uk/book/1GY5A-mamma-mia-the-party/","eid":"1GY5A-mamma-mia-the-party","cc":"GB","source":"ig_story","placement":"story_link"},
  {"slug":"event-1439307617","to":"https://www.ticketmaster.cz/event/judas-priest-vstupenky/1439307617","eid":"1439307617","cc":"CZ","source":"ig_story","placement":"story_link"},
  {"slug":"event-57481343","to":"https://www.ticketmaster.cz/event/prague-lions-vs-nordic-storm--americky-fotbal-a-fanzona-v-praze-vstupenky/57481343","eid":"57481343","cc":"CZ","source":"ig_story","placement":"story_link"},
  {"slug":"event-1773640902","to":"https://www.ticketmaster.cz/event/tattoo-convention-prague-2026-nedele-2452026--vstupenky/1773640902","eid":"1773640902","cc":"CZ","source":"ig_story","placement":"story_link"},
  {"slug":"event-1143445342","to":"https://www.ticketmaster.cz/event/ne-yo--akon-nights-like-this-tour-2026-vstupenky/1143445342","eid":"1143445342","cc":"CZ","source":"ig_story","placement":"story_link"},
  {"slug":"event-929622841","to":"https://www.ticketmaster.cz/event/diana-ross-in-motion-tour-vstupenky/929622841","eid":"929622841","cc":"CZ","source":"ig_story","placement":"story_link"},
  {"slug":"event-970934490","to":"https://www.ticketmaster.cz/event/andre-rieu-in-prague-2026-vstupenky/970934490","eid":"970934490","cc":"CZ","source":"ig_story","placement":"story_link"},
  {"slug":"event-1773906550","to":"https://www.ticketmaster.cz/event/metalfest-open-air-2026-celofestivalova-vstupenka-5-762026-vstupenky/1773906550","eid":"1773906550","cc":"CZ","source":"ig_story","placement":"story_link"},
  {"slug":"event-1298739589","to":"https://www.ticketmaster.cz/event/bryan-adams-bare-bones-vstupenky/1298739589","eid":"1298739589","cc":"CZ","source":"ig_story","placement":"story_link"},
  {"slug":"event-856557635","to":"https://www.ticketmaster.cz/event/1000mods-vstupenky/856557635","eid":"856557635","cc":"CZ","source":"ig_story","placement":"story_link"},
  {"slug":"event-741921284","to":"https://www.ticketmaster.cz/event/new-model-army-vstupenky/741921284","eid":"741921284","cc":"CZ","source":"ig_story","placement":"story_link"},
  {"slug":"event-1900670727","to":"https://www.ticketmaster.cz/event/emeli-sande-live-in-prague-vstupenky/1900670727","eid":"1900670727","cc":"CZ","source":"ig_story","placement":"story_link"},
  {"slug":"haevn-terra-nova-tour","to":"https://www.ticketmaster.at/event/haevn-terra-nova-tour-tickets/1156236490","eid":"1156236490","cc":"AT","source":"ig_story","placement":"story_link"},
  {"slug":"cirque-du-soleil-alize-2","to":"https://www.ticketmaster.de/event/cirque-du-soleil-alize-tickets/458185163","eid":"458185163","cc":"DE","source":"ig_story","placement":"story_link"},
];

const FALLBACK_URL = 'https://ajsee.cz/events';

function redirect(location, statusCode = 302) {
  return {
    statusCode,
    headers: {
      Location: location,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    },
    body: '',
  };
}

function json(statusCode, data) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
    body: JSON.stringify(data),
  };
}

function cleanSlug(value = '') {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/^\/+|\/+$/g, '')
    .replace(/^go\//, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

function buildOutboundUrl(row) {
  const to = String(row.to || '').trim();

  if (!to) return '';

  let parsed;

  try {
    parsed = new URL(to);
  } catch {
    return '';
  }

  if (!/^https?:$/i.test(parsed.protocol)) {
    return '';
  }

  const qs = new URLSearchParams();
  qs.set('to', parsed.toString());

  if (row.eid) qs.set('eid', row.eid);
  if (row.cc) qs.set('cc', String(row.cc).toUpperCase());
  qs.set('source', row.source || 'ig_story');
  qs.set('placement', row.placement || 'shortlink');

  return `/.netlify/functions/tmOutbound?${qs.toString()}`;
}

export const handler = async (event) => {
  if (event.httpMethod !== 'GET') {
    return json(405, { error: 'Method not allowed' });
  }

  const q = event.queryStringParameters || {};
  const rawSlug =
    q.slug ||
    event.path.split('/').filter(Boolean).pop() ||
    '';

  const slug = cleanSlug(rawSlug);

  if (!slug) {
    return redirect(FALLBACK_URL);
  }

  try {
    const row = LEGACY_SHORTLINKS.find((item) => cleanSlug(item.slug) === slug);

    if (!row) {
      return redirect(FALLBACK_URL);
    }

    const outboundUrl = buildOutboundUrl(row);

    if (!outboundUrl) {
      return redirect(FALLBACK_URL);
    }

    return redirect(outboundUrl);
  } catch (err) {
    console.error('[go] shortlink error:', err);
    return redirect(FALLBACK_URL);
  }
};
