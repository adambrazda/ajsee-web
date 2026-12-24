// One permanent page per title and city, listing every current date. Pure
// selection and rendering; the builder supplies feeds, shell and output.
import { matchesCityIdentity } from './city/canonical.js';
import { ORIGIN } from './event-details/state.js';
import { BODY_TOKEN, HEAD_TOKEN } from './event-details/page.js';
import { installLandingExpiry } from './event-landing-expiry.js';
import { eventInventoryState } from '../src/event-commerce.js';
import { eventLocalStart } from '../src/event-date-time.js';
import { eventDateBounds, eventStartInstant } from '../src/event-calendar.js';
import { resolveEventLocation } from '../src/event-location.js';
import { mergeExactCrossProviderOccurrences } from '../src/event-cross-provider-merge.js';
import { featuredEventTitle, isHomeFeaturedEligible } from '../src/home-featured-selection.js';
import { homeFeaturedTicketsHref } from '../src/home-featured.js';
import { partnerTicketLinkRel } from '../src/partner-outbound.js';
import { AMAZING_PLACES_BOOKING_URL, AMAZING_PLACES_EVENT_COUNTRIES } from './amazing-places.js';
import { escapeHtml as e, PARTNERS } from '../scripts/event-detail-pilot.mjs';

export const MIN_DESCRIPTION = 80;
export const GONE_ROUTE = '/akce-neni-v-nabidce/';
export const LIST_SLUG = 'vsechny-akce';
const HORIZON_DAYS = 400;
const SOLD = new Set(['offsale', 'soldout', 'sold-out', 'sold_out', 'unavailable']);
const sellers = { ...PARTNERS, smsticket: 'Ticket.cz' };
const CATEGORY = { concert: 'Koncert', stage: 'Divadlo', sport: 'Sport' };
const MONTHS = ['ledna', 'února', 'března', 'dubna', 'května', 'června', 'července', 'srpna', 'září', 'října', 'listopadu', 'prosince'];
const DAYS = ['neděle', 'pondělí', 'úterý', 'středa', 'čtvrtek', 'pátek', 'sobota'];

