import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import settings from '../content/title-auto-translation.json' with { type: 'json' };
import { createTitleTranslation } from '../netlify/functions/title-translate.js';
import { config } from '../scripts/build-title-pages.mjs';
import { BODY_TOKEN, HEAD_TOKEN } from '../shared/event-details/page.js';
import { TITLE_COPY, TITLE_LANGS } from '../shared/title-pages-copy.js';
import { renderTitlePage, selectTitlePages, sourceLanguage } from '../shared/title-pages.js';
import { createAzureF0Translator } from '../shared/translations/azure-f0.js';
import { attachTranslations, nextBatch, readTitleTranslations, translateNext, translationJobs, validState } from '../shared/translations/title-translations.js';

const now = new Date('2026-12-23T12:00:00Z'), languages = settings.languages;
const text = 'Slavný příběh o lásce a zradě se vrací na jeviště v nové inscenaci.\n' + 'Popis představení od prodejce pokračuje dál. '.repeat(4).trim();
const event = (id, title, date, extra = {}) => ({ id: 'colosseumticket-' + id, partner: 'colosseumticket', title: { cs: title }, date, time: '19:00:00', datetime: date + 'T19:00:00', timezone: 'Europe/Prague', image: 'https://example.com/a.jpg',
  description: { cs: text }, location: { city: 'Praha', country: 'CZ' }, venue: { name: 'Divadlo' }, price: { min: 300, max: 900, currency: 'CZK' }, tickets: 'https://colosseumticket.cz/cs/akce/' + id + '?a_box=test', taxonomy: { domains: ['stage'], eventTypes: ['theatre'], genres: [] }, ...extra });
const cities = () => selectTitlePages([event('a', 'Hra', '2027-02-02'), event('b', 'Drama', '2027-01-12', { description: { cs: 'Jiný dlouhý popis od prodejce. '.repeat(6) } }), event('c', 'Drama', '2027-01-13', { description: { cs: 'Jiný dlouhý popis od prodejce. '.repeat(6) } }), event('d', 'Zítřek', '2026-12-24')], config, { now });
const memory = () => {
  const data = new Map();
  let version = 0;
  return { data, async get(key) { return data.get(key)?.data ?? null; }, async getWithMetadata(key) { return data.get(key) ?? null; },
    async setJSON(key, value, { onlyIfNew, onlyIfMatch } = {}) {
      if (onlyIfNew ? data.has(key) : data.get(key)?.etag !== onlyIfMatch) return { modified: false };
      data.set(key, { data: structuredClone(value), etag: 'v' + ++version });
      return { modified: true };
    } };
};
const translate = async ({ texts, targetLanguage }) => texts.map((_, i) => `Translated ${targetLanguage} sentence number ${i} is long enough to introduce the title.`);

test('jobs contain each current text once, most played first, without languages we wrote ourselves', () => {
  const all = cities(), praha = all.find(city => city.slug === 'praha');
  praha.titles.find(page => page.slug === 'hra').texts = { cs: {}, en: {} };
  const jobs = translationJobs(all, { languages, sourceOf: sourceLanguage, now });
  assert.equal(jobs.length, 2);
  assert.match(jobs[0].texts[0], /^Jiný/);
  assert.deepEqual([jobs[0].languages, jobs[1].languages], [languages, languages.filter(lang => lang !== 'en')]);
  assert.equal(jobs[1].texts.length, 2);
});

test('batches fill the languages one after another, survive failures and are never sent twice', async () => {
  const jobs = translationJobs(cities(), { languages, sourceOf: sourceLanguage, now }), store = memory(), run = (options = {}) => translateNext({ jobs, config: settings, store, translate, now, ...options });
  assert.deepEqual(await run({ translate: async () => { throw Error('Free quota unavailable'); } }), { status: 'failed', lang: 'en', titles: 2, reason: 'Free quota unavailable' });
  assert.equal(store.data.size, 0);
  assert.equal((await run()).status, 'translated');
  assert.equal(nextBatch(jobs, 'en', store.data.get('en').data, 9500).length, 0);
  for (let i = 0; i < 3; i++) assert.equal((await run({ translate: async () => { throw Error('Invalid F0 translation response'); } })).lang, 'de');
  assert.equal((await run()).lang, 'pl');
  assert.equal(nextBatch(jobs, 'hu', validState(null), 1).length, 0);
  assert.equal((await run()).lang, 'hu');
  assert.equal((await run()).lang, 'sk');
  assert.deepEqual(await run({ translate: () => assert.fail('nothing left') }), { status: 'complete' });
});

