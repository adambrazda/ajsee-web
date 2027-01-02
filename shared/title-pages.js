// One permanent page per title and city, listing every current date. Pure
// selection and rendering; the builder supplies feeds, shell and output.
import { matchesCityIdentity } from './city/canonical.js';
import { ORIGIN } from './event-details/state.js';
import { BODY_TOKEN, HEAD_TOKEN } from './event-details/page.js';
import { installLandingExpiry } from './event-landing-expiry.js';
import { officialTitle } from '../src/event-official-title.js';
import { eventInventoryState, eventStock } from '../src/event-commerce.js';
import { eventLocalStart } from '../src/event-date-time.js';
import { eventDateBounds, eventStartInstant } from '../src/event-calendar.js';
import { resolveEventLocation } from '../src/event-location.js';
import { mergeExactCrossProviderOccurrences } from '../src/event-cross-provider-merge.js';
import { featuredEventTitle, isHomeFeaturedEligible } from '../src/home-featured-selection.js';
import { homeFeaturedTicketsHref } from '../src/home-featured.js';
import { partnerTicketLinkRel } from '../src/partner-outbound.js';
import { AMAZING_PLACES_BOOKING_URL, AMAZING_PLACES_EVENT_COUNTRIES } from './amazing-places.js';
import { TITLE_COPY, TITLE_LANGS, stockTime } from './title-pages-copy.js';
import STAY from '../content/event-detail-copy.json' with { type: 'json' };
import { escapeHtml as e, PARTNERS } from '../scripts/event-detail-pilot.mjs';