export const titleSlug = title => String(title || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/&/g, ' a ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '');
export const titleRoute = (city, slug) => '/akce/' + city.slug + '/' + slug + '/';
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
const description = event => partnerText(typeof event.description === 'string' ? event.description : event.description?.cs);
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
const dateLabel = date => { const [y, m, d] = date.split('-').map(Number); return `${d}. ${MONTHS[m - 1]} ${y}`; };
const dayLabel = date => DAYS[new Date(date + 'T12:00:00Z').getUTCDay()];
const price = event => event.price?.currency === 'CZK' && Number.isFinite(event.price.min) && event.price.min > 1 ? event.price.min : null;

export function selectTitlePages(events, config, { now = new Date(), categoryOf = () => 'stage', deadlineOf = () => Infinity } = {}) {
  // Colosseum omits the country of some venues; its market feed supplies it.
  const located = events.map(event => event.partner === 'colosseumticket' && event.sourceMarket && !resolveEventLocation(event).country
    ? { ...event, location: { ...event.location, country: event.sourceMarket } } : event);
  const eligible = mergeExactCrossProviderOccurrences(located.filter(event =>
    isHomeFeaturedEligible(event, { now, leadHours: 0, horizonDays: HORIZON_DAYS }) && categoryOf(event) &&
    !SOLD.has(String(event.saleStatus || '').toLowerCase()) && !['sold_out', 'unavailable'].includes(eventInventoryState(event, +now).status) && deadlineOf(event) > +now));
  // A generic name ("Vánoční koncert") used by one seller for different events
  // at different venues is several titles, told apart by the venue.
  const uses = new Map(), shared = new Set();
  for (const event of eligible) for (const city of config.cities) {
    const location = resolveEventLocation(event);
    if (!matchesCityIdentity(location.city, city.name)) continue;
    const key = city.slug + '/' + titleSlug(featuredEventTitle(event)), id = event.partner + (event.providerEventId || event.sourceId || event.id);
    const seen = uses.get(key) || uses.set(key, []).get(key);
    if (seen.some(use => use.partner === event.partner && use.id !== id && use.venue !== location.venueName && use.text !== description(event))) shared.add(key);
    seen.push({ id, partner: event.partner, venue: location.venueName, text: description(event) });
  }
  return config.cities.filter(city => city.enabled).map(city => {
    const groups = new Map();
    for (const event of eligible) {
      const location = resolveEventLocation(event);
      if (location.country !== city.country || !matchesCityIdentity(location.city, city.name)) continue;
      const base = titleSlug(featuredEventTitle(event));
      // Public dress rehearsals ("GENERÁLNÍ ZK. A3") only repeat the concert itself.
      if (/^generaln[a-z]*-zk/.test(base)) continue;
      const slug = shared.has(city.slug + '/' + base) ? titleSlug(base + ' ' + location.venueName) : base;
      if (!slug || slug === LIST_SLUG) continue;
      const { date, time } = eventLocalStart(event);
      const row = {
        id: event.id, date, time: time ? time.slice(0, 5) : '', partner: event.partner,
        href: homeFeaturedTicketsHref(event), price: price(event), venue: clean(location.venueName), street: clean(event.venue?.address?.street || event.address),
        startsAt: time ? new Date(eventStartInstant(event)).toISOString() : date,
        // A date-only event stays listed through its whole local day.
        expiresAt: Math.min(deadlineOf(event), time ? eventStartInstant(event) : eventStartInstant({ date, time: '23:59', timezone: eventDateBounds(event).timezone }))
      };
      const group = groups.get(slug) || { slug, title: clean(featuredEventTitle(event)), category: categoryOf(event), rows: [], sources: [] };
      group.musical ||= Boolean(event.taxonomy?.genres?.includes('musical'));
      group.rows.push(row);
      group.sources.push({ text: description(event), image: event.imageOriginal || event.image, partner: event.partner, key: row.startsAt + event.id });
      groups.set(slug, group);
    }
    const titles = [...groups.values()].map(({ sources, ...group }) => {
      group.rows.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id));
      // The longest supplied text wins; ties are deterministic between builds.
      const best = sources.sort((a, b) => b.text.length - a.text.length || a.key.localeCompare(b.key))[0];
      return { ...group, description: best.text, describedBy: best.partner, image: best.image, editorial: config.editorial?.[city.slug + '/' + group.slug] || null };
    }).filter(group => group.image && (group.editorial || group.description.length >= MIN_DESCRIPTION))
      .sort((a, b) => a.title.localeCompare(b.title, 'cs') || a.slug.localeCompare(b.slug));
    return { ...city, titles };
  });
}

