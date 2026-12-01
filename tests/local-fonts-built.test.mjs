import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const dist = path.resolve('dist');
const fonts = path.join(dist, 'fonts');
const families = {
  'inter': 'Inter',
  'plus-jakarta-sans': 'Plus Jakarta Sans',
  'playfair-display': 'Playfair Display',
  'poppins': 'Poppins'
};

function* files(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* files(file);
    else if (entry.isFile()) yield file;
  }
}

test('published assets do not contact Google Fonts', () => {
  assert.ok(existsSync(dist), 'build dist before testing');
  const remote = /fonts\.(?:googleapis|gstatic)\.com/i;
  const offenders = [...files(dist)]
    .filter(file => /\.(?:html|css|js|mjs)$/i.test(file))
    .filter(file => remote.test(readFileSync(file, 'utf8')));
  assert.deepEqual(offenders, [], 'external font references in built output');
});

test('local CSS, unicode subsets and valid WOFF2 assets are published', () => {
  for (const [slug, family] of Object.entries(families)) {
    const css = readFileSync(path.join(fonts, slug + '.css'), 'utf8');
    assert.ok(css.includes("font-family: '" + family + "'"));
    assert.ok(css.includes('font-display: swap'));
    assert.ok(css.includes('unicode-range:'));
    const references = [...css.matchAll(/url\(\.\/([^)]*\.woff2)\)/g)].map(match => match[1]);
    assert.ok(references.some(file => file.includes('-latin-')));
    assert.ok(references.some(file => file.includes('-latin-ext-')));
    for (const name of references) {
      const file = readFileSync(path.join(fonts, name));
      assert.equal(file.subarray(0, 4).toString('ascii'), 'wOF2', name);
    }
    assert.ok(readFileSync(path.join(fonts, slug + '-LICENSE.txt'), 'utf8').includes('SIL OPEN FONT LICENSE'));
  }
});

test('representative pages link the local fonts without JavaScript', () => {
  const cases = {
    'index.html': ['inter', 'plus-jakarta-sans'],
    'events.html': ['inter', 'plus-jakarta-sans'],
    'privacy-policy.html': ['inter', 'plus-jakarta-sans'],
    'londynske-muzikaly/index.html': ['inter', 'plus-jakarta-sans', 'playfair-display'],
    'en/london-musicals/index.html': ['inter', 'plus-jakarta-sans', 'playfair-display']
  };
  for (const [file, slugs] of Object.entries(cases)) {
    const html = readFileSync(path.join(dist, file), 'utf8');
    for (const slug of slugs) {
      assert.ok(html.includes('/fonts/' + slug + '.css'), file + ': missing ' + slug);
    }
  }
});
