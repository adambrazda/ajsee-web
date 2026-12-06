import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import pages from '../content/event-landing-pages.json' with { type: 'json' };
import { matchesCityIdentity } from '../shared/city/canonical.js';
import { BODY_TOKEN, HEAD_TOKEN } from '../shared/event-details/page.js';
import { ORIGIN } from '../shared/event-details/state.js';
import { eventLocalStart, formatEventDateTime } from '../src/event-date-time.js';
import { eventTime } from '../src/event-pagination.js';
import { eventDateBounds, eventStartInstant } from '../src/event-calendar.js';
import { installLandingExpiry } from '../shared/event-landing-expiry.js';
import { resolveEventLocation } from '../src/event-location.js';
import { mergeExactCrossProviderOccurrences } from '../src/event-cross-provider-merge.js';
import { homeFeaturedTicketsHref } from '../src/home-featured.js';
import { featuredEventTitle, featuredEventKey, isHomeFeaturedEligible } from '../src/home-featured-selection.js';
import { partnerTicketLinkRel } from '../src/partner-outbound.js';
import { matchesEventCategoryFilter } from '../src/taxonomy/event-filtering.js';
import { isSpectatorSport, distinctSpectatorOccurrences, diversifySpectatorSeries } from '../src/taxonomy/spectator-sport.js';
import { escapeHtml as e, PARTNERS } from './event-detail-pilot.mjs';

const cache = new URL('../node_modules/.cache/ajsee/event-landings.json', import.meta.url);
const sellers = { ...PARTNERS, smsticket: 'Ticket.cz' };
const venuePath = page => '/akce/' + page.slug + '/';
const searchPath = page => '/events?' + new URLSearchParams({ city: page.city, cityCc: page.country || 'CZ', category: page.category });
const visibleResults = (page, now) => page.results.filter(event => Number.isSafeInteger(event.expiresAt) && event.expiresAt > +now);
const indexable = (page, now) => !page.requireUpcoming || visibleResults(page, now).length > 0;
const musical = event => {
  const { eventTypes = [], genres = [] } = event.taxonomy || {};
  return eventTypes.includes('musical') || genres.includes('musical');
};
// Prioritize one occurrence per title before filling with further dates.
// Keep exact provider URLs, chronological ordering within the selected set,
// and never show more than three dates per title on a musical landing.
function musicalSelection(ordered, limit = 12) {
  const groups = new Map();
  for (const event of distinctSpectatorOccurrences(ordered)) {
    const key = featuredEventKey(event);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(event);
  }
  const picked = [];
  for (let round = 0; round < 3 && picked.length < limit; round++) {
    for (const group of groups.values()) {
      if (group[round]) picked.push(group[round]);
      if (picked.length === limit) break;
    }
  }
  const chosen = new Set(picked);
  return ordered.filter(event => chosen.has(event));
}

export function selectEventLandings(events, now = new Date()) {
  const eligible = mergeExactCrossProviderOccurrences(events.filter(event => isHomeFeaturedEligible(event, { now, leadHours: 0, allowSlovakColosseum: true })));
  return pages.map(page => {
    const matching = eligible.filter(event => {
      const { country, city } = resolveEventLocation(event);
      return country === (page.country || 'CZ') && matchesCityIdentity(city, page.city) && (page.genre === 'musical' ? musical(event) : matchesEventCategoryFilter(event, page.category)) &&
        (page.category !== 'sport' || isSpectatorSport(event));
    });
    const ordered = matching.sort((first, second) => eventTime(first) - eventTime(second) || String(first.id).localeCompare(String(second.id)));
    const selected = (page.genre === 'musical' ? musicalSelection(ordered) : page.category === 'sport' ? diversifySpectatorSeries(distinctSpectatorOccurrences(ordered)) : ordered).slice(0, 12);
    const results = selected.map(event => {
      const { actualCity, venueName } = resolveEventLocation(event);
      const { date, time } = eventLocalStart(event);
      return {
        id: event.id, title: featuredEventTitle(event), city: actualCity, venue: venueName,
        date: time ? new Date(eventTime(event)).toISOString() : date,
        expiresAt: time ? eventStartInstant(event) : eventStartInstant({
          date, time: '00:00', timezone: eventDateBounds(event).timezone
        }),
        when: formatEventDateTime(event, 'cs'), href: homeFeaturedTicketsHref(event), partner: event.partner
      };
    });
    return { ...page, results };
  });
}

export async function saveEventLandings(events, now) {
  await mkdir(new URL('./', cache), { recursive: true });
  await writeFile(cache, JSON.stringify(selectEventLandings(events, now)));
}

