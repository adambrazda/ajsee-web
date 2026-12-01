import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { JSDOM } from 'jsdom';

test('all home and catalogue locales use the same independent async consent entry before their main entry', () => {
  const files = [
    ['index.html', 'main'], ['events.html', 'events'], ['events/index.html', 'events'],
    ...['en','de','sk','pl','hu'].flatMap(lang => [[lang + '/index.html', 'main'], [lang + '/events/index.html', 'events']])
  ];
  const sources = new Set();
  for (const [file, name] of files) {
    const dom = new JSDOM(readFileSync('dist/' + file, 'utf8'));
    try {
      const doc = dom.window.document;
      const entries = doc.querySelectorAll('script[data-ajsee-early-consent]');
      assert.equal(entries.length, 1, file);
      const early = entries[0];
      assert.equal(early.type, 'module', file);
      assert.ok(early.hasAttribute('async'), file);
      const src = early.getAttribute('src');
      assert.match(src, /^\/assets\/cookie-early-[\w-]+\.js$/, file);
      assert.ok(existsSync('dist' + src), file);
      sources.add(src);
      const main = doc.querySelector('script[type="module"][src^="/assets/' + name + '-"]' + (name === 'main' ? ', script[type="module"][src^="/assets/index-"]' : ''));
      assert.ok(main && !main.hasAttribute('async'), file);
      assert.ok(early.compareDocumentPosition(main) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING, file);
    } finally { dom.window.close(); }
  }
  assert.equal(sources.size, 1, 'reuse the identical consent module URL');
});

test('other pages keep their existing bootstrap', () => {
  for (const file of ['about.html', 'en/about/index.html']) {
    assert.ok(!readFileSync('dist/' + file, 'utf8').includes('data-ajsee-early-consent'), file);
  }
});