export const MIN_DESCRIPTION = 80;
export const GONE_ROUTE = '/akce-neni-v-nabidce/';
export const LIST_SLUG = 'vsechny-akce';
const HORIZON_DAYS = 400;
const SOLD = new Set(['offsale', 'soldout', 'sold-out', 'sold_out', 'unavailable']);
const sellers = { ...PARTNERS, smsticket: 'Ticket.cz' };
export const titleSlug = title => String(title || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/&/g, ' a ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '');
const prefix = lang => lang === 'cs' ? '' : '/' + lang;
export const titleRoute = (city, slug, lang = 'cs') => prefix(lang) + '/akce/' + city.slug + '/' + slug + '/';
export const goneRoute = lang => prefix(lang) + GONE_ROUTE;
const cityRoute = (city, lang) => prefix(lang) + '/akce/' + city.slug + '/';
const searchRoute = (city, lang) => (lang === 'cs' ? '/events' : prefix(lang) + '/events/') + '?' + new URLSearchParams({ city: city.name, cityCc: city.country });
// The language switcher sits in the prepared shell; its links are filled per page.
export const SWITCH_TOKEN = '/__title-page__/';
// Only fully translated pages may be indexed in another language. A foreign
// interface around a Czech seller text stays usable, but out of search engines.
export const sourceLanguage = city => city.country === 'SK' ? 'sk' : 'cs';
export const indexableLanguages = (page, city) => TITLE_LANGS.filter(lang => lang === 'cs' || lang === sourceLanguage(city) || page.texts?.[lang]);
const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
// Partner texts carry lost emoji ("? Sobota…") and are sometimes cut mid-sentence.
export function partnerText(value) {
  // A name on its own line followed by a lowercase continuation is one sentence.
  let text = String(value || '').replace(/\u200b/g, '').replace(/([^\s.!?:…])[ \t]*\n+[ \t]*(?=\p{Ll})/gu, '$1 ').split(/\n+/).map(line => clean(line.replace(/^\s*\?+\s+/, '').replace(/([.!?“"])\s*\?+\s*$/, '$1'))).filter(Boolean).join('\n');
  if (!/[.!?…“")]$/u.test(text)) {
    const end = Math.max(...['. ', '! ', '? ', '.\n', '!\n', '?\n'].map(mark => text.lastIndexOf(mark)));
    if (end + 1 >= MIN_DESCRIPTION) text = text.slice(0, end + 1);
  }
  return text;
}
const description = event => partnerText(typeof event.description === 'string' ? event.description : event.description?.cs || event.description?.sk);
const shouting = text => { const letters = text.match(/\p{L}/gu) || []; return letters.filter(c => c !== c.toLowerCase()).length > letters.length * 0.35; };
// The first real sentence introduces the title: slogans in capitals, credits,
// dates and calls to buy are passed over. The remainder stays in the body.
export function splitLead(text, title = '') {
  const lines = text.split('\n');
  const usable = part => part.length >= 45 && part.length <= 280 && /^["„“]?\p{Lu}/u.test(part) && !shouting(part) && titleSlug(part) !== titleSlug(title) && !/^(zakoupením|vstupenky|lineup|scénář|režie)/i.test(part);
  const result = (index, end) => ({ lead: lines[index].slice(0, end).trim(),
    paragraphs: [...lines.slice(0, index).filter(line => line.length >= 45 && !shouting(line)), lines[index].slice(end).trim(), ...lines.slice(index + 1)].filter(Boolean) });
  for (const [index, line] of lines.slice(0, 8).entries()) {
    let from = 0;
    for (const match of line.matchAll(/[.!?…]+["“”]?(?=\s+["„“]?\p{Lu}|$)/gu)) {
      const end = match.index + match[0].length, part = line.slice(from, end).trim();
      // Initials and degrees ("F. Sinatry, M. Chladila") do not end a sentence.
      if (/(^|\s)(\p{L}|[A-Z]h|sv|tzv|prof|dr|ing|mgr|např|r|č)\.$/iu.test(part)) continue;
      if (usable(part)) {
        const found = result(index, end);
        const before = line.slice(0, from).trim();
        return { lead: part, paragraphs: [...(before ? [before] : []), ...found.paragraphs] };
      }
      // A short opening ("Sportovní talk show.") continues; a slogan does not.
      if (part.length > 280 || shouting(part) || !/^["„“]?\p{Lu}/u.test(part) || part.length >= 45) from = end;
    }
  }
  const index = lines.slice(0, 3).findIndex(line => line.length >= 60 && usable(line));
  return index < 0 ? { lead: '', paragraphs: lines } : result(index, lines[index].length);
}
const formats = new Map();
const formatDate = (date, lang, options) => {
  const key = lang + JSON.stringify(options);
  if (!formats.has(key)) formats.set(key, new Intl.DateTimeFormat(TITLE_COPY[lang].locale, { timeZone: 'UTC', ...options }));
  return formats.get(key).format(new Date(date + 'T12:00:00Z'));
};
const dateLabel = (date, lang) => formatDate(date, lang, { day: 'numeric', month: 'long', year: 'numeric' });
const dayLabel = (date, lang) => formatDate(date, lang, { weekday: 'long' });
const money = ({ value, currency }, lang) => value.toLocaleString(TITLE_COPY[lang].locale, { maximumFractionDigits: 2 }) + '\u00a0' + (currency === 'EUR' ? '€' : 'Kč');
const price = event => ['CZK', 'EUR'].includes(event.price?.currency) && Number.isFinite(event.price.min) && event.price.min > (event.price.currency === 'CZK' ? 1 : 0)
  ? { value: event.price.min, currency: event.price.currency } : null;
const GENERIC_VENUE = new Set(['divadlo', 'theatre', 'praha', 'prague', 'brno', 'ostrava', 'plzen', 'bratislava', 'centrum', 'scena', 'kulturni', 'spolecenske', 'music', 'velky', 'maly', 'narodni']);
const venueWords = venue => new Set(titleSlug(venue).split('-').filter(word => word.length >= 5 && !GENERIC_VENUE.has(word)));
const sameVenue = (a, b) => a === b || [...venueWords(a)].some(word => venueWords(b).has(word));

// Own texts of one theatre's repertoire, attached only while every date is on its
// stages: a namesake elsewhere keeps the seller's text.
const venueKey = venue => titleSlug(venue).replace(/^ostrava-/, '');
export const repertoire = (stages, languages) => ({ city: stages.city, venues: stages.venues, performances: stages.titles, texts: { cs: stages.cs, ...languages } });
function ownTexts(config, city, group) {
  const texts = {}, editorial = config.editorial?.[city.slug + '/' + group.slug];
  const house = config.repertoires?.find(item => item.city === city.slug && group.rows.every(row => item.venues.some(venue => venueKey(venue) === venueKey(row.venue))));
  for (const lang of TITLE_LANGS) {
    const text = (lang === 'cs' ? editorial : editorial?.translations?.[lang]) || house?.texts[lang]?.titles[group.base];
    if (text) texts[lang] = text;
  }
  const performance = house?.performances[group.base];
  return { texts, spoken: performance ? Object.fromEntries(TITLE_LANGS.map(lang => [lang, { label: house.texts[lang].performance.label, text: house.texts[lang].performance[performance] }])) : {} };
}

// The same show on tour. Names often end with the town ("Crazy Show - Plzeň"),
// and one name can be different productions, so equal names alone are not enough:
// the seller must list one event, or both texts must tell the same story.
export function tourName(title, city) {
  const town = titleSlug(city), parts = clean(title).split(/\s+[–—|-]\s+|\s*\|\s*/).filter(part => titleSlug(part) !== town);
  const name = titleSlug(parts.join(' '));
  return town && name.endsWith('-' + town) ? name.slice(0, -town.length - 1) : name;
}
const storyWords = text => new Set(titleSlugWords(text).filter(word => word.length >= 5));
const titleSlugWords = text => String(text).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().split(/[^a-z0-9]+/);
export function sameShow(a, b) {
  if (a.partner === b.partner && a.show && a.show === b.show) return true;
  if (a.name !== b.name || a.text.length < MIN_DESCRIPTION || b.text.length < MIN_DESCRIPTION) return false;
  a.words ||= storyWords(a.text); b.words ||= storyWords(b.text);
  const [small, large] = a.words.size < b.words.size ? [a.words, b.words] : [b.words, a.words];
  return small.size >= 6 && [...small].filter(word => large.has(word)).length >= small.size * 0.6;
}
// Free seats of a date, where the seller publishes them. A sold-out date stays on
// the page, so that the visitor sees it instead of finding out at the seller.
const stockOf = (event, now) => {
  const stock = eventStock(event, now);
  return stock ? { stock: stock.status, stockAt: stock.observedAt } : {};
};
const ELSEWHERE_LIMIT = 8;
function addElsewhere(cities, eligible, deadlineOf, now) {
  const shows = new Map(), own = new Map(), byId = new Map();
  for (const city of cities) for (const title of city.titles) for (const row of title.rows) own.set(row.id, { city, title });
  for (const event of eligible) {
    // Ticketmaster describes ticketing terms, never the show.
    if (event.partner === 'ticketmaster') continue;
    const soldOut = stockOf(event, now).stock === 'sold_out';
    const location = resolveEventLocation(event), name = tourName(featuredEventTitle(event), location.actualCity);
    if (!name || !location.actualCity || !['CZ', 'SK'].includes(location.country)) continue;
    const { date, time } = eventLocalStart(event);
    const stop = { id: event.id, soldOut, name, town: titleSlug(location.actualCity), city: clean(location.actualCity), venue: clean(location.venueName), partner: event.partner, show: event.partner === 'colosseumticket' ? String(event.providerEventId || '') : '', text: description(event),
      date, time: time ? time.slice(0, 5) : '', href: homeFeaturedTicketsHref(event), startsAt: time ? new Date(eventStartInstant(event)).toISOString() : date,
      expiresAt: Math.min(deadlineOf(event), time ? eventStartInstant(event) : eventStartInstant({ date, time: '23:59', timezone: eventDateBounds(event).timezone })) };
    byId.set(event.id, stop);
    for (const key of new Set([name, stop.show && 'show:' + stop.show].filter(Boolean))) (shows.get(key) || shows.set(key, []).get(key)).push(stop);
  }
  for (const city of cities) for (const title of city.titles) {
    const stops = title.rows.map(row => byId.get(row.id)).filter(Boolean), towns = new Set(stops.map(stop => stop.town));
    const found = new Map();
    for (const other of new Set(stops.flatMap(stop => [...(shows.get(stop.name) || []), ...(stop.show ? shows.get('show:' + stop.show) || [] : [])]))) {
      if (other.soldOut || towns.has(other.town) || matchesCityIdentity(other.city, city.name) || !stops.some(stop => sameShow(stop, other))) continue;
      const known = found.get(other.town);
      if (!known || other.startsAt < known.startsAt) found.set(other.town, other);
    }
    title.elsewhere = [...found.values()].sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id)).slice(0, ELSEWHERE_LIMIT)
      .map(({ id, city: name, venue, partner, date, time, href, startsAt, expiresAt }) => {
        const target = own.get(id);
        return { id, city: name, venue, partner, date, time, href, startsAt, expiresAt, ...(target ? { citySlug: target.city.slug, slug: target.title.slug } : {}) };
      });
  }
}

export function selectTitlePages(events, config, { now = new Date(), categoryOf = () => 'stage', deadlineOf = () => Infinity } = {}) {
  // Colosseum omits the country of some venues; its market feed supplies it.
  const located = events.map(event => event.partner === 'colosseumticket' && event.sourceMarket && !resolveEventLocation(event).country
    ? { ...event, location: { ...event.location, country: event.sourceMarket } } : event);
  const eligible = mergeExactCrossProviderOccurrences(located.filter(event =>
    isHomeFeaturedEligible(event, { now, leadHours: 0, horizonDays: HORIZON_DAYS, allowSlovakColosseum: true }) && categoryOf(event) &&
    !SOLD.has(String(event.saleStatus || '').toLowerCase()) && !['sold_out', 'unavailable'].includes(eventInventoryState({ ...event, seats: undefined }, +now).status) && deadlineOf(event) > +now));
  // One name can be several productions (Hamlet at two theatres) or a generic
  // "Vánoční koncert". Different events with different texts at different venues
  // are separate titles, told apart by the venue.
  const uses = new Map(), shared = new Set();
  for (const event of eligible) for (const city of config.cities) {
    const location = resolveEventLocation(event);
    if (event.partner === 'ticketmaster' || location.country !== city.country || !matchesCityIdentity(location.actualCity, city.name)) continue;
    const key = city.slug + '/' + titleSlug(featuredEventTitle(event)), id = event.partner + (event.providerEventId || event.sourceId || event.id);
    const seen = uses.get(key) || uses.set(key, []).get(key);
    if (seen.some(use => use.id !== id && use.text !== description(event) && (use.partner === event.partner ? use.venue !== location.venueName : !sameVenue(use.venue, location.venueName)))) shared.add(key);
    seen.push({ id, partner: event.partner, venue: location.venueName, text: description(event) });
  }
  const cities = config.cities.filter(city => city.enabled).map(city => {
    const groups = new Map();
    for (const event of eligible) {
      const location = resolveEventLocation(event);
      if (location.country !== city.country || !matchesCityIdentity(location.actualCity, city.name)) continue;
      const base = titleSlug(featuredEventTitle(event));
      // Public dress rehearsals ("GENERÁLNÍ ZK. A3") only repeat the concert itself.
      if (/^generaln[a-z]*-zk/.test(base)) continue;
      const slug = shared.has(city.slug + '/' + base) ? titleSlug(base + ' ' + location.venueName) : base;
      if (!slug || slug === LIST_SLUG) continue;
      const { date, time } = eventLocalStart(event);
      const row = {
        id: event.id, date, time: time ? time.slice(0, 5) : '', partner: event.partner,
        href: homeFeaturedTicketsHref(event), price: price(event), venue: clean(location.venueName), street: clean(event.venue?.address?.street || event.address),
        ...stockOf(event, now), startsAt: time ? new Date(eventStartInstant(event)).toISOString() : date,
        // A date-only event stays listed through its whole local day.
        expiresAt: Math.min(deadlineOf(event), time ? eventStartInstant(event) : eventStartInstant({ date, time: '23:59', timezone: eventDateBounds(event).timezone }))
      };
      const group = groups.get(slug) || { slug, base, title: officialTitle(clean(featuredEventTitle(event))), category: categoryOf(event), rows: [], sources: [] };
      group.musical ||= Boolean(event.taxonomy?.genres?.includes('musical'));
      group.rows.push(row);
      // Ticketmaster notes are ticketing terms, often in English: not a description.
      group.sources.push({ text: event.partner === 'ticketmaster' ? '' : description(event), image: event.imageOriginal || event.image, partner: event.partner, key: row.startsAt + event.id });
      groups.set(slug, group);
    }
    const listed = [...groups.values()].map(({ sources, ...group }) => {
      group.rows.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id));
      // The longest supplied text wins; ties are deterministic between builds.
      const best = sources.sort((a, b) => b.text.length - a.text.length || a.key.localeCompare(b.key))[0];
      return { ...group, description: best.text, describedBy: best.partner, image: best.image, ...ownTexts(config, city, group) };
    }).map(group => ({ ...group, page: Boolean(group.image && (group.texts.cs || group.description.length >= MIN_DESCRIPTION)) }))
      .sort((a, b) => a.title.localeCompare(b.title, 'cs') || a.slug.localeCompare(b.slug));
    // The list is complete; only titles with a real description get a page.
    const titles = listed.filter(group => group.page), slugs = new Set(titles.map(title => title.slug));
    // Addresses survive when a namesake at another venue appears or ends.
    const aliases = new Map();
    for (const title of titles) {
      if (title.slug !== title.base) { if (!slugs.has(title.base)) aliases.set(title.base, LIST_SLUG); continue; }
      for (const venue of new Set(title.rows.map(row => row.venue))) {
        const former = titleSlug(title.base + ' ' + venue);
        if (former !== title.slug && !slugs.has(former)) aliases.set(former, title.slug);
      }
    }
    return { ...city, titles, listed, aliases: [...aliases] };
  });
  addElsewhere(cities, eligible, deadlineOf, now);
  return cities;
}

const icon = path => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
const ARROW = icon('<path d="M7 17 17 7M7 7h10v10"/>');
const CHEVRON = icon('<path d="m9 5 7 7-7 7"/>');
const PLACE = icon('<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>');
const SPEECH = icon('<path d="M20 15a3 3 0 0 1-3 3H9l-5 4V6a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3Z"/>');
const crumbs = (items, label) => `<nav class="detail-breadcrumbs" aria-label="${e(label)}">${items.map(([label, href]) => href ? `<a href="${e(href)}">${e(label)}</a>${CHEVRON}` : `<span aria-current="page">${e(label)}</span>`).join('')}</nav>`;
const json = value => JSON.stringify(value).replace(/</g, '\\u003c');
const STYLE = `<style data-title-pages>
.title-dates{list-style:none;margin:0 0 20px;padding:0}.title-dates li{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid var(--aj-border-strong,#cde)}
.title-dates time{display:block;font-weight:700;color:var(--aj-text-strong,#10283f)}.title-dates span{display:block;color:var(--aj-text-secondary,#5b7187);font-size:.9rem}
.title-page .title-dates .title-buy{display:inline-flex;align-items:center;gap:6px;min-height:44px;padding:0 16px;border-radius:999px;background:var(--detail-button,#173b47);color:var(--detail-button-text,#fff);font-weight:600;text-decoration:none;white-space:nowrap}.title-buy svg{width:16px;height:16px}.title-buy:focus-visible{outline:3px solid var(--aj-focus,#07c);outline-offset:3px}
.title-az{columns:2;column-gap:48px;margin:32px 0 48px}.title-az section{break-inside:avoid-column;margin-bottom:24px}.title-az h2{font-size:1.2rem;margin:0 0 4px}.title-az ul{list-style:none;margin:0;padding:0}.title-az li{padding:9px 0;border-bottom:1px solid var(--aj-border-strong,#dde8f2);break-inside:avoid}.title-az a{font-weight:600;color:var(--aj-accent-text,#005fa3)}.title-az span{display:block;color:var(--aj-text-secondary,#5b7187);font-size:.92rem;margin-top:3px}
.title-find{margin:28px 0 8px}.title-find>label{display:block;font-weight:600;margin-bottom:8px}.title-find input[type=search]{width:100%;max-width:560px;min-height:52px;padding:0 20px;border:1px solid var(--aj-border-strong,#b9cbd8);border-radius:999px;background:var(--detail-surface,#fff);color:inherit;font:inherit}.title-find input[type=search]:focus-visible{outline:3px solid var(--aj-focus,#07c);outline-offset:2px}
.title-find fieldset{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0 0;padding:0;border:0;min-width:0}.title-find legend{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}.title-find fieldset label{position:relative;display:inline-flex}.title-find fieldset input{position:absolute;opacity:0;inset:0}.title-find fieldset span{display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border:1px solid var(--aj-border-strong,#b9cbd8);border-radius:999px;cursor:pointer}.title-find fieldset input:checked+span{background:var(--detail-button,#173b47);border-color:var(--detail-button,#173b47);color:var(--detail-button-text,#fff)}.title-find fieldset input:focus-visible+span{outline:3px solid var(--aj-focus,#07c);outline-offset:2px}
.title-find[hidden],.title-az [hidden],.title-none[hidden]{display:none}.title-none{margin:24px 0}
/* The artwork stays complete and is never enlarged; its own blurred colours fill the frame. */
.title-page .detail-image-wrap{position:relative;border:0}.title-page .detail-image{position:relative;object-fit:scale-down}.title-page .title-fill{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;filter:blur(24px) brightness(.75);transform:scale(1.2)}.title-page .title-dates li:last-child{border-bottom:0}.title-page .title-all{margin:18px 0 0}
.title-page .title-dates .title-stock{display:flex;align-items:center;gap:7px;margin-top:3px}.title-stock::before{content:"";flex:none;width:9px;height:9px;border-radius:50%;background:#1f8a50}.title-stock[data-stock=limited]::before{background:#d98200}.title-stock[data-stock=last]::before{background:#d43c47}.title-stock[data-stock=last]{font-weight:600}.title-sold{display:inline-flex;align-items:center;min-height:44px;padding:0 4px;color:var(--aj-text-secondary,#5b7187);font-weight:600;white-space:nowrap}.title-all-sold{margin:0 0 8px;font-weight:600}
.title-elsewhere .title-dates{display:grid;grid-template-columns:1fr 1fr;column-gap:48px;margin:0}.title-elsewhere strong{display:block;color:var(--aj-text-strong,#10283f)}.title-elsewhere time{display:inline;font-weight:inherit;color:inherit}.title-elsewhere .title-buy{display:inline-flex;flex:none;align-items:center;gap:6px;min-height:44px;padding:0 16px;border-radius:999px;background:var(--detail-button,#173b47);color:var(--detail-button-text,#fff);font-weight:600;text-decoration:none;white-space:nowrap}
@media(max-width:760px){.title-az{columns:1}.title-elsewhere .title-dates{grid-template-columns:1fr}}</style>`.replace(/\n/g, '');

export function renderDocument(shell, { lang, path, title, summary, body, schema = [], image = '', indexed = ['cs'], robots = indexed.includes(lang) ? '' : 'noindex, follow' }) {
  if (!shell.includes(HEAD_TOKEN) || !shell.includes(BODY_TOKEN)) throw Error('Missing event page shell');
  const canonical = ORIGIN + path(lang);
  const alternates = robots || indexed.length < 2 ? '' : [...indexed, 'x-default'].map(code => `<link rel="alternate" hreflang="${code}" href="${e(ORIGIN + path(code === 'x-default' ? 'cs' : code))}">`).join('');
  const head = `<title>${e(title)}</title><meta name="description" content="${e(summary)}">${robots ? `<meta name="robots" content="${robots}">` : `<link rel="canonical" href="${e(canonical)}">${alternates}`}
    <meta property="og:type" content="website"><meta property="og:locale" content="${TITLE_COPY[lang].locale.replace('-', '_')}"><meta property="og:title" content="${e(title)}"><meta property="og:description" content="${e(summary)}">${robots ? '' : `<meta property="og:url" content="${e(canonical)}">`}${image ? `<meta property="og:image" content="${e(image)}">` : ''}
    ${schema.length ? `<script type="application/ld+json">${json({ '@context': 'https://schema.org', '@graph': schema })}</script>` : ''}${STYLE}`;
  return TITLE_LANGS.reduce((html, code) => html.replaceAll(SWITCH_TOKEN + code, path(code)), shell).replace('data-page="event-detail"', 'data-page="event-landing"').replace(HEAD_TOKEN, () => head)
    .replace(BODY_TOKEN, () => `<a class="skip-link" href="#main">${e(TITLE_COPY[lang].skip)}</a><main class="detail-main" id="main" tabindex="-1"><div class="detail-container">${body}</div></main>`);
}
const excerpt = text => text.length > 160 ? text.slice(0, 157).replace(/\s+\S*$/u, '') + '…' : text;

// Tickets carry the original name, so a translated one only accompanies it.
const translatedName = (page, lang) => { const name = page.texts?.[lang]?.name; return name && !titleSlug(page.title).startsWith(titleSlug(name)) ? name : ''; };

export function relatedTitles(city, current) {
  // Alphabetical neighbours of the same kind: stable unless the offer changes.
  const same = city.titles.filter(title => title.category === current.category);
  const at = same.indexOf(current);
  return same.length < 2 ? [] : Array.from({ length: Math.min(4, same.length - 1) }, (_, i) => same[(at + 1 + i) % same.length]);
}

export function renderTitlePage(shell, city, page, { now = new Date(), lang = 'cs' } = {}) {
  const t = TITLE_COPY[lang], place = t.place[city.slug], stay = STAY[lang].labels;
  const rows = page.rows.filter(row => row.expiresAt > +now);
  if (!rows.length) throw Error('Title page without a current date: ' + page.slug);
  const path = code => titleRoute(city, page.slug, code), canonical = ORIGIN + path(lang), cityHref = cityRoute(city, lang), listHref = titleRoute(city, LIST_SLUG, lang);
  const written = page.texts[lang], name = translatedName(page, lang), named = name ? `${name} (${page.title})` : page.title;
  const heading = written?.heading || named;
  const spoken = page.spoken?.[lang];
  const kind = t.kinds[page.musical ? 'musical' : page.category];
  const venues = [...new Set(rows.map(row => row.venue).filter(Boolean))];
  // Other languages open with a plain translated line and keep the seller's
  // original description, marked as such, in the body.
  const source = sourceLanguage(city), native = lang === 'cs' || lang === source, sourceAttribute = lang === source ? '' : ` lang="${source}"`;
  // An automatic translation serves visitors; it does not make a page indexable.
  const auto = !written && !native && page.auto?.[lang] || '';
  const own = written || (native || auto ? splitLead(auto || page.description, page.title) : { lead: '', paragraphs: page.description.split('\n') });
  const lead = own.lead || `${kind} ${place}${venues.length === 1 ? ' · ' + venues[0] : ''}`;
  const seller = sellers[page.describedBy];
  const open = rows.filter(row => row.stock !== 'sold_out'), stocked = rows.find(row => row.stock);
  const prices = open.map(row => row.price).filter(Boolean);
  const single = rows.length === 1, severalSellers = new Set(rows.map(row => row.partner)).size > 1;
  const last = rows.at(-1);
  const list = rows.map(row => `<li data-landing-expires="${row.expiresAt}"><div><time datetime="${e(row.startsAt)}">${dateLabel(row.date, lang)}</time><span>${dayLabel(row.date, lang)}${row.time ? ' · ' + e(row.time) : ''}${venues.length > 1 && row.venue ? ' · ' + e(row.venue) : ''}${severalSellers ? ' · ' + e(sellers[row.partner]) : ''}</span>${row.stock && row.stock !== 'sold_out' ? `<span class="title-stock" data-stock-note data-stock="${row.stock}">${e(t.stock[row.stock])}</span>` : ''}</div>
      ${row.stock === 'sold_out' ? `<strong class="title-sold">${e(t.stock.sold_out)}</strong></li>` : `<a class="title-buy" href="${e(row.href)}" target="_blank" rel="${partnerTicketLinkRel(row.href, row.partner)}" aria-label="${e(t.tickets)} · ${e(page.title)} · ${dateLabel(row.date, lang)} · ${e(sellers[row.partner])}" data-placement="event_landing" data-partner="${e(row.partner)}" data-event-id="${e(row.id)}" data-event-title="${e(page.title)}" data-event-city="${e(city.name)}">${e(t.tickets)}${ARROW}</a></li>`}`).join('');
  const allSold = open.length ? '' : `<p class="title-all-sold">${e(t.allSold)}</p>`;
  const verify = () => `<p><a class="detail-text-link" href="${e(rows[0].href)}" target="_blank" rel="${partnerTicketLinkRel(rows[0].href, rows[0].partner)}" data-placement="event_landing" data-partner="${e(rows[0].partner)}" data-event-id="${e(rows[0].id)}" data-event-title="${e(page.title)}" data-event-city="${e(city.name)}">${e(t.verify(sellers[rows[0].partner]))}${ARROW}</a></p>`;
  // The Colosseum export lists at most five upcoming dates of a title.
  const more = rows.filter(row => row.partner === 'colosseumticket').length >= 5 && last.partner === 'colosseumticket' ? `<p><a class="detail-text-link" href="${e(last.href)}" target="_blank" rel="${partnerTicketLinkRel(last.href, last.partner)}" data-placement="event_landing" data-partner="colosseumticket" data-event-id="${e(last.id)}" data-event-title="${e(page.title)}" data-event-city="${e(city.name)}">${e(t.more(sellers.colosseumticket))}${ARROW}</a></p>` : '';
  const names = [...new Set(rows.map(row => sellers[row.partner]))].join(t.and);
  const related = relatedTitles(city, page);
  const body = `${crumbs([['AJSEE', prefix(lang) + '/'], [t.cityEvents(place), cityHref], [page.title]], t.breadcrumb)}
    <header class="detail-heading"><p class="detail-eyebrow">${e(kind)}<span aria-hidden="true">·</span>${e(t.city[city.slug])}</p><h1 class="detail-title">${e(heading)}</h1><p class="detail-lead">${e(lead)}</p></header>
    <div class="detail-layout title-page">
      <figure class="detail-artwork"><div class="detail-image-wrap"><img class="title-fill" src="${e(page.image)}" alt="" aria-hidden="true" decoding="async"><img class="detail-image" src="${e(page.image)}" alt="${e(t.visual(page.title))}" decoding="async" loading="eager" fetchpriority="high"></div><figcaption>${e(t.material(seller))}</figcaption></figure>
      <aside class="detail-panel" data-landing-upcoming data-landing-empty-message="${e(t.past(place))}" aria-labelledby="dates-title"><h2 id="dates-title">${e(single ? t.single : t.dates)}</h2>
        <ul class="title-dates" data-landing-grid>${list}</ul>
        <div class="detail-ticket" data-landing-note>${prices.length ? `<p class="detail-price">${e(t.from(money(prices.reduce((low, next) => next.value < low.value ? next : low), lang)))}</p>` : ''}${allSold}${more || (open.length ? '' : verify())}${open.length ? `<p class="detail-purchase-note">${e(t.buy(names))}</p>` : ''}${stocked ? `<p class="detail-purchase-note" data-stock-note data-stock-at="${Date.parse(stocked.stockAt)}">${e(t.stockAt(sellers[stocked.partner], stockTime(stocked.stockAt, lang)))}</p>` : ''}<p class="detail-affiliate-note">${e(t.affiliate)}</p></div>
        ${venues.length === 1 || spoken?.text ? `<dl class="detail-facts">${venues.length === 1 ? `<div class="detail-fact"><dt>${PLACE}${e(t.where)}</dt><dd>${e(venues[0])}<span>${e(rows[0].street && !rows[0].street.includes(city.name) ? rows[0].street + ', ' + city.name : rows[0].street || city.name)}</span></dd></div>` : ''}${spoken?.text ? `<div class="detail-fact"><dt>${SPEECH}${e(spoken.label)}</dt><dd>${e(spoken.text)}</dd></div>` : ''}</dl>` : ''}
        ${AMAZING_PLACES_EVENT_COUNTRIES.includes(city.country) ? `<div class="detail-stay"><h3>${e(stay.stayTitle)}</h3><p id="stay-note">${e(stay.stayNote)}</p><a class="detail-text-link" href="${e(AMAZING_PLACES_BOOKING_URL)}" target="_blank" rel="sponsored noopener" hreflang="cs" aria-describedby="stay-note" data-placement="event_landing" data-event-title="${e(page.title)}" data-event-city="${e(city.name)}">${e(stay.stayLink)}${ARROW}</a></div>` : ''}
        <p class="title-all"><a class="detail-text-link" data-landing-catalogue href="${listHref}">${e(t.allIn(place))}</a></p></aside>
      <section class="detail-editorial" aria-labelledby="about-title"><h2 id="about-title">${e(t.about)}</h2>${(own.paragraphs.length ? own.paragraphs : [own.lead]).map(text => `<p${written || auto ? '' : sourceAttribute}>${e(text)}</p>`).join('')}${written ? '' : `<p class="detail-price-note">${e(lang === source ? t.by(seller) : auto ? t.byAuto(seller) : t.byOriginal(seller))}</p>`}</section>
    </div>
    <script>(${installLandingExpiry.toString()})(document);${stocked ? `(${installStockExpiry.toString()})(document);` : ''}</script>
    ${elsewhereSection(page, lang, now)}
    ${related.length ? `<section class="detail-related" aria-labelledby="related-title"><div class="detail-related-heading"><h2 id="related-title">${e(t.related(place))}</h2><a class="detail-text-link" href="${listHref}">${e(t.all)}</a></div><div class="detail-related-grid">${related.map(item => `<article class="detail-related-card"><h3>${e(item.title)}</h3><p>${e([translatedName(item, lang), item.rows[0].venue || city.name].filter(Boolean).join(' · '))}</p><a class="detail-text-link" href="${titleRoute(city, item.slug, lang)}" aria-label="${e(t.open)} · ${e(item.title)}">${e(t.open)}</a></article>`).join('')}</div></section>` : ''}`;
  const title = t.pageTitle(named, t.city[city.slug]);
  const summary = excerpt(written?.lead || (native ? `${page.title} ${place}: ${page.description.replace(/\n/g, ' ')}` : `${page.title} · ${lead}`));
  const schema = [...rows.map(row => ({
    '@type': 'Event', '@id': canonical + '#' + encodeURIComponent(row.id), name: page.title, ...(name ? { alternateName: name } : {}), startDate: row.startsAt, url: canonical, image: [page.image],
    description: written?.lead || page.description.replace(/\n/g, ' '), eventStatus: 'https://schema.org/EventScheduled', eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    location: { '@type': 'Place', name: row.venue || city.name, address: { '@type': 'PostalAddress', addressLocality: city.name, addressCountry: city.country, ...(row.street ? { streetAddress: row.street } : {}) } },
    ...(row.price ? { offers: { '@type': 'Offer', url: new URL(row.href, ORIGIN).href, price: row.price.value, priceCurrency: row.price.currency, ...(row.stock === 'sold_out' ? { availability: 'https://schema.org/SoldOut' } : {}) } } : {})
  })), { '@type': 'BreadcrumbList', itemListElement: [['AJSEE', ORIGIN + prefix(lang) + '/'], [t.cityEvents(place), ORIGIN + cityHref], [page.title, canonical]].map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })) }];
  const indexed = indexableLanguages(page, city);
  return renderDocument(shell, { lang, path, title, summary, body, schema: indexed.includes(lang) ? schema : [], image: page.image, indexed });
}

// Serialised into the page: after a missed nightly build old figures disappear.
export function installStockExpiry(document) {
  const note = document.querySelector('[data-stock-at]');
  if (note && !(Date.now() - Number(note.dataset.stockAt) < 26 * 3600000)) for (const node of document.querySelectorAll('[data-stock-note]')) node.remove();
}
// Serialised into the page: a page kept open or cached never offers a past date.
export function installElsewhereExpiry(document) {
  const section = document.querySelector('[data-title-elsewhere]');
  if (!section) return;
  const refresh = () => {
    for (const row of section.querySelectorAll('[data-expires]')) if (!(Number(row.dataset.expires) > Date.now())) row.remove();
    section.hidden = !section.querySelector('[data-expires]');
  };
  document.defaultView.addEventListener('pageshow', refresh);
  refresh();
}
function elsewhereSection(page, lang, now) {
  const t = TITLE_COPY[lang], stops = (page.elsewhere || []).filter(stop => stop.expiresAt > +now);
  if (!stops.length) return '';
  return `<section class="detail-related title-elsewhere" data-title-elsewhere aria-labelledby="elsewhere-title"><div class="detail-related-heading"><h2 id="elsewhere-title">${e(t.elsewhere)}</h2></div><ul class="title-dates">${stops.map(stop => {
    const city = t.city[stop.citySlug] || stop.city, when = dateLabel(stop.date, lang);
    const link = stop.slug
      ? `<a class="title-buy" href="${titleRoute({ slug: stop.citySlug }, stop.slug, lang)}" aria-label="${e(t.tickets)} · ${e(page.title)} · ${e(city)}">${e(t.tickets)}</a>`
      : `<a class="title-buy" href="${e(stop.href)}" target="_blank" rel="${partnerTicketLinkRel(stop.href, stop.partner)}" aria-label="${e(t.tickets)} · ${e(page.title)} · ${e(city)} · ${when} · ${e(sellers[stop.partner])}" data-placement="event_landing" data-partner="${e(stop.partner)}" data-event-id="${e(stop.id)}" data-event-title="${e(page.title)}" data-event-city="${e(stop.city)}">${e(t.tickets)}${ARROW}</a>`;
    return `<li data-expires="${stop.expiresAt}"><div><strong>${e(city)}</strong><span><time datetime="${e(stop.startsAt)}">${when}</time>${stop.time ? ' · ' + e(stop.time) : ''}${stop.venue ? ' · ' + e(stop.venue) : ''}</span></div>${link}</li>`;
  }).join('')}</ul></section><script>(${installElsewhereExpiry.toString()})(document);</script>`;
}

const initial = title => {
  const folded = title.normalize('NFKD').replace(/\p{M}/gu, '').toUpperCase().replace(/^[^A-Z0-9]+/, '');
  return /^\d/.test(folded) || !folded ? '0–9' : folded.startsWith('CH') ? 'CH' : folded[0];
};
const KINDS = ['concert', 'musical', 'stage', 'sport'];
const kindOf = page => page.musical ? 'musical' : page.category;
// Serialised into the page. Without JavaScript the complete list stays usable.
export function installTitleFind(document) {
  const form = document.querySelector('[data-title-find]'), list = document.querySelector('[data-title-az]');
  if (!form || !list) return;
  const fold = text => text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const rows = [...list.querySelectorAll('li')].map(row => ({ row, text: fold(row.textContent) }));
  const refresh = () => {
    const words = fold(form.querySelector('input[type=search]').value).split(/\s+/).filter(Boolean);
    const kind = form.querySelector('input[type=radio]:checked').value;
    let shown = 0;
    for (const { row, text } of rows) {
      row.hidden = !(words.every(word => text.includes(word)) && (!kind || row.dataset.kind === kind));
      if (!row.hidden) shown++;
    }
    for (const section of list.querySelectorAll('section')) section.hidden = !section.querySelector('li:not([hidden])');
    document.querySelector('[data-title-none]').hidden = shown > 0;
  };
  form.hidden = false;
  form.addEventListener('input', refresh);
  form.addEventListener('change', refresh);
  form.addEventListener('submit', event => event.preventDefault());
  document.defaultView.addEventListener('pageshow', refresh);
  refresh();
}
// Without a usable description the list leads straight to the seller.
const directLink = (city, page) => { const row = page.rows[0]; return `<a href="${e(row.href)}" target="_blank" rel="${partnerTicketLinkRel(row.href, row.partner)}" data-placement="event_landing" data-partner="${e(row.partner)}" data-event-id="${e(row.id)}" data-event-title="${e(page.title)}" data-event-city="${e(city.name)}">${e(page.title)}</a>`; };
export function renderTitleList(shell, city, { lang = 'cs' } = {}) {
  const t = TITLE_COPY[lang], place = t.place[city.slug], search = e(searchRoute(city, lang));
  const sections = new Map();
  for (const page of city.listed) sections.set(initial(page.title), [...(sections.get(initial(page.title)) || []), page]);
  const order = key => key === '0–9' ? '' : key === 'CH' ? 'H~' : key;
  const body = `${crumbs([['AJSEE', prefix(lang) + '/'], [t.cityEvents(place), cityRoute(city, lang)], [t.all]], t.breadcrumb)}
    <header class="detail-heading"><p class="detail-eyebrow">${e(t.city[city.slug])}</p><h1 class="detail-title">${e(t.listHeading(place))}</h1><p class="detail-lead">${e(t.listLead)}</p></header>
    <form class="title-find" data-title-find hidden role="search"><label for="title-query">${e(t.find)}</label><input id="title-query" type="search" autocomplete="off" placeholder="${e(t.example((city.titles.find(page => page.texts?.cs?.heading) || city.titles.find(page => page.rows.length > 1) || city.titles[0]).title))}">
      <fieldset><legend>${e(t.kind)}</legend>${['', ...KINDS.filter(key => city.listed.some(page => kindOf(page) === key))].map(key => `<label><input type="radio" name="title-kind" value="${key}"${key ? '' : ' checked'}><span>${e(t.filters[key || 'all'])}</span></label>`).join('')}</fieldset></form>
    <p class="title-none" data-title-none role="status" hidden>${e(t.none)} <a href="${search}">${e(t.noneLink)}</a>.</p>
    <div class="title-az" data-title-az>${[...sections].sort(([a], [b]) => order(a) < order(b) ? -1 : 1).map(([key, pages]) => `<section aria-label="${e(key)}"><h2>${e(key)}</h2><ul>${pages.map(page => `<li data-kind="${kindOf(page)}">${page.page ? `<a href="${titleRoute(city, page.slug, lang)}">${e(page.title)}</a>` : directLink(city, page)}<span>${e([translatedName(page, lang), page.rows[0].venue, page.rows.length > 1 ? t.several : dateLabel(page.rows[0].date, lang), page.page ? '' : t.tickets + ' ' + sellers[page.rows[0].partner]].filter(Boolean).join(' · '))}</span></li>`).join('')}</ul></section>`).join('')}</div>
    <p>${e(t.byDate)} <a class="detail-text-link" href="${search}">${e(t.byDateLink(place))}</a></p>
    <script>(${installTitleFind.toString()})(document);</script>`;
  return renderDocument(shell, { lang, path: code => titleRoute(city, LIST_SLUG, code), title: t.listTitle(place), summary: t.listSummary(place), body, indexed: TITLE_LANGS });
}

// Served with HTTP 404 for titles that are no longer offered.
export function renderGonePage(shell, cities, { lang = 'cs' } = {}) {
  const t = TITLE_COPY[lang];
  return renderDocument(shell, { lang, path: goneRoute, title: t.goneTitle, summary: t.goneSummary, robots: 'noindex, follow',
    body: `<header class="detail-heading"><h1 class="detail-title">${e(t.goneHeading)}</h1><p class="detail-lead">${e(t.goneLead)}</p></header>
    <ul>${cities.map(city => `<li><a class="detail-text-link" href="${titleRoute(city, LIST_SLUG, lang)}">${e(t.allIn(t.place[city.slug]))}</a></li>`).join('')}<li><a class="detail-text-link" href="${lang === 'cs' ? '/events' : prefix(lang) + '/events/'}">${e(t.catalogue)}</a></li></ul>` });
}