export function renderEventLanding(shell, page, { now = new Date() } = {}) {
  const canonical = ORIGIN + venuePath(page);
  const title = page.title + ' | Termíny a vstupenky | AJSEE';
  const description = e(page.description);
  const head = `<title>${e(title)}</title><meta name="description" content="${description}"><link rel="canonical" href="${canonical}">${indexable(page, now) ? '' : '<meta name="robots" content="noindex, follow">'}
  <meta property="og:type" content="website"><meta property="og:locale" content="cs_CZ"><meta property="og:title" content="${e(title)}"><meta property="og:description" content="${description}"><meta property="og:url" content="${canonical}">`;
  const cards = visibleResults(page, now).map(event => `<article class="detail-related-card" data-landing-expires="${event.expiresAt}">
      <h3>${e(event.title)}</h3><p><time datetime="${e(event.date)}">${e(event.when)}</time>${event.venue ? ' · ' + e(event.venue) : ''}</p>
      <a class="detail-text-link" href="${e(event.href)}" target="_blank" rel="${partnerTicketLinkRel(event.href, event.partner)}"
        aria-label="Vstupenky · ${e(event.title)} · ${e(sellers[event.partner])}"
        data-placement="event_landing" data-partner="${e(event.partner)}" data-event-id="${e(event.id)}"
        data-event-title="${e(event.title)}" data-event-city="${e(event.city)}">Vstupenky · ${e(sellers[event.partner])}</a>
    </article>`).join('');
  const body = `<a class="skip-link" href="#main">Přeskočit na obsah</a>
  <main class="detail-main" id="main"><div class="detail-container">
    <nav class="detail-breadcrumbs" aria-label="Drobečková navigace"><a href="/">AJSEE</a><span aria-hidden="true">›</span><a href="/events">Události</a><span aria-hidden="true">›</span><span aria-current="page">${e(page.title)}</span></nav>
    <header class="detail-heading"><h1 class="detail-title">${e(page.title)}</h1><p class="detail-lead">${e(page.intro)}</p></header>
    <section class="detail-related" data-landing-upcoming aria-labelledby="upcoming-title"><h2 id="upcoming-title">Nadcházející akce</h2>
      ${cards ? `<div class="detail-related-grid" data-landing-grid>${cards}</div><p class="detail-affiliate-note" data-landing-note>Při nákupu přes partnerský odkaz může AJSEE získat provizi.</p>`
        : '<p class="detail-status" data-landing-empty role="status">V tomto výběru momentálně nejsou žádné termíny. Aktuální nabídku najdete v katalogu.</p>'}
      <p class="detail-lead"><a class="detail-text-link" data-landing-catalogue href="${e(searchPath(page))}">${page.genre === 'musical' ? 'Zobrazit všechna divadelní představení a filtry' : 'Zobrazit celou nabídku a filtry'}</a></p>
    </section>
    <script>(${installLandingExpiry.toString()})(document);</script>
    <section class="detail-editorial" aria-labelledby="planning-title"><h2 id="planning-title">Před nákupem</h2><p>${e(page.planning)}</p></section>
  </div></main>`;
  if (!shell.includes(HEAD_TOKEN) || !shell.includes(BODY_TOKEN)) throw new Error('Missing event page shell');
  return shell.replace('data-page="event-detail"', 'data-page="event-landing"')
    .replace(HEAD_TOKEN, head)
    .replace(BODY_TOKEN, body);
}

async function buildEventLandings() {
  const snapshot = JSON.parse(await readFile(cache, 'utf8'));
  const shell = await readFile('dist/event-detail-assets/cs.txt', 'utf8');
  const now = new Date();
  for (const page of snapshot) {
    const directory = 'dist' + venuePath(page);
    await mkdir(directory, { recursive: true });
    await writeFile(directory + 'index.html', renderEventLanding(shell, page, { now }));
  }
  const links = snapshot.filter(page => indexable(page, now)).map(page => `<li><a href="${venuePath(page)}">${e(page.title)}</a></li>`).join('');
  for (const file of ['dist/events.html', 'dist/events/index.html']) {
    const dom = new JSDOM(await readFile(file, 'utf8'));
    const main = dom.window.document.querySelector('main');
    main.querySelector('[data-event-landings]')?.remove();
    main.insertAdjacentHTML('beforeend', `<section class="event-detail-links" data-event-landings aria-labelledby="event-landings-title"><h2 id="event-landings-title">Akce podle města a žánru</h2><ul>${links}</ul></section>`);
    await writeFile(file, dom.serialize());
    dom.window.close();
  }
  console.log('[event landings]', snapshot.map(page => `${page.slug}: ${visibleResults(page, now).length}${indexable(page, now) ? '' : ' (noindex)'}`).join(', '));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await buildEventLandings();