const icon = path => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
const ARROW = icon('<path d="M7 17 17 7M7 7h10v10"/>');
const CHEVRON = icon('<path d="m9 5 7 7-7 7"/>');
const PLACE = icon('<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>');
const crumbs = items => `<nav class="detail-breadcrumbs" aria-label="Drobečková navigace">${items.map(([label, href]) => href ? `<a href="${e(href)}">${e(label)}</a>${CHEVRON}` : `<span aria-current="page">${e(label)}</span>`).join('')}</nav>`;
const json = value => JSON.stringify(value).replace(/</g, '\\u003c');
const STYLE = `<style data-title-pages>
.title-dates{list-style:none;margin:0 0 20px;padding:0}.title-dates li{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid var(--aj-border-strong,#cde)}
.title-dates time{display:block;font-weight:700;color:var(--aj-text-strong,#10283f)}.title-dates span{display:block;color:var(--aj-text-secondary,#5b7187);font-size:.9rem}
.title-page .title-dates .title-buy{display:inline-flex;align-items:center;gap:6px;min-height:44px;padding:0 16px;border-radius:999px;background:#173b47;color:#fff;font-weight:600;text-decoration:none;white-space:nowrap}.title-buy svg{width:16px;height:16px}.title-buy:focus-visible{outline:3px solid var(--aj-focus,#07c);outline-offset:3px}
.title-az{columns:2;column-gap:48px;margin:32px 0 48px}.title-az section{break-inside:avoid-column;margin-bottom:24px}.title-az h2{font-size:1.2rem;margin:0 0 4px}.title-az ul{list-style:none;margin:0;padding:0}.title-az li{padding:9px 0;border-bottom:1px solid var(--aj-border-strong,#dde8f2);break-inside:avoid}.title-az a{font-weight:600;color:var(--aj-accent-text,#005fa3)}.title-az span{display:block;color:var(--aj-text-secondary,#5b7187);font-size:.92rem;margin-top:3px}
.title-find{margin:28px 0 8px}.title-find>label{display:block;font-weight:600;margin-bottom:8px}.title-find input[type=search]{width:100%;max-width:560px;min-height:52px;padding:0 20px;border:1px solid var(--aj-border-strong,#b9cbd8);border-radius:999px;background:var(--detail-surface,#fff);color:inherit;font:inherit}.title-find input[type=search]:focus-visible{outline:3px solid var(--aj-focus,#07c);outline-offset:2px}
.title-find fieldset{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0 0;padding:0;border:0;min-width:0}.title-find legend{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}.title-find fieldset label{position:relative;display:inline-flex}.title-find fieldset input{position:absolute;opacity:0;inset:0}.title-find fieldset span{display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border:1px solid var(--aj-border-strong,#b9cbd8);border-radius:999px;cursor:pointer}.title-find fieldset input:checked+span{background:#173b47;border-color:#173b47;color:#fff}.title-find fieldset input:focus-visible+span{outline:3px solid var(--aj-focus,#07c);outline-offset:2px}
.title-find[hidden],.title-az [hidden],.title-none[hidden]{display:none}.title-none{margin:24px 0}
/* Small partner pictures keep their size instead of blurring. */
.title-page .detail-image{object-fit:scale-down}.title-page .title-dates li:last-child{border-bottom:0}.title-page .title-all{margin:18px 0 0}
@media(max-width:760px){.title-az{columns:1}}</style>`.replace(/\n/g, '');

function document(shell, { title, summary, canonical, body, schema = [], image = '', robots = '' }) {
  if (!shell.includes(HEAD_TOKEN) || !shell.includes(BODY_TOKEN)) throw Error('Missing event page shell');
  const head = `<title>${e(title)}</title><meta name="description" content="${e(summary)}">${robots ? `<meta name="robots" content="${robots}">` : `<link rel="canonical" href="${e(canonical)}">`}
    <meta property="og:type" content="website"><meta property="og:locale" content="cs_CZ"><meta property="og:title" content="${e(title)}"><meta property="og:description" content="${e(summary)}">${robots ? '' : `<meta property="og:url" content="${e(canonical)}">`}${image ? `<meta property="og:image" content="${e(image)}">` : ''}
    ${schema.length ? `<script type="application/ld+json">${json({ '@context': 'https://schema.org', '@graph': schema })}</script>` : ''}${STYLE}`;
  return shell.replace('data-page="event-detail"', 'data-page="event-landing"').replace(HEAD_TOKEN, () => head)
    .replace(BODY_TOKEN, () => `<a class="skip-link" href="#main">Přeskočit na obsah</a><main class="detail-main" id="main" tabindex="-1"><div class="detail-container">${body}</div></main>`);
}
const excerpt = text => text.length > 160 ? text.slice(0, 157).replace(/\s+\S*$/u, '') + '…' : text;

export function relatedTitles(city, current) {
  // Alphabetical neighbours of the same kind: stable unless the offer changes.
  const same = city.titles.filter(title => title.category === current.category);
  const at = same.indexOf(current);
  return same.length < 2 ? [] : Array.from({ length: Math.min(4, same.length - 1) }, (_, i) => same[(at + 1 + i) % same.length]);
}

