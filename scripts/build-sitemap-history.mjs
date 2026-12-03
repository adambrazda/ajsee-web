import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { fingerprint } from './build-indexnow.mjs';
import { MANIFEST, validatePages } from '../shared/indexnow.js';
import { HISTORY_MANIFEST } from '../shared/sitemap-history.js';

// Keep the IndexNow fingerprint unchanged. Ignore only the generated event
// price-verification note, not the actual amount, offer or event status.
export function historyFingerprint(html, url) {
  if (!/\/(?:udalosti)\//.test(new URL(url).pathname)) return fingerprint(html, url);
  const dom = new JSDOM(html, { url });
  try {
    dom.window.document.querySelectorAll('main .detail-price-note').forEach(node => node.remove());
    return fingerprint(dom.serialize(), url);
  } finally { dom.window.close(); }
}

export async function buildSitemapHistory() {
  const index = JSON.parse(await fs.readFile(MANIFEST, 'utf8'));
  if (index.version !== 1) throw Error('Unexpected IndexNow version');
  validatePages(index.pages);
  const dom = new JSDOM(await fs.readFile('dist/sitemap.xml', 'utf8'), { contentType: 'application/xml' });
  const pages = {};
  try {
    for (const node of dom.window.document.querySelectorAll('url')) {
      const url = node.querySelector('loc').textContent.trim();
      if (Object.hasOwn(pages, url) || !Object.hasOwn(index.pages, url)) throw Error('Unexpected sitemap URL: ' + url);
      const route = new URL(url).pathname;
      const hash = /\/udalosti\//.test(route)
        ? historyFingerprint(await fs.readFile(path.join('dist', route + 'index.html'), 'utf8'), url)
        : index.pages[url];
      pages[url] = { hash, date: node.querySelector('lastmod')?.textContent.trim() || null };
    }
  } finally { dom.window.close(); }
  if (Object.keys(pages).length !== Object.keys(index.pages).length) throw Error('History coverage mismatch');
  await fs.mkdir(path.dirname(HISTORY_MANIFEST), { recursive: true });
  await fs.writeFile(HISTORY_MANIFEST, JSON.stringify({ version: 1, pages }));
  console.log('[sitemap-history] private candidate:', Object.keys(pages).length, 'URLs; no production writes during build');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await buildSitemapHistory();
