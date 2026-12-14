// GROW-05C: review-only HTML; never creates public event routes or sitemap entries.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { catalogSlug, reconcileCatalogCohort } from '../shared/event-details/catalog-cohort.js';
import { escapeHtml, dateText } from './event-detail-pilot.mjs';
import { renderEventPage } from '../shared/event-details/page.js';
import { ORIGIN, detailPath, localDateTime, freshTimestamp, pragueEventDate } from '../shared/event-details/state.js';
import { normalizeHomeFeaturedLocalEvent } from '../shared/home-featured-source.js';
import { isHomeFeaturedTicketUrl } from '../src/home-featured-selection.js';
import { eventPriceRanges } from '../src/event-commerce.js';

export const PREVIEW_ROOT = '/previews/catalog-details/';
const providers = ['smsticket', 'colosseumticket'];
const categoryLabels = { stage: 'Divadlo / scénická akce', concert: 'Koncert', festival: 'Festival', sport: 'Sport' };
const fold = text => String(text || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function reviewFlags(candidate) {
  const title = fold(candidate.title);
  const flags = [];
  if (/\b(workshop|vyroba|dilna|kurz)\b/.test(title)) flags.push('Prověřit, zda nejde o workshop nebo kurz.');
  if (/\b(chess|sachov|round\s+\d+)\b/.test(title)) flags.push('Prověřit kola stejné série a kategorii.');
  if (candidate.category === 'festival' && !/\b(festival|fest)\b/.test(title)) flags.push('Prověřit skutečnou festivalovou klasifikaci.');
  if (/\b(generalka|generalni zkouska|soutez skupin)\b/.test(title)) flags.push('Prověřit charakter veřejné akce.');
  return flags;
}

export function previewSeed(candidate, row, observedAt, now) {
  if (!providers.includes(candidate.provider) || row?.id !== candidate.id || row.partner !== candidate.provider ||
      !freshTimestamp(observedAt, now) || !isHomeFeaturedTicketUrl(row)) throw Error('Invalid candidate source');
  const startDate = localDateTime(candidate.date + 'T' + candidate.time + ':00');
  if (!startDate || Date.parse(startDate) <= +now) throw Error('Invalid preview date');
  const event = normalizeHomeFeaturedLocalEvent(row);
  const range = eventPriceRanges(event).find(r => r.currency === 'CZK' && Number.isFinite(r.min) && r.min > 0);
  const slug = catalogSlug(row.id);
  return {
    id: row.id, slug, featured: true, title: candidate.title, category: candidate.category, startDate,
    partner: row.partner, tickets: row.tickets || row.url,
    venue: { name: candidate.venue, city: candidate.city, country: 'CZ',
      street: typeof row.venue?.address?.street === 'string' ? row.venue.address.street : '' },
    // Rights to search-indexable partner copy/media are not established yet.
    // Use only supplied event facts and an AJSEE-owned illustrative asset.
    image: { url: ORIGIN + '/images/fallbacks/concert0.jpg', alt: '' },
    descriptions: { cs: candidate.title + ' · ' + candidate.venue + ', ' + candidate.city + ' · ' + dateText(startDate, 'cs') + '.' },
    status: 'scheduled', lastVerifiedAt: observedAt,
    price: range ? { minimum: range.min, currency: 'CZK', observedAt, checkedAt: pragueEventDate(new Date(observedAt)) } : null
  };
}

export function renderCatalogPreview(shell, seed, flags, now) {
  const dom = new JSDOM(renderEventPage(shell, seed, null, { lang: 'cs', now }));
  try {
    const doc = dom.window.document;
    doc.querySelectorAll('meta[name="robots"], link[rel="canonical"], link[hreflang], .detail-languages, meta[property="og:url"], meta[property="og:image"], meta[name="twitter:image"]').forEach(node => node.remove());
    const robots = doc.createElement('meta');
    robots.name = 'robots'; robots.content = 'noindex, nofollow'; doc.head.append(robots);
    const caption = doc.querySelector('.detail-artwork figcaption');
    if (caption) caption.textContent = 'Ilustrační grafika AJSEE – nikoli fotografie této akce.';
    // Do not identify a future public URL as already live or advertise the fallback as event artwork.
    for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
      const data = JSON.parse(script.textContent);
      const event = data['@graph']?.find(item => item['@type'] === 'Event');
      if (event) {
        delete event.url; delete event['@id']; delete event.image;
        script.textContent = JSON.stringify({ '@context': 'https://schema.org', '@graph': [event] }).replace(/</g, '\\u003c');
      } else script.remove();
    }
    const note = doc.createElement('section');
    note.setAttribute('aria-label', 'Stav náhledu');
    note.className = 'detail-container';
    const p = doc.createElement('p');
    p.textContent = 'Testovací náhled – neindexovat. Popis a fotografie partnera čekají na ověření práv. Navržená stálá cesta: ' + detailPath(seed.slug);
    note.append(p);
    for (const flag of flags) { const item = doc.createElement('p'); item.textContent = flag; note.append(item); }
    const back = doc.createElement('a'); back.href = PREVIEW_ROOT; back.textContent = 'Zpět na seznam testovacích detailů'; note.append(back);
    const main = doc.querySelector('main');
    if (!main || !doc.querySelector('h1') || !doc.querySelector('.detail-cta') || !doc.querySelector('time')) throw Error('Incomplete preview HTML');
    main.prepend(note);
    return dom.serialize();
  } finally { dom.window.close(); }
}