export function renderTitlePage(shell, city, page, { now = new Date() } = {}) {
  const rows = page.rows.filter(row => row.expiresAt > +now);
  if (!rows.length) throw Error('Title page without a current date: ' + page.slug);
  const canonical = ORIGIN + titleRoute(city, page.slug), cityHref = '/akce/' + city.slug + '/', listHref = titleRoute(city, LIST_SLUG);
  const heading = page.editorial?.heading || page.title;
  const kind = page.musical ? 'Muzikál' : CATEGORY[page.category] || 'Akce';
  const venues = [...new Set(rows.map(row => row.venue).filter(Boolean))];
  const own = page.editorial || splitLead(page.description, page.title);
  const lead = own.lead || `${kind} v ${city.locative}${venues.length === 1 ? ' · ' + venues[0] : ''}`;
  const seller = sellers[page.describedBy];
  const prices = rows.map(row => row.price).filter(Boolean);
  const single = rows.length === 1;
  const last = rows.at(-1);
  const list = rows.map(row => `<li data-landing-expires="${row.expiresAt}"><div><time datetime="${e(row.startsAt)}">${dateLabel(row.date)}</time><span>${dayLabel(row.date)}${row.time ? ' · ' + e(row.time) : ''}${venues.length > 1 && row.venue ? ' · ' + e(row.venue) : ''}</span></div>
      <a class="title-buy" href="${e(row.href)}" target="_blank" rel="${partnerTicketLinkRel(row.href, row.partner)}" aria-label="Vstupenky · ${e(page.title)} · ${dateLabel(row.date)} · ${e(sellers[row.partner])}" data-placement="event_landing" data-partner="${e(row.partner)}" data-event-id="${e(row.id)}" data-event-title="${e(page.title)}" data-event-city="${e(city.name)}">Vstupenky${ARROW}</a></li>`).join('');
  // The Colosseum export lists at most five upcoming dates of a title.
  const more = rows.filter(row => row.partner === 'colosseumticket').length >= 5 && last.partner === 'colosseumticket' ? `<p><a class="detail-text-link" href="${e(last.href)}" target="_blank" rel="${partnerTicketLinkRel(last.href, last.partner)}" data-placement="event_landing" data-partner="colosseumticket" data-event-id="${e(last.id)}" data-event-title="${e(page.title)}" data-event-city="${e(city.name)}">Další termíny u&nbsp;${e(sellers.colosseumticket)}${ARROW}</a></p>` : '';
  const names = [...new Set(rows.map(row => sellers[row.partner]))].join(' a ');
  const related = relatedTitles(city, page);
  const body = `${crumbs([['AJSEE', '/'], ['Akce v ' + city.locative, cityHref], [page.title]])}
    <header class="detail-heading"><p class="detail-eyebrow">${e(kind)}<span aria-hidden="true">·</span>${e(city.name)}</p><h1 class="detail-title">${e(heading)}</h1><p class="detail-lead">${e(lead)}</p></header>
    <div class="detail-layout title-page">
      <figure class="detail-artwork"><div class="detail-image-wrap"><img class="detail-image" src="${e(page.image)}" alt="Propagační vizuál: ${e(page.title)}" decoding="async" loading="eager" fetchpriority="high"></div><figcaption>Propagační materiál poskytl ${e(seller)}.</figcaption></figure>
      <aside class="detail-panel" data-landing-upcoming data-landing-empty-message="Akce už proběhla. Podívejte se, co se v ${e(city.locative)} chystá dál." aria-labelledby="dates-title"><h2 id="dates-title">${single ? 'Termín a vstupenky' : 'Nejbližší termíny'}</h2>
        <ul class="title-dates" data-landing-grid>${list}</ul>
        <div class="detail-ticket" data-landing-note>${prices.length ? `<p class="detail-price">Od ${Math.min(...prices).toLocaleString('cs-CZ')}&nbsp;Kč</p>` : ''}${more}<p class="detail-purchase-note">Vstupenky koupíte přímo u&nbsp;prodejce ${e(names)}.</p><p class="detail-affiliate-note">Při nákupu přes náš odkaz může AJSEE získat provizi.</p></div>
        ${venues.length === 1 ? `<dl class="detail-facts"><div class="detail-fact"><dt>${PLACE}Kde</dt><dd>${e(venues[0])}<span>${e(rows[0].street && !rows[0].street.includes(city.name) ? rows[0].street + ', ' + city.name : rows[0].street || city.name)}</span></dd></div></dl>` : ''}
        ${AMAZING_PLACES_EVENT_COUNTRIES.includes(city.country) ? `<div class="detail-stay"><h3>Zůstanete přes noc?</h3><p id="stay-note">Najděte si ubytování přes našeho partnera Amazing Places.</p><a class="detail-text-link" href="${e(AMAZING_PLACES_BOOKING_URL)}" target="_blank" rel="sponsored noopener" hreflang="cs" aria-describedby="stay-note" data-placement="event_landing" data-event-title="${e(page.title)}" data-event-city="${e(city.name)}">Najít ubytování${ARROW}</a></div>` : ''}
        <p class="title-all"><a class="detail-text-link" data-landing-catalogue href="${listHref}">Všechny akce v&nbsp;${e(city.locative)}</a></p></aside>
      <section class="detail-editorial" aria-labelledby="about-title"><h2 id="about-title">O akci</h2>${(own.paragraphs.length ? own.paragraphs : [own.lead]).map(text => `<p>${e(text)}</p>`).join('')}${page.editorial ? '' : `<p class="detail-price-note">Popis poskytl prodejce ${e(seller)}.</p>`}</section>
    </div>
    <script>(${installLandingExpiry.toString()})(document);</script>
    ${related.length ? `<section class="detail-related" aria-labelledby="related-title"><div class="detail-related-heading"><h2 id="related-title">Další akce v&nbsp;${e(city.locative)}</h2><a class="detail-text-link" href="${listHref}">Všechny akce</a></div><div class="detail-related-grid">${related.map(item => `<article class="detail-related-card"><h3>${e(item.title)}</h3><p>${e(item.rows[0].venue || city.name)}</p><a class="detail-text-link" href="${titleRoute(city, item.slug)}" aria-label="Termíny a vstupenky · ${e(item.title)}">Termíny a vstupenky</a></article>`).join('')}</div></section>` : ''}`;
  const title = `${page.title} ${city.name} – termíny a vstupenky | AJSEE`;
  const summary = excerpt(page.editorial?.lead || `${page.title} v ${city.locative}: ${page.description.replace(/\n/g, ' ')}`);
  const schema = [...rows.map(row => ({
    '@type': 'Event', '@id': canonical + '#' + encodeURIComponent(row.id), name: page.title, startDate: row.startsAt, url: canonical, image: [page.image],
    description: page.editorial?.lead || page.description.replace(/\n/g, ' '), eventStatus: 'https://schema.org/EventScheduled', eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    location: { '@type': 'Place', name: row.venue || city.name, address: { '@type': 'PostalAddress', addressLocality: city.name, addressCountry: city.country, ...(row.street ? { streetAddress: row.street } : {}) } },
    ...(row.price ? { offers: { '@type': 'Offer', url: new URL(row.href, ORIGIN).href, price: row.price, priceCurrency: 'CZK' } } : {})
  })), { '@type': 'BreadcrumbList', itemListElement: [['AJSEE', ORIGIN + '/'], ['Akce v ' + city.locative, ORIGIN + cityHref], [page.title, canonical]].map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })) }];
  return document(shell, { title, summary, canonical, body, schema, image: page.image });
}

