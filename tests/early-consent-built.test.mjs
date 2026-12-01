import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { JSDOM } from 'jsdom';

test('all catalogue locales have a single independent async consent entry before the main entry', () => {
  for (const file of ['events.html', 'events/index.html', ...['en','de','sk','pl','hu'].map(lang => lang + '/events/index.html')]) {
    const dom = new JSDOM(readFileSync('dist/' + file, 'utf8'));
    try {
      const doc = dom.window.document;
      const entries = doc.querySelectorAll('script[data-ajsee-early-consent]');
      assert.equal(entries.length, 1, file);
      const early = entries[0];
      assert.equal(early.type, 'module', file);
      assert.ok(early.hasAttribute('async'), file);
      assert.match(early.getAttribute('src'), /^\/assets\/cookie-early-[\w-]+\.js$/, file);
      assert.ok(existsSync('dist' + early.getAttribute('src')), file);
      const main = doc.querySelector('script[type="module"][src^="/assets/events-"]');
      assert.ok(main && !main.hasAttribute('async'), file);
      assert.ok(early.compareDocumentPosition(main) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING, file);
    } finally { dom.window.close(); }
  }
});

test('homepage retains its normal module bootstrap without a second async entry', () => {
  for (const file of ['index.html', ...['en','de','sk','pl','hu'].map(lang => lang + '/index.html')]) {
    assert.ok(!readFileSync('dist/' + file, 'utf8').includes('data-ajsee-early-consent'), file);
  }
});
