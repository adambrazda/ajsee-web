// Automatic translations of the sellers' descriptions on title pages. A few
// batches a day fit the free Azure tier; the nightly build shows the results.
import { createHash } from 'node:crypto';

export const TITLE_TRANSLATION_STORE = 'title-translations-v1';
export const TITLE_TRANSLATION_JOBS = 'generated/title-translations/jobs.json';
export const TITLE_TRANSLATION_HANDOFF = 'generated/title-translations/ready.json';
const TRIES = 3, KEEP_DAYS = 90, MAX_ITEMS = 6000, MAX_TEXTS = 80;
const UNSAFE = /[<>\u0000-\u001f\u007f]/, HASH = /^[a-f0-9]{24}$/;

export const textHash = text => createHash('sha256').update(text).digest('hex').slice(0, 24);
const paragraphs = text => text.split('\n').map(line => line.trim()).filter(Boolean);
const day = now => now.toISOString().slice(0, 10);
const size = texts => texts.reduce((sum, text) => sum + text.length, 0);

// Titles that stay on sale longest and play most often come first. A language
// with our own text is left out; a text shared by several titles is sent once.
export function translationJobs(cities, { languages, sourceOf, now = new Date() }) {
  const jobs = new Map();
  for (const city of cities) for (const page of city.titles) {
    const last = Math.max(...page.rows.map(row => row.expiresAt)), texts = paragraphs(page.description || '');
    if (last < +now + 3 * 86400000 || !texts.length || texts.length > MAX_TEXTS || texts.some(text => UNSAFE.test(text))) continue;
    const hash = textHash(page.description), wanted = languages.filter(lang => lang !== sourceOf(city) && !page.texts?.[lang]);
    const known = jobs.get(hash);
    if (known) { known.languages = languages.filter(lang => known.languages.includes(lang) || wanted.includes(lang)); known.dates += page.rows.length; known.last = Math.max(known.last, last); }
    else if (wanted.length) jobs.set(hash, { hash, texts, languages: wanted, dates: page.rows.length, last });
  }
  return [...jobs.values()].sort((a, b) => b.dates - a.dates || b.last - a.last || a.hash.localeCompare(b.hash)).map(({ hash, texts, languages: wanted }) => ({ hash, texts, languages: wanted }));
}

export function validState(value) {
  if (!value) return { version: 1, items: {}, tries: {} };
  if (value.version !== 1 || !value.items || !value.tries || Object.entries(value.items).some(([hash, item]) => !HASH.test(hash) || !Array.isArray(item?.texts) || !item.texts.length || item.texts.some(text => typeof text !== 'string' || UNSAFE.test(text)))) throw Error('Invalid title translations');
  return value;
}
export function nextBatch(jobs, lang, state, limit) {
  const batch = [];
  let used = 0;
  for (const job of jobs) {
    if (!job.languages.includes(lang) || state.items[job.hash] || (state.tries[job.hash] || 0) >= TRIES) continue;
    const length = size(job.texts);
    if (length > limit || used + length > limit) continue;
    batch.push(job);
    used += length;
    if (batch.length === 40) break;
  }
  return batch;
}
export function withResults(state, batch, results, jobs, now) {
  const wanted = new Set(jobs.map(job => job.hash)), oldest = day(new Date(+now - KEEP_DAYS * 86400000));
  const items = Object.fromEntries(Object.entries(state.items).filter(([hash, item]) => wanted.has(hash) || item.on >= oldest));
  const tries = Object.fromEntries(Object.entries(state.tries).filter(([hash]) => wanted.has(hash)));
  let at = 0;
  for (const job of batch) {
    if (results) { items[job.hash] = { on: day(now), texts: results.slice(at, at + job.texts.length) }; at += job.texts.length; delete tries[job.hash]; }
    else tries[job.hash] = (tries[job.hash] || 0) + 1;
  }
  if (Object.keys(items).length > MAX_ITEMS) throw Error('Too many title translations');
  return { version: 1, items, tries };
}

// One request per run. Only a rejected or broken answer counts as an attempt;
// a spent quota or an unverified resource simply waits for the next run.
export async function translateNext({ jobs, config, store, translate, now = new Date() }) {
  for (const lang of config.languages) {
    const entry = await store.getWithMetadata(lang, { type: 'json' }), state = validState(entry?.data);
    const batch = nextBatch(jobs, lang, state, config.charactersPerRun);
    if (!batch.length) continue;
    const save = async results => {
      const written = await store.setJSON(lang, withResults(state, batch, results, jobs, now), entry ? { onlyIfMatch: entry.etag } : { onlyIfNew: true });
      if (written?.modified !== true) throw Error('Title translations changed meanwhile');
    };
    let results;
    try { results = await translate({ texts: batch.flatMap(job => job.texts), targetLanguage: lang }); }
    catch (error) {
      if (!/quota unavailable|not verified|verification unavailable/i.test(error.message)) await save(null);
      return { status: 'failed', lang, titles: batch.length, reason: error.message };
    }
    await save(results);
    return { status: 'translated', lang, titles: batch.length, characters: size(batch.flatMap(job => job.texts)), ready: Object.keys(state.items).length + batch.length };
  }
  return { status: 'complete' };
}

// Read by the build plugin; the store itself is out of reach of build scripts.
export async function readTitleTranslations({ getStoreFn, languages }) {
  const store = getStoreFn({ name: TITLE_TRANSLATION_STORE, consistency: 'strong' }), ready = {};
  for (const lang of languages) ready[lang] = Object.fromEntries(Object.entries(validState(await store.get(lang, { type: 'json' })).items).map(([hash, item]) => [hash, item.texts]));
  return ready;
}
export function attachTranslations(cities, ready) {
  let attached = 0;
  for (const city of cities) for (const page of city.titles) {
    const hash = textHash(page.description || ''), auto = Object.fromEntries(Object.entries(ready || {}).flatMap(([lang, items]) => items[hash] && !page.texts?.[lang] ? [[lang, items[hash].join('\n')]] : []));
    if (Object.keys(auto).length) { page.auto = auto; attached += Object.keys(auto).length; }
  }
  return attached;
}