const initial = title => {
  const folded = title.normalize('NFKD').replace(/\p{M}/gu, '').toUpperCase().replace(/^[^A-Z0-9]+/, '');
  return /^\d/.test(folded) || !folded ? '0–9' : folded.startsWith('CH') ? 'CH' : folded[0];
};
const KINDS = [['concert', 'Koncerty'], ['musical', 'Muzikály'], ['stage', 'Divadlo'], ['sport', 'Sport']];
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
export function renderTitleList(shell, city) {
  const search = e('/events?' + new URLSearchParams({ city: city.name, cityCc: city.country }));
  const canonical = ORIGIN + titleRoute(city, LIST_SLUG), sections = new Map();
  for (const page of city.titles) sections.set(initial(page.title), [...(sections.get(initial(page.title)) || []), page]);
  const order = key => key === '0–9' ? '' : key === 'CH' ? 'H~' : key;
  const body = `${crumbs([['AJSEE', '/'], ['Akce v ' + city.locative, '/akce/' + city.slug + '/'], ['Všechny akce']])}
    <header class="detail-heading"><p class="detail-eyebrow">${e(city.name)}</p><h1 class="detail-title">Všechny akce v ${e(city.locative)} od A do Z</h1><p class="detail-lead">Koncerty, divadlo, muzikály a sport na jednom místě. Vyberte si titul a podívejte se na termíny a vstupenky.</p></header>
    <form class="title-find" data-title-find hidden role="search"><label for="title-query">Najít akci podle názvu nebo místa</label><input id="title-query" type="search" autocomplete="off" placeholder="Například ${e(city.titles.find(page => page.editorial)?.title || city.titles[0].title)}">
      <fieldset><legend>Druh akce</legend>${[['', 'Vše'], ...KINDS.filter(([key]) => city.titles.some(page => kindOf(page) === key))].map(([key, label]) => `<label><input type="radio" name="title-kind" value="${key}"${key ? '' : ' checked'}><span>${label}</span></label>`).join('')}</fieldset></form>
    <p class="title-none" data-title-none role="status" hidden>Nic jsme nenašli. Zkuste jiný název nebo <a href="${search}">celé vyhledávání akcí</a>.</p>
    <div class="title-az" data-title-az>${[...sections].sort(([a], [b]) => order(a) < order(b) ? -1 : 1).map(([key, pages]) => `<section aria-label="${e(key)}"><h2>${e(key)}</h2><ul>${pages.map(page => `<li data-kind="${kindOf(page)}"><a href="${titleRoute(city, page.slug)}">${e(page.title)}</a><span>${e([page.rows[0].venue, page.rows.length > 1 ? 'více termínů' : dateLabel(page.rows[0].date)].filter(Boolean).join(' · '))}</span></li>`).join('')}</ul></section>`).join('')}</div>
    <p>Hledáte podle data? <a class="detail-text-link" href="${search}">Vybrat akce v&nbsp;${e(city.locative)} podle termínu</a></p>
    <script>(${installTitleFind.toString()})(document);</script>`;
  return document(shell, { title: `Všechny akce v ${city.locative} – abecední přehled | AJSEE`, canonical, body,
    summary: `Abecední přehled koncertů, divadelních představení, muzikálů a sportu v ${city.locative}. Najděte svůj titul, termíny a vstupenky u partnerů AJSEE.` });
}

// Served with HTTP 404 for titles that are no longer offered.
export function renderGonePage(shell, cities) {
  return document(shell, { title: 'Akce už není v nabídce | AJSEE', summary: 'Tato akce už proběhla nebo zatím nemá další termíny.', robots: 'noindex, follow',
    body: `<header class="detail-heading"><h1 class="detail-title">Tahle akce už není v&nbsp;nabídce</h1><p class="detail-lead">Buď už proběhla, nebo zatím nemá vypsané další termíny. Podívejte se, co se chystá dál.</p></header>
    <ul>${cities.map(city => `<li><a class="detail-text-link" href="${titleRoute(city, LIST_SLUG)}">Všechny akce v&nbsp;${e(city.locative)}</a></li>`).join('')}<li><a class="detail-text-link" href="/events">Celý katalog událostí</a></li></ul>` });
}
