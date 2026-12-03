import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { validLastmod, readMeaningfulLastmods, meaningfulDate } from '../scripts/generate-sitemap.cjs';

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
  const xml = new JSDOM(fs.readFileSync('dist/sitemap.xml','utf8'),{contentType:'application/xml'});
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
