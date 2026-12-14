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

// IDX-03A: inspect the final generated HTML, not just the source templates.
test('all 18 Bing-reported home, catalogue and About pages retain explicit image alternatives', () => {
  for (const lang of langs) {
    const prefix = lang === 'cs' ? '' : lang + '/';
    const files = [prefix + 'index.html', lang === 'cs' ? 'events.html' : prefix + 'events/index.html', lang === 'cs' ? 'about.html' : prefix + 'about/index.html'];
    for (const file of files) {
      const dom = load(file);
      try {
        const doc = dom.window.document;
        const images = [...doc.querySelectorAll('img')];
        assert.ok(images.length > 0, file);
        const missing = images.filter(img => !img.hasAttribute('alt')).map(img => img.getAttribute('src') || img.outerHTML.slice(0,120));
        assert.deepEqual(missing, [], file + ': images missing alt');
        for (const img of doc.querySelectorAll('.logo, .lang-current-flag, .about-founder-photo')) assert.ok(img.getAttribute('alt').trim(), file);
        for (const img of doc.querySelectorAll('.about-eye, .events-hero-eye')) assert.equal(img.getAttribute('alt'), '', file);
        for (const img of doc.querySelectorAll('[data-home-hero-photo] img')) assert.ok(img.getAttribute('alt').trim(), file);
      } finally { dom.window.close(); }
    }
  }
});

test('all six festival detail pages expose compact localized SEO titles without changing the official name', () => {
  const event = readJson('content/event-detail-pilot.json').events.find(item => item.id === 'smsticket-68785');
  const copy = readJson('content/event-detail-copy.json');
  for (const lang of langs) {
    const prefix = lang === 'cs' ? '' : lang + '/';
    const route = prefix + 'udalosti/' + event.slug + '/';
    const dom = load(route + 'index.html');
    try {
      const doc = dom.window.document;
      const graph = [...doc.querySelectorAll('script[type="application/ld+json"]')].flatMap(script => { const data = JSON.parse(script.textContent); return data['@graph'] || [data]; });
      const node = graph.find(node => node['@type'] === 'Event');
      const year = new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Prague',year:'numeric'}).format(new Date(doc.querySelector('time').dateTime));
      // Preserve the Hungarian year suffix rather than imposing English punctuation.
      const expected = copy[lang].events[event.id].seoTitle + ' – ' + doc.querySelector('.detail-eyebrow').textContent.split('·').at(-1).trim() + ' ' + year + (lang === 'hu' ? '.' : '') + ' | AJSEE';
      assert.equal(doc.title,expected,route);
      assert.ok([...doc.title].length <= 65,route);
      assert.equal(meta(doc,'meta[property="og:title"]'),doc.title,route);
      assert.equal(meta(doc,'meta[name="twitter:title"]'),doc.title,route);
      assert.equal(doc.querySelector('h1').textContent.replaceAll('\u00a0', ' ').trim(),event.title,route);
      if(node)assert.equal(node.name,event.title,route);
      assert.equal(doc.querySelector('link[rel=canonical]').href,'https://ajsee.cz/'+route,route);
      assert.equal(doc.querySelectorAll('link[hreflang]').length,7,route);
    } finally { dom.window.close(); }
  }
});
