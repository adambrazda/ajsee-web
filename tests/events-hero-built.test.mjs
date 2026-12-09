import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { JSDOM } from 'jsdom';
import sharp from 'sharp';

const widths = [256, 352, 512, 704, 1056];
const locales = ['cs', 'en', 'de', 'sk', 'pl', 'hu'];
const original = await fs.readFile('dist/images/ajsee-events-eye.jpg');
const mask = await fs.readFile('dist/images/ajsee-events-eye-mask.webp');

test('all six built Events pages retain the mobile placeholder, desktop WebP sizes and exact JPEG fallback', async () => {
  let expectedSrcset;
  for (const lang of locales) {
    const file = lang === 'cs' ? 'dist/events.html' : 'dist/' + lang + '/events/index.html';
    const dom = new JSDOM(await fs.readFile(file, 'utf8'));
    try {
      const doc = dom.window.document;
      const eyes = doc.querySelectorAll('.events-hero-eye');
      assert.equal(eyes.length, 1, file);
      const img = eyes[0];
      const picture = img.parentElement;
      assert.equal(picture.localName, 'picture', file);
      const children = [...picture.children];
      assert.deepEqual(children.map(c => c.localName), ['source', 'source', 'img'], file);
      const [mobile, responsive] = children;
      assert.equal(mobile.getAttribute('media'), '(max-width: 720px)', file);
      assert.match(mobile.getAttribute('srcset'), /^data:image\/gif;base64,/, file);
      assert.equal(responsive.getAttribute('type'), 'image/webp', file);
      assert.equal(responsive.getAttribute('media'), '(min-width: 721px)', file);
      assert.equal(responsive.getAttribute('sizes'), '(min-width: 1100px) 352px, 256px', file);
      const srcset = responsive.getAttribute('srcset');
      expectedSrcset ??= srcset;
      assert.equal(srcset, expectedSrcset, file);
      assert.equal(img.getAttribute('src'), '/images/ajsee-events-eye.jpg', file);
      assert.equal(img.getAttribute('width'), '1254', file);
      assert.equal(img.getAttribute('height'), '1254', file);
      assert.equal(img.getAttribute('alt'), '', file);
      assert.equal(img.getAttribute('loading'), 'eager', file);
      assert.equal(img.getAttribute('fetchpriority'), 'high', file);
      assert.ok(img.closest('[aria-hidden="true"]'), file);
    } finally { dom.window.close(); }
  }
  const candidates = expectedSrcset.split(', ').map(s => s.split(' '));
  assert.deepEqual(candidates.map(([,w]) => Number(w.slice(0,-1))), widths);
  for (const [src, descriptor] of candidates) {
    const width = Number(descriptor.slice(0,-1));
    assert.match(src, /^\/images\/events-hero\/eye-\d+-[a-f0-9]{16}\.webp$/);
    const bytes = await fs.readFile('dist' + src);
    const info = await sharp(bytes).metadata();
    assert.equal(info.format, 'webp');
    assert.equal(info.width, width);
    assert.equal(info.height, width);
    const hash = createHash('sha256').update(bytes).digest('hex').slice(0,16);
    assert.equal(src, '/images/events-hero/eye-' + width + '-' + hash + '.webp');
    assert.ok(bytes.length < original.length, src);
  }
});
test('original approved JPEG and alpha mask remain byte-for-byte unchanged in dist', () => {
  assert.equal(createHash('sha256').update(original).digest('hex'), '0e2b82ebe55ef267242de27feb51744d9b5c8412d7795fb1b5d59293b17e40fe');
  assert.equal(createHash('sha256').update(mask).digest('hex'), '3a25910d0a5cad85c906702bc1031aacb5386b2addf13ca9b23d56a9cb6c6a97');
});
