import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { selectEventLandings, renderEventLanding } from '../scripts/event-landing-pages.mjs';
import { BODY_TOKEN, HEAD_TOKEN } from '../shared/event-details/page.js';

const now = new Date('2026-12-01T10:00:00Z');
const shell = `<html lang="cs"><head>${HEAD_TOKEN}</head><body data-page="event-detail">${BODY_TOKEN}</body></html>`;
const occurrence = (id, city, category, extra = {}) => ({
  id, title: '<' + id + '>', partner: 'smsticket', category, date: '2026-12-10',
  taxonomy: { domains: [{ concert: 'music', theatre: 'stage', sport: 'sport' }[category]], eventTypes: [category] },
  location: { city, country: 'CZ' }, venue: { name: 'Sál', city },
  tickets: 'https://www.smsticket.cz/vstupenky/' + id + '?a_box=preserved',
  image: 'https://www.smsticket.cz/cdn/events/event.jpg', ...extra
});

test('pilot pages expose city and category specific events, actual dates and affiliate URLs in HTML', () => {
  const listings = selectEventLandings([
    occurrence('koncert', 'Praha 9', 'concert'), occurrence('hra', 'Brno', 'theatre'), occurrence('sport', 'Praha', 'sport'),
    occurrence('wrong-country', 'Praha', 'concert', { location: { city: 'Praha', country: 'SK' } }),
    occurrence('past', 'Praha', 'concert', { date: '2026-11-30' }),
    occurrence('unapproved', 'Praha', 'concert', { tickets: 'https://example.com' })
  ], now);
  assert.deepEqual(listings.map(page => page.results.map(event => event.id)), [['koncert'], ['hra'], ['sport']]);
  const { window } = new JSDOM(renderEventLanding(shell, listings[0]));
  const doc = window.document;
  assert.equal(doc.body.dataset.page, 'event-landing');
  assert.equal(doc.querySelector('h1').textContent, 'Koncerty v Praze');
  assert.equal(doc.querySelector('link[rel="canonical"]').href, 'https://ajsee.cz/akce/koncerty-praha/');
  const ticket = doc.querySelector('[data-partner]');
  assert.ok(ticket.relList.contains('sponsored'));
  assert.equal(new URL(ticket.href).searchParams.get('a_box'), 'preserved');
  assert.equal(doc.querySelector('article h3').textContent, '<koncert>');
  assert.equal(doc.querySelector('article time').dateTime, '2026-12-10');
  const filters = new URL(doc.querySelector('a[href^="/events?"]').getAttribute('href'), 'https://ajsee.cz').searchParams;
  assert.equal(filters.get('city'), 'Praha');
  assert.equal(filters.get('cityCc'), 'CZ');
  assert.equal(filters.get('category'), 'concert');
  window.close();
});

test('an empty category keeps its original information and a working catalogue link', () => {
  const [page] = selectEventLandings([], now);
  const { window } = new JSDOM(renderEventLanding(shell, page));
  const doc = window.document;
  assert.match(doc.querySelector('.detail-status').textContent, /momentálně/);
  assert.equal(doc.querySelectorAll('article').length, 0);
  assert.ok(doc.querySelector('a[href^="/events?"]'));
  window.close();
});
