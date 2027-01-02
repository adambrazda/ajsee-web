import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { ORIGIN, KEY, MANIFEST, validatePages } from '../shared/indexnow.js';

const clean = text => String(text || '').replace(/\s+/g,' ').trim();
const sortJson = value => Array.isArray(value) ? value.map(sortJson) :
  value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sortJson(value[key])])) : value;

// The build reads every public page several times: for the manifest, for the
// history and in the final checks. A fingerprint depends only on the address and
// the exact HTML, so unchanged bytes need no second parsing. buildIndexNow()
// starts the file anew in every build; changed bytes never match an old key.
export const FINGERPRINTS = 'generated/indexnow/fingerprints.json';
let known = null;
const fingerprintKey = (html, url) => createHash('sha256').update(url + '\0' + html).digest('hex');
export function fingerprint(html, url) {
  if (known === null) {
    try { known = new Map(Object.entries(JSON.parse(readFileSync(FINGERPRINTS, 'utf8')))); } catch { known = new Map(); }
  }
  const key = fingerprintKey(html, url);
  if (!known.has(key)) known.set(key, readFingerprint(html, url));
  return known.get(key);
}

export function readFingerprint(html, url) {
  const dom = new JSDOM(html, { url });
  try {
    const doc = dom.window.document;
    if (doc.querySelector('link[rel="canonical"]')?.href !== url ||
      /\bnoindex\b/i.test(doc.querySelector('meta[name="robots"]')?.content || '')) throw Error('Non-canonical or noindex: ' + url);
    const main = doc.querySelector('main');
    if (!main) throw Error('Missing main: ' + url);
    const schema = [...doc.querySelectorAll('script[type="application/ld+json"]')].map(node => sortJson(JSON.parse(node.textContent)));
    // Ignore bundles, styles, runtime state, whitespace, and build IDs.
    // Keep headings, visible copy, destinations, images and structured data.
    const copy = main.cloneNode(true);
    // Free seats change every night and are no new content either.
    copy.querySelectorAll('script,style,template,noscript,[hidden],[data-stock-note]').forEach(node => node.remove());
    const links = [...copy.querySelectorAll('a[href]')].map(a => [a.getAttribute('href'), clean(a.textContent)]);
    const images = [...copy.querySelectorAll('img')].map(img => [img.getAttribute('src'), img.getAttribute('alt')]);
    const headings = [...copy.querySelectorAll('h1,h2,h3,h4,h5,h6')].map(node => [node.tagName,clean(node.textContent)]);
    return createHash('sha256').update(JSON.stringify({
      title: clean(doc.title), description: clean(doc.querySelector('meta[name="description"]')?.content),
      text: clean(copy.textContent), links, images, headings, schema,
      alternates: [...doc.querySelectorAll('link[hreflang]')].map(node => [node.hreflang,node.href]).sort()
    })).digest('hex');
  } finally { dom.window.close(); }
}

export async function buildIndexNow() {
  const xml = new JSDOM(await fs.readFile('dist/sitemap.xml','utf8'), { contentType: 'application/xml' });
  let urls;
  try { urls = [...xml.window.document.querySelectorAll('loc')].map(node => node.textContent.trim()).sort(); }
  finally { xml.window.close(); }
  if (new Set(urls).size !== urls.length) throw Error('Duplicate sitemap URL');
  const pages = {}, fingerprints = {};
  await fs.rm(FINGERPRINTS, { force: true });
  for (const url of urls) {
    const u = new URL(url);
    if (u.origin !== ORIGIN) throw Error('Unexpected sitemap origin');
    const route = u.pathname;
    const filename = path.join('dist', route.endsWith('/') ? route + 'index.html' : route + '.html');
    const html = await fs.readFile(filename,'utf8');
    pages[url] = fingerprints[fingerprintKey(html,url)] = readFingerprint(html,url);
  }
  validatePages(pages);
  // Remove a stale artifact even when the build directory was reused.
  await fs.rm('dist/indexnow-assets/manifest.json',{force:true});
  await fs.mkdir(path.dirname(MANIFEST),{recursive:true});
  await fs.writeFile(MANIFEST, JSON.stringify({ version: 1, pages }));
  await fs.writeFile(FINGERPRINTS, JSON.stringify(fingerprints));
  await fs.writeFile('dist/' + KEY + '.txt',KEY);
  console.log('[indexnow] manifest: ' + urls.length + ' canonical URLs; no network submission during build');
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await buildIndexNow();
