import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';

const langs = ['cs', 'en', 'de', 'sk', 'pl', 'hu'];
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const load = file => new JSDOM(fs.readFileSync('dist/' + file, 'utf8'));
const guides = readJson('content/microguides/index.json').items.filter(item => item.status === 'published');
const meta = (doc, selector) => doc.querySelector(selector)?.getAttribute('content');

for (const lang of langs) {
  const prefix = lang === 'cs' ? '' : lang + '/';
  test(lang + ': home discovery metadata agrees across HTML, social metadata and JSON-LD', () => {
    const source = readJson('src/locales/' + lang + '.json');
    const fallback = readJson('public/locales/' + lang + '.json');
    const description = source.seo.home.description;
    assert.ok(description.length >= 120 && description.length <= 155);
    assert.equal(source['seo.home.description'], description);
    assert.equal(source.seo.home.ogDescription, description);
    assert.equal(source['seo.home.ogDescription'], description);
    assert.equal(fallback.seo.home.description, description);
    const dom = load(prefix + 'index.html');
    try {
      const doc = dom.window.document;
      assert.equal(doc.querySelectorAll('meta[name="description"]').length, 1);
      assert.equal(meta(doc, 'meta[name="description"]'), description);
      assert.equal(meta(doc, 'meta[property="og:description"]'), description);
      assert.equal(meta(doc, 'meta[name="twitter:description"]'), description);
      assert.equal(meta(doc, 'meta[property="og:title"]'), doc.title);
      assert.equal(meta(doc, 'meta[name="twitter:title"]'), doc.title);
      const nodes = [...doc.querySelectorAll('script[type="application/ld+json"]')]
        .flatMap(script => { const data = JSON.parse(script.textContent); return data['@graph'] || [data]; });
      const page = nodes.find(node => node['@type'] === 'WebPage');
      assert.ok(page, 'homepage WebPage structured data missing');
      assert.equal(page.description, description);
      assert.equal(page.inLanguage, lang);
    } finally { dom.window.close(); }
  });

  test(lang + ': About page title is descriptive and consistent', () => {
    const source = readJson('src/locales/' + lang + '/about.json');
    const base = readJson('src/locales/' + lang + '.json');
    const fallback = readJson('public/locales/' + lang + '/about.json');
    const title = source.seo.about.title;
    assert.ok(title.length >= 35 && title.length <= 65);
    assert.equal(source.seo.about.ogTitle, title);
    assert.equal(base.seo.about.title, title);
    assert.equal(base['seo.about.title'], title);
    assert.equal(fallback.seo.about.title, title);
    const dom = load(lang === 'cs' ? 'about.html' : prefix + 'about/index.html');
    try {
      const doc = dom.window.document;
      assert.equal(doc.title, title);
      assert.equal(meta(doc, 'meta[property="og:title"]'), title);
      assert.equal(meta(doc, 'meta[name="twitter:title"]'), title);
      assert.equal(doc.querySelector('.about-eye')?.getAttribute('alt'), '');
    } finally { dom.window.close(); }
  });

  test(lang + ': microguide cover images preserve the editorial alternative text', () => {
    const dom = load(prefix + 'microguides/index.html');
    try {
      const doc = dom.window.document;
      for (const guide of guides) {
        const data = readJson('content/microguides/' + guide.slug + '.' + lang + '.json');
        if (!data.cover) continue;
        const card = [...doc.querySelectorAll('a.mg-card-link')].find(a => a.getAttribute('href') === '/' + prefix + 'microguides/' + guide.slug + '/');
        assert.ok(card, guide.slug);
        const image = card.querySelector('img');
        assert.ok(image, guide.slug);
        assert.equal(image.getAttribute('alt'), data.coverAlt || '', guide.slug);
        assert.ok(card.getAttribute('aria-label'), guide.slug);
      }
    } finally { dom.window.close(); }
  });
}
