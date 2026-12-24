import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { packVisitorPages } from '../scripts/pack-visitor-pages.mjs';

test('only pages outside search are packed, and each one keeps its address', async () => {
  const dist = await mkdtemp(path.join(os.tmpdir(), 'pack-'));
  try {
    const page = async (route, robots = '') => { await mkdir(path.join(dist, route), { recursive: true }); await writeFile(path.join(dist, route, 'index.html'), `<html><head>${robots}</head></html>`); };
    const hidden = '<meta name="robots" content="noindex, follow">';
    await page('akce/brno'); await page('akce/brno/hamlet'); await page('en/akce/brno'); await page('en/akce/brno/hamlet', hidden); await page('en/akce/brno/elisabeth');
    await page('destinace/londyn/henry-v', hidden); await page('en/destinace/londyn/henry-v');
    await writeFile(path.join(dist, '_redirects'), '/a /b 301\n/akce/brno/*   /akce-neni-v-nabidce/ 404\n/en/akce/brno/* /en/akce-neni-v-nabidce/ 404\n');
    assert.deepEqual(await packVisitorPages(dist), { packed: 2, indexed: 3 });
    assert.match(await readFile(path.join(dist, 'page-files/en/akce/brno/hamlet.txt'), 'utf8'), /noindex/);
    await assert.rejects(access(path.join(dist, 'en/akce/brno/hamlet')));
    for (const kept of ['akce/brno/hamlet', 'en/akce/brno/elisabeth', 'en/akce/brno', 'en/destinace/londyn/henry-v']) await access(path.join(dist, kept, 'index.html'));
    const rules = (await readFile(path.join(dist, '_redirects'), 'utf8')).split('\n');
    assert.deepEqual(rules.slice(1, 4), ['/destinace/londyn/:title /page-files/cs/destinace/londyn/:title.txt 200', '/en/akce/brno/:title /page-files/en/akce/brno/:title.txt 200', '/akce/brno/*   /akce-neni-v-nabidce/ 404']);
  } finally { await rm(dist, { recursive: true }); }
});

test('packed pages are sent to visitors as HTML', async () => {
  const toml = await readFile(new URL('../netlify.toml', import.meta.url), 'utf8');
  for (const route of ['/page-files', '/destinace/londyn', ...['en', 'de', 'sk', 'pl', 'hu'].flatMap(lang => [`/${lang}/akce`, `/${lang}/destinace`])]) {
    assert.ok(toml.includes(`for = "${route}/*"\n  [headers.values]\n    Content-Type = "text/html; charset=utf-8"`), route);
  }
});
