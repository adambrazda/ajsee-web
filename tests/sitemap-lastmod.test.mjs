import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { REGISTRY_XML } from '../scripts/sitemap-publication.mjs';
import { validLastmod, validateRegistryDates, readMeaningfulLastmods, meaningfulDate } from '../scripts/generate-sitemap.cjs';

const origin = 'https://ajsee.cz';
test('lastmod accepts real calendar dates, never impossible or future dates', () => {
  const today = '2026-12-03';
  for (const value of ['2026-02-30','2026-13-01','2026-12-04','2026-12-01junk','2026-12-01Tbad',null]) assert.equal(validLastmod(value, today), undefined);
  assert.equal(validLastmod('2024-02-29', today), '2024-02-29');
  assert.equal(validLastmod('2026-12-02T07:30:00+01:00', today), '2026-12-02');
});

test('exact canonical override changes one language only and null omits a date', () => {
  const state = { dates: new Map([['/about','2026-10-19']]), overrides: new Map([['/en/about/','2026-12-03'],['/de/about/',undefined]]) };
  assert.equal(meaningfulDate(origin+'/en/about/', state),'2026-12-03');
  for (const route of ['/about','/sk/about/','/pl/about/','/hu/about/']) assert.equal(meaningfulDate(origin+route,state),'2026-10-19');
  assert.equal(meaningfulDate(origin+'/de/about/',state),undefined);
});

test('published sitemap uses documented audit dates and omits unknown dates', () => {
  const state = readMeaningfulLastmods();
  const xml = new JSDOM(fs.readFileSync(fs.existsSync(REGISTRY_XML)?REGISTRY_XML:'dist/sitemap.xml','utf8'),{contentType:'application/xml'});
  try {
    const entries = [...xml.window.document.querySelectorAll('url')].map(n=>[n.querySelector('loc').textContent,n.querySelector('lastmod')?.textContent]);
    const map = new Map(entries);
    assert.equal(map.size,entries.length);
    for(const [route,date] of state.overrides) {
      assert.ok(map.has(origin+route),route);
      assert.equal(map.get(origin+route),date,route);
    }
    for(const [url,date] of map) {
      assert.equal(date,meaningfulDate(url,state),url);
      if(date) assert.equal(validLastmod(date),date,url);
    }
    assert.equal(meaningfulDate(origin+'/udalosti/tip-not-in-registry/',state),undefined);
  } finally { xml.window.close(); }
});

test('all explicit registry sections reject typos and future dates', () => {
  const today = '2026-12-03';
  const fixture = () => ({ pages: { '/': '2026-12-02' }, templates: { reviews: '2026-12-02' }, localizedPages: { '/en/': null } });
  assert.doesNotThrow(() => validateRegistryDates(fixture(), today));
  for (const section of ['pages', 'templates', 'localizedPages']) {
    for (const value of ['2026-02-30', '2026-12-04', '2026-12-02T00:00:00Z', '', 42]) {
      const updates = fixture();
      updates[section].bad = value;
      assert.throws(() => validateRegistryDates(updates, today), new RegExp(section + '\\.' + 'bad'));
    }
  }
  for (const section of ['pages', 'templates']) {
    const updates = fixture();
    updates[section].bad = null;
    assert.throws(() => validateRegistryDates(updates, today), /Invalid lastmod registry date/);
  }
});

test('audited review, guide and pilot detail links have at least the December 2 baseline', () => {
  const state = readMeaningfulLastmods();
  const guides = JSON.parse(fs.readFileSync('content/microguides/index.json','utf8')).items.filter(x => x.status === 'published');
  const reviews = fs.readdirSync('content/reviews/items').filter(x => x.endsWith('.json')).map(x => JSON.parse(fs.readFileSync('content/reviews/items/' + x,'utf8'))).filter(x => x.status === 'published' && x.published === true && !x.previewOnly);
  const events = JSON.parse(fs.readFileSync('content/event-detail-pilot.json','utf8')).events;
  for (const prefix of ['', '/en', '/de', '/sk', '/pl', '/hu']) {
    for (const [section, items] of [['reviews', reviews], ['microguides', guides], ['udalosti', events]]) {
      for (const item of items) {
        const url = origin + prefix + '/' + section + '/' + item.slug + '/';
        const date = meaningfulDate(url, state);
        assert.ok(date && date >= '2026-12-02', url + ': ' + date);
      }
    }
  }
});
