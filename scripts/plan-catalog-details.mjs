// GROW-05B: read-only selection report. Never publishes pages or changes feeds.
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { normalizeHomeFeaturedLocalEvent } from '../shared/home-featured-source.js';
import { homeFeaturedBucket, homeFeaturedScore, isHomeFeaturedEligible } from '../src/home-featured-selection.js';
import { eventStartInstant, eventDateBounds } from '../src/event-calendar.js';
import { eventLocalStart } from '../src/event-date-time.js';
import { resolveEventLocation } from '../src/event-location.js';
import { EVENT_DETAIL_ROUTES } from '../src/event-detail-routes.js';
import { freshTimestamp, localDateTime } from '../shared/event-details/state.js';

const PROVIDERS = ['smsticket', 'colosseumticket'];
const LIMIT = 50;
const DAY = 86400000;
const fold = value => String(value || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function realImage(value) {
  try {
    const url = new URL(value, 'https://ajsee.cz');
    return typeof value === 'string' && value.trim() !== '' && url.protocol === 'https:' &&
      !url.username && !url.password && !url.port && !/\/fallbacks?\//i.test(url.pathname);
  } catch { return false; }
}

export function planCatalogCandidates(feeds, { now = new Date() } = {}) {
  const sources = {};
  const rejected = {};
  const candidates = [];
  const allIds = new Set();
  const duplicateIds = new Set();
  const increment = reason => { rejected[reason] = (rejected[reason] || 0) + 1; };
  const dom = new JSDOM('');
  const template = dom.window.document.createElement('template');
  const clean = value => {
    if (typeof value !== 'string') return '';
    template.innerHTML = value;
    template.content.querySelectorAll('script,style,noscript,template').forEach(node => node.remove());
    const plain = (template.content.textContent || '').replace(/\s+/g, ' ').trim();
    template.innerHTML = '';
    return plain;
  };
  try {
    for (const provider of PROVIDERS) {
      const feed = feeds[provider];
      if (!Array.isArray(feed?.events) || !feed.events.length || !freshTimestamp(feed.generatedAt || feed.syncedAt, now, DAY)) {
        throw new Error('Missing, empty or stale feed: ' + provider);
      }
      sources[provider] = { count: feed.events.length, observedAt: feed.generatedAt || feed.syncedAt };
      for (const row of feed.events) {
        if (typeof row?.id !== 'string' || !row.id) continue;
        if (allIds.has(row.id)) duplicateIds.add(row.id);
        allIds.add(row.id);
      }
    }
    for (const provider of PROVIDERS) {
      for (const row of feeds[provider].events) {
        if (!row?.id || row.partner !== provider || duplicateIds.has(row.id)) { increment('invalidOrDuplicateId'); continue; }
        if (Object.hasOwn(EVENT_DETAIL_ROUTES, row.id)) { increment('existingPilot'); continue; }
        const event = normalizeHomeFeaturedLocalEvent(row);
        const { country, city, actualCity, venueName } = resolveEventLocation(event);
        // Initial cohort deliberately Czech only. No country or language inference.
        if (country !== 'CZ' || !actualCity || !venueName) { increment('outsideCzechPilotOrMissingLocation'); continue; }
        const title = clean(row.title?.cs);
        const description = clean(row.description?.cs);
        if (!title || description.length < 200) { increment('insufficientCzechContent'); continue; }
        if (!realImage(row.image)) { increment('missingImage'); continue; }
        if (!isHomeFeaturedEligible(event, { now, leadHours: 24, horizonDays: 180 })) { increment('eventOrAffiliateEligibility'); continue; }
        const { date, time } = eventLocalStart(event);
        const bounds = eventDateBounds(event);
        if (!date || !time || (bounds.end && bounds.end !== bounds.start) || !localDateTime(date + 'T' + time + ':00')) { increment('notSingleTimedOccurrence'); continue; }
        const starts = eventStartInstant(event);
        const group = [fold(title), fold(actualCity || city)].join('|');
        if (!fold(title) || !fold(actualCity || city) || !Number.isFinite(starts)) { increment('invalidIdentity'); continue; }
        candidates.push({ id: row.id, provider, title, city: actualCity || city, venue: venueName,
          date, time, category: homeFeaturedBucket(event), descriptionLength: description.length,
          group, starts, score: homeFeaturedScore(event, {}, now) });
      }
    }
  } finally { dom.window.close(); }
  // One title/city group for both providers; never assert that similar rows are the same event.
  // Prefer higher-scoring, closer occurrences with deterministic ID tie-breaking.
  candidates.sort((a, b) => b.score - a.score || a.starts - b.starts || a.id.localeCompare(b.id, 'en'));
  const selected = [], groups = new Set();
  const add = candidate => {
    if (selected.length >= LIMIT || groups.has(candidate.group)) return false;
    selected.push(candidate);
    groups.add(candidate.group);
    return true;
  };
  // Alternate providers for balanced manual review; fill shortages from the remaining pool.
  while (selected.length < LIMIT) {
    let added = false;
    for (const provider of PROVIDERS) {
      const next = candidates.find(row => row.provider === provider && !groups.has(row.group));
      if (next && add(next)) added = true;
    }
    if (!added) break;
  }
  const byProvider = Object.fromEntries(PROVIDERS.map(provider => [provider, selected.filter(row => row.provider === provider).length]));
  return {
    version: 1, mode: 'review-only', generatedAt: now.toISOString(), sources,
    limit: LIMIT, eligibleOccurrences: candidates.length, eligibleTitleCityGroups: new Set(candidates.map(row => row.group)).size,
    rejected, selectedCount: selected.length, byProvider,
    candidates: selected.map(({ group, starts, score, ...row }) => row),
    publicationApproved: false
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (process.argv.includes('--preview-only') && process.env.CONTEXT !== 'deploy-preview') {
    console.log('[catalog candidates] skipped outside deploy preview');
    process.exit(0);
  }
  const production = process.argv.includes('--from-production');
  const feeds = Object.fromEntries(await Promise.all(PROVIDERS.map(async provider => {
    const name = provider + '-events.json';
    if (!production) return [provider, JSON.parse(await readFile(new URL('../public/data/' + name, import.meta.url), 'utf8'))];
    const response = await fetch('https://ajsee.cz/data/' + name, { signal: AbortSignal.timeout(20000), redirect: 'error' });
    if (!response.ok) throw new Error(provider + ': HTTP ' + response.status);
    return [provider, await response.json()];
  })));
  console.log('[catalog candidates] BEGIN review-only report');
  console.log(JSON.stringify(planCatalogCandidates(feeds), null, 2));
  console.log('[catalog candidates] END review-only report');
}