// Keep every registered review URL reachable, but never render a purchase
// link from a missing/stale/changed/expired record. Nothing here is public SEO.
const stateLabels = {
  unchanged:'Beze změny', changed:'Změna údajů – znovu ověřit', missing:'V aktuálních datech nenalezeno',
  'source-unverified':'Aktuálnost zdroje nepotvrzena', 'duplicate-id':'Duplicitní identifikátor',
  'source-mismatch':'Neshoda zdroje', cancelled:'Zrušeno', postponed:'Odloženo',
  'invalid-current-record':'Neověřitelné údaje', past:'Termín již proběhl', 'sale-review':'Prodej vyžaduje kontrolu',
  started:'Termín již začal'
};

export function fixedPreviewEntry(shell, entry, row, now) {
  const candidate = { ...entry.baseline, id:entry.id, provider:entry.provider };
  const flags = reviewFlags(candidate);
  const instant = entry.current && localDateTime(entry.current.date + 'T' + entry.current.time + ':00');
  const state = entry.state === 'unchanged' && (!instant || Date.parse(instant) <= +now) ? 'started' : entry.state;
  if (state === 'unchanged') {
    const current = { ...entry.current, id:entry.id, provider:entry.provider };
    const seed = previewSeed(current, row, entry.observedAt, now);
    if (seed.slug !== entry.slug) throw Error('Review identity mismatch');
    return { html:renderCatalogPreview(shell, seed, flags, now), state, flags, detail:true };
  }
  const e = escapeHtml;
  const label = stateLabels[state] || 'Vyžaduje kontrolu';
  const html = '<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>Kontrola události – AJSEE</title></head><body><main><h1>' +
    e(candidate.title) + '</h1><p role="status">' + e(label) +
    '.</p><p>Původní záznam: ' + e(candidate.venue) + ', ' + e(candidate.city) + ', ' +
    e(candidate.date) + ' ' + e(candidate.time) +
    '. Není potvrzením aktuálního termínu ani dostupnosti vstupenek.</p><p>Prodejní odkaz je v náhledu pozastaven.</p><a href="' + PREVIEW_ROOT +
    '">Zpět na seznam testovacích detailů</a></main></body></html>';
  return {html,state,flags,detail:false};
}

async function build() {
  const now = new Date();
  const feeds = Object.fromEntries(await Promise.all(providers.map(async provider =>
    [provider, JSON.parse(await readFile('public/data/' + provider + '-events.json', 'utf8'))])));
  const cohort = JSON.parse(await readFile('content/catalog-review-cohort.json', 'utf8'));
  const report = reconcileCatalogCohort(cohort, feeds, { now });
  const shell = await readFile('dist/event-detail-assets/cs.txt', 'utf8');
  const directory = 'dist' + PREVIEW_ROOT;
  await mkdir(directory, { recursive: true });
  const rows = new Map(providers.flatMap(provider => feeds[provider].events.map(row => [row.id, row])));
  const items = [];
  for (const entry of report.entries) {
    const result = fixedPreviewEntry(shell, entry, rows.get(entry.id), now);
    await mkdir(directory + entry.slug, { recursive: true });
    await writeFile(directory + entry.slug + '/index.html', result.html);
    items.push({ ...entry.baseline, provider:entry.provider, slug:entry.slug,
      flags:result.flags, state:result.state, detail:result.detail, flagged:entry.reviewFlags.length > 0 || result.flags.length > 0 });
  }
  const e = escapeHtml;
  const list = items.map(item => '<li><a href="' + PREVIEW_ROOT + item.slug + '/">' +
    e(item.title) + '</a> – ' + e(item.city) + ', ' + e(item.date) + ' · ' + e(categoryLabels[item.category]) +
    ' · ' + e(item.provider === 'smsticket' ? 'Ticket.cz' : 'Colosseum Ticket') +
    ' · ' + e(stateLabels[item.state] || 'Vyžaduje kontrolu') +
    (item.flagged ? '<strong> · Prověřit: </strong>' + e(item.flags.join(' ') || 'Původní obsahové varování.') : '') + '</li>').join('');
  await writeFile(directory + 'index.html', '<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>AJSEE – testovací katalog detailů</title><style>body{font:1rem/1.6 system-ui,sans-serif;max-width:65rem;margin:auto;padding:1.5rem;color:#17333d;background:#fff}li{margin:0 0 .75rem;overflow-wrap:anywhere}a{color:#075b74}a:focus-visible{outline:3px solid currentColor;outline-offset:3px}</style></head><body><main><h1>Testovací katalog detailů AJSEE</h1><p>' + items.length + ' pevně registrovaných kandidátů. Pouze faktická data. Všechny položky čekají na obsahové schválení a ověření práv; seznam se automaticky nenahrazuje.</p><ol>' + list + '</ol></main></body></html>');
  console.log('[catalog preview] ' + items.length + ' Czech HTML detail previews, ' + items.filter(item => item.flagged).length + ' flagged for content review; ' + items.filter(item => item.detail).length + ' current detail pages; ' + items.filter(item => !item.detail).length + ' status-only pages; no production routes or sitemap changes');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url && process.env.CONTEXT === 'deploy-preview') await build();
