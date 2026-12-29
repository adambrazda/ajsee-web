import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');

test('the homepage does not download every language or the whole review index', () => {
  for (const file of ['src/home-entry.js', 'src/main.js', 'src/events-entry.js']) {
    assert.doesNotMatch(read(file), /langsToPrefetch/, file);
  }
  const home = read('src/home-entry.js');
  assert.match(home, /fetchJson\('\/content\/reviews\/home\.json'\)\s*\.catch\(\(\) => fetchJson\('\/content\/reviews\/index\.json'\)\)/);
  assert.match(home, /HOME_CONTENT_CACHE\.delete\(url\)/);
});

test('the small homepage file holds the first articles of the full index', { skip: !existsSync(new URL('../public/content/reviews/home.json', import.meta.url)) }, () => {
  const all = JSON.parse(read('public/content/reviews/index.json')).items;
  const home = JSON.parse(read('public/content/reviews/home.json')).items;
  const expected = all.filter(x => x.status === 'published' && x.published)
    .sort((a, b) => Number(b.featured) - Number(a.featured) || Date.parse(b.sortDate) - Date.parse(a.sortDate))
    .slice(0, 4).map(x => x.slug);
  assert.deepEqual(home.map(x => x.slug), expected);
});
