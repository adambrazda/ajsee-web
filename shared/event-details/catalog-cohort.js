// GROW-05D: read-only reconciliation of a fixed review cohort. No storage,
// public route, publishing authorization, or automatic substitution.
import { createHash } from 'node:crypto';
import { JSDOM } from 'jsdom';
import { freshTimestamp, localDateTime, pragueEventDate, detailPath } from './state.js';
import { normalizeHomeFeaturedLocalEvent } from '../home-featured-source.js';
import { homeFeaturedBucket, isHomeFeaturedTicketUrl } from '../../src/home-featured-selection.js';
import { eventLocalStart } from '../../src/event-date-time.js';
import { eventDateBounds } from '../../src/event-calendar.js';
import { resolveEventLocation } from '../../src/event-location.js';
import { EVENT_DETAIL_ROUTES } from '../../src/event-detail-routes.js';

const providers = ['smsticket', 'colosseumticket'];
const categories = ['stage', 'concert', 'festival', 'sport'];
const flagCodes = ['workshop', 'series', 'festival', 'public-event'];
const nonempty = s => typeof s === 'string' && !!s.trim();
export const catalogSlug = id => 'tip-' + createHash('sha256').update(id).digest('hex').slice(0,20);
const MAX_AGE = 2 * 60 * 60 * 1000;

export function validateReviewCohort(cohort) {
  if (cohort?.version !== 1 || cohort.mode !== 'review-only' || cohort.locale !== 'cs' ||
      cohort.publicationApproved !== false || !Number.isFinite(Date.parse(cohort.selectedAt)) ||
      !Array.isArray(cohort.entries) || cohort.entries.length === 0 || cohort.entries.length > 50) throw Error('Invalid review cohort');
  const ids = new Set(), slugs = new Set();
  for (const e of cohort.entries) {
    if (!providers.includes(e?.provider) || !nonempty(e.id) || !e.id.startsWith(e.provider + '-') ||
        ids.has(e.id) || Object.hasOwn(EVENT_DETAIL_ROUTES, e.id) ||
        !['title','city','venue'].every(key => nonempty(e[key])) ||
        !categories.includes(e.category) || !localDateTime(e.date + 'T' + e.time + ':00') ||
        !Array.isArray(e.reviewFlags) || e.reviewFlags.some(f => !flagCodes.includes(f)) ||
        slugs.has(catalogSlug(e.id))) throw Error('Invalid or duplicate cohort occurrence');
    ids.add(e.id); slugs.add(catalogSlug(e.id));
  }
  return cohort;
}

function sourceObservation(feed, provider, now) {
  if (!Array.isArray(feed?.events) || !feed.events.length || feed.count !== feed.events.length) return null;
  if (provider === 'smsticket') return feed.lastSyncStatus === 'ok' &&
    feed.lastSyncAttemptAt === feed.syncedAt && freshTimestamp(feed.syncedAt, now, MAX_AGE) ? feed.syncedAt : null;
  // A fresh merged timestamp cannot certify retained Czech data.
  const market = feed.markets?.CZ;
  return market?.market === 'CZ' && !!market.sourceUrl && Number.isSafeInteger(market.count) &&
    market.count > 0 && market.generatedAt === feed.generatedAt &&
    freshTimestamp(market.generatedAt, now, MAX_AGE) ? market.generatedAt : null;
}

export function reconcileCatalogCohort(cohort, feeds, { now = new Date() } = {}) {
  validateReviewCohort(cohort);
  if (!Number.isFinite(+now)) throw Error('Invalid review clock');
  const sources = Object.fromEntries(providers.map(p => [p, sourceObservation(feeds?.[p], p, now)]));
  const rows = new Map(), duplicates = new Set();
  for (const p of providers) for (const row of feeds?.[p]?.events || []) {
    if (typeof row?.id !== 'string') continue;
    if (rows.has(row.id)) duplicates.add(row.id);
    rows.set(row.id, row);
  }
  const dom = new JSDOM('');
  const template = dom.window.document.createElement('template');
  const clean = value => {
    if (typeof value !== 'string') return '';
    template.innerHTML = value;
    template.content.querySelectorAll('script,style,noscript,template').forEach(n => n.remove());
    const result = template.content.textContent.replace(/\s+/g,' ').trim();
    template.innerHTML = '';
    return result;
  };
  let entries;
  try {
    entries = cohort.entries.map(entry => {
      const slug = catalogSlug(entry.id);
      const baseline = { title:entry.title, city:entry.city, venue:entry.venue, date:entry.date, time:entry.time, category:entry.category };
      const result = { id:entry.id, provider:entry.provider, slug, proposedPath:detailPath(slug),
        baseline, baselinePast: entry.date < pragueEventDate(now), reviewFlags:entry.reviewFlags,
        publicationApproved:false, current:null, observedAt:null, changes:[] };
      const end = state => ({ ...result, state });
      const observedAt = sources[entry.provider];
      if (!observedAt) return end('source-unverified');
      if (duplicates.has(entry.id)) return end('duplicate-id');
      const row = rows.get(entry.id);
      if (!row) return end('missing');
      if (row.partner !== entry.provider || (entry.provider === 'colosseumticket' && row.sourceMarket !== 'CZ')) return end('source-mismatch');
      result.observedAt = observedAt;
      const sale = String(row.saleStatus || '').toLowerCase();
      // Explicit cancellation/postponement is not a new confirmed date.
      if (['canceled','cancelled'].includes(sale)) return end('cancelled');
      if (sale === 'postponed') return end('postponed');
      const event = normalizeHomeFeaturedLocalEvent(row);
      const { country, actualCity, venueName } = resolveEventLocation(event);
      const { date, time } = eventLocalStart(event);
      const bounds = eventDateBounds(event);
      const category = homeFeaturedBucket(event);
      const title = clean(row.title?.cs);
      if (country !== 'CZ' || !actualCity || !venueName || !title || !category || bounds.uncertain ||
          !date || !time || (bounds.end && bounds.end !== bounds.start) ||
          !localDateTime(date + 'T' + time + ':00') || !isHomeFeaturedTicketUrl(event)) return end('invalid-current-record');
      result.current = { title, city:actualCity, venue:venueName, date, time, category };
      result.changes = Object.keys(baseline).filter(key => result.current[key] !== baseline[key]);
      if (date < pragueEventDate(now)) return end('past');
      if (['offsale','soldout','sold-out','sold_out'].includes(sale)) return end('sale-review');
      if (result.changes.length || sale === 'rescheduled') return end('changed');
      return end('unchanged');
    });
  } finally { dom.window.close(); }
  const byState = {};
  for (const entry of entries) byState[entry.state] = (byState[entry.state] || 0) + 1;
  return {version:1, mode:'review-only', generatedAt:now.toISOString(), selectedAt:cohort.selectedAt,
    publicationApproved:false, count:entries.length, flagged:entries.filter(e=>e.reviewFlags.length).length,
    sources, byState, entries};
}