test('a page shows a labelled automatic translation without becoming indexable', async () => {
  const all = cities(), store = memory(), shell = `<!doctype html><html lang="cs"><head>${HEAD_TOKEN}</head><body data-page="event-detail">${BODY_TOKEN}</body></html>`;
  await translateNext({ jobs: translationJobs(all, { languages, sourceOf: sourceLanguage, now }), config: settings, store, translate, now });
  assert.equal(attachTranslations(all, await readTitleTranslations({ getStoreFn: () => store, languages })), 3);
  const city = all.find(item => item.slug === 'praha'), page = city.titles.find(item => item.slug === 'hra');
  const open = lang => new JSDOM(renderTitlePage(shell, city, page, { now, lang })).window.document;
  const en = open('en');
  assert.match(en.querySelector('.detail-lead').textContent, /^Translated en/);
  assert.equal(en.querySelector('.detail-editorial [lang]'), null);
  assert.match(en.querySelector('.detail-price-note').textContent, /automatically/);
  assert.match(en.querySelector('meta[name=robots]').content, /noindex/);
  assert.equal(open('de').querySelector('.detail-editorial p').lang, 'cs');
  assert.doesNotMatch(open('cs').body.textContent, /Translated/);
  assert.ok(TITLE_LANGS.every(lang => TITLE_COPY[lang].byAuto('X').includes('X')));
});

test('one request carries many paragraphs; texts already in the target language stay untouched', async () => {
  let sent = 0;
  const make = answer => createAzureF0Translator({ verifyFreeResource: async () => ({ sku: 'F0', kind: 'TextTranslation', key: 'k'.repeat(32), region: 'northeurope' }), reserveFreeCharacters: async ({ characters }) => { sent += characters; return true; },
    fetchImpl: async (url, init) => { assert.equal(url.searchParams.has('from'), false); const body = JSON.stringify(answer(JSON.parse(init.body))); return { ok: true, text: async () => body }; } });
  const good = make(items => items.map(({ Text }) => ({ detectedLanguage: { language: Text === 'Hello' ? 'en' : 'cs', score: 1 }, translations: [{ to: 'en', text: Text === 'Hello' ? 'Hello!' : 'Hi' }] })));
  assert.deepEqual(await good.translateTexts({ texts: ['Ahoj', 'Hello'], targetLanguage: 'en' }), ['Hi', 'Hello']);
  assert.equal(sent, 9);
  for (const answer of [() => [], items => items.map(() => ({ translations: [{ to: 'en', text: '<b>x</b>' }] })), items => items.map(() => ({ translations: [{ to: 'de', text: 'x' }] }))]) await assert.rejects(make(answer).translateTexts({ texts: ['Ahoj'], targetLanguage: 'en' }), /Invalid F0/);
  await assert.rejects(good.translateTexts({ texts: ['a\nb'], targetLanguage: 'en' }), /Invalid translation input/);
});

test('the scheduled run works only on the published production site and never throws', async () => {
  const seen = [], log = { info: (...args) => seen.push(args), error: (...args) => seen.push(args) }, loadJobs = async () => { seen.push('jobs'); return { jobs: [] }; };
  const run = createTitleTranslation({ env: {}, log, loadJobs, getStoreFn: memory, fetchImpl: () => assert.fail('no request') });
  await run(null, { deploy: { context: 'deploy-preview', published: false } });
  await createTitleTranslation({ settings: { ...settings, enabled: false }, log, loadJobs })(null, { deploy: { context: 'production', published: true } });
  assert.equal(seen.length, 0);
  await run(null, { deploy: { context: 'production', published: true } });
  assert.match(seen.at(-1)[0], /skipped/);
});
