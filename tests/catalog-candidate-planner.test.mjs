import test from 'node:test';
import assert from 'node:assert/strict';
import { planCatalogCandidates } from '../scripts/plan-catalog-details.mjs';

const now = new Date('2026-12-14T20:00:00Z');
const make = (provider, id, extra = {}) => ({
  id: provider + '-' + id, partner: provider,
  title: { cs: 'Koncert ' + id },
  description: { cs: 'Popis skutečné hudební akce. '.repeat(12) },
  date: '2027-01-10', time: '19:00', datetime: '2027-01-10T19:00:00',
  location: { city: 'Brno', country: 'CZ' }, venue: { name: 'Sál', city: 'Brno' },
  image: 'https://example.test/event.jpg',
  tickets: 'https://' + (provider === 'smsticket' ? 'www.smsticket.cz' : 'colosseumticket.cz') + '/vstupenky/' + id + '?a_box=preserved',
  category: 'music', categories: ['Hudba'], types: ['Koncert'], genres: ['Pop'],
  ...extra
});
const feeds = (sms, col) => ({
  smsticket: { generatedAt: now.toISOString(), events: sms },
  colosseumticket: { generatedAt: now.toISOString(), events: col }
});

test('selection caps the report at 50, alternates providers and is deterministic', () => {
  const input = feeds(
    Array.from({ length: 60 }, (_, i) => make('smsticket', 's' + i)),
    Array.from({ length: 60 }, (_, i) => make('colosseumticket', 'c' + i))
  );
  const first = planCatalogCandidates(input, { now });
  const second = planCatalogCandidates(feeds([...input.smsticket.events].reverse(), [...input.colosseumticket.events].reverse()), { now });
  assert.equal(first.selectedCount, 50);
  assert.deepEqual(first.byProvider, { smsticket: 25, colosseumticket: 25 });
  assert.deepEqual(first.candidates, second.candidates);
  assert.equal(first.publicationApproved, false);
  assert.equal(first.mode, 'review-only');
});

test('duplicates, insufficient Czech text, missing location and unsafe partner URLs do not become candidates', () => {
  const a = make('smsticket', 'first', { title: { cs: 'Muzikál X' } });
  const b = make('colosseumticket', 'second', { title: { cs: 'MUZIKAL X' } });
  const result = planCatalogCandidates(feeds([
    a, make('smsticket', 'duplicate'), make('smsticket', 'duplicate'),
    make('smsticket', 'short', { description: { cs: '<p>Krátký text</p>' } }),
    make('smsticket', 'wrong-lang', { description: { en: 'English '.repeat(40) } }),
    make('smsticket', 'no-country', { location: { city: 'Brno' } }),
    make('smsticket', 'no-affiliate', { tickets: 'https://smsticket.cz/event' }),
    make('smsticket', 'fallback', { image: '/images/fallbacks/concert0.jpg' }),
    make('smsticket', 'no-time', { time: '' })
  ], [b]), { now });
  assert.equal(result.eligibleOccurrences, 2);
  assert.equal(result.eligibleTitleCityGroups, 1);
  assert.equal(result.selectedCount, 1);
  assert.equal(result.rejected.invalidOrDuplicateId, 2);
  assert.equal(result.rejected.insufficientCzechContent, 2);
});

test('missing or stale sources fail closed rather than pretending to select a complete cohort', () => {
  const input = feeds([make('smsticket', 'a')], [make('colosseumticket', 'b')]);
  input.colosseumticket.generatedAt = '2026-12-12T20:00:00Z';
  assert.throws(() => planCatalogCandidates(input, { now }), /stale feed: colosseumticket/);
  assert.throws(() => planCatalogCandidates({ smsticket: input.smsticket }, { now }), /colosseumticket/);
});


test('catalog cohort balances available categories, caps city-suffixed tours and excludes imminent dates', () => {
  const stage = { category: 'arts', categories: ['Představení'], types: ['Divadlo'], genres: ['Muzikál'] };
  const tour = ['Brno', 'Praha', 'Ostrava', 'Plzeň', 'Olomouc'].map((city, i) =>
    make('smsticket', 'tour' + i, { ...stage, title: { cs: 'Aladin | ' + city },
      location: { city, country: 'CZ' }, venue: { name: 'Sál', city } }));
  const input = feeds([
    ...tour,
    make('smsticket', 'soon', { date: '2026-12-20', datetime: '2026-12-20T19:00:00' }),
    ...Array.from({ length: 30 }, (_, i) => make('smsticket', 'concert' + i))
  ], Array.from({ length: 30 }, (_, i) => make('colosseumticket', 'play' + i, {
    ...stage, categories: ['Divadlo'], title: { cs: 'Hra ' + i }
  })));
  const report = planCatalogCandidates(input, { now });
  assert.equal(report.selectedCount, 50);
  assert.deepEqual(report.byProvider, { smsticket: 25, colosseumticket: 25 });
  assert.ok(report.byCategory.stage > 0 && report.byCategory.concert > 0);
  assert.ok(report.candidates.filter(row => row.title.startsWith('Aladin | ')).length <= 2);
  assert.ok(!report.candidates.some(row => row.id === 'smsticket-soon'));
  assert.equal(report.policy.minLeadDays, 14);
  assert.equal(report.publicationApproved, false);
});
