import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { ORIGIN, KEY, MANIFEST, validatePages } from '../shared/indexnow.js';

const clean = text => String(text || '').replace(/\s+/g,' ').trim();
const sortJson = value => Array.isArray(value) ? value.map(sortJson) :
  value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sortJson(value[key])])) : value;

// Shared document-level algorithm. Caller owns the parsed document lifetime.
export function fingerprintDocument(doc, url) {
    if (doc.querySelector('link[rel="canonical"]')?.href !== url ||
      /\bnoindex\b/i.test(doc.querySelector('meta[name="robots"]')?.content || '')) throw Error('Non-canonical or noindex: ' + url);
    const main = doc.querySelector('main');
    if (!main) throw Error('Missing main: ' + url);
    const schema = [...doc.querySelectorAll('script[type="application/ld+json"]')].map(node => sortJson(JSON.parse(node.textContent)));
    // Ignore bundles, styles, runtime state, whitespace, and build IDs.
    // Keep headings, visible copy, destinations, images and structured data.
    const ignored = 'script,style,template,noscript,[hidden]';
    // Avoid a deep clone when the original static document already contains
    // only visible content. The fallback retains the original removal semantics.
    const copy = main.querySelector(ignored) ? main.cloneNode(true) : main;
    if (copy !== main) copy.querySelectorAll(ignored).forEach(node => node.remove());
    const links = [...copy.querySelectorAll('a[href]')].map(a => [a.getAttribute('href'), clean(a.textContent)]);
    const images = [...copy.querySelectorAll('img')].map(img => [img.getAttribute('src'), img.getAttribute('alt')]);
    const headings = [...copy.querySelectorAll('h1,h2,h3,h4,h5,h6')].map(node => [node.tagName,clean(node.textContent)]);
    return createHash('sha256').update(JSON.stringify({
      title: clean(doc.title), description: clean(doc.querySelector('meta[name="description"]')?.content),
      text: clean(copy.textContent), links, images, headings, schema,
      alternates: [...doc.querySelectorAll('link[hreflang]')].map(node => [node.hreflang,node.href]).sort()
    })).digest('hex');
}
export function fingerprint(html, url) {
  const dom = new JSDOM(html, { url });
  try { return fingerprintDocument(dom.window.document, url); }
  finally { dom.window.close(); }
}

export async function buildIndexNow() {
  const xml = new JSDOM(await fs.readFile('dist/sitemap.xml','utf8'), { contentType: 'application/xml' });
  let urls;
  try { urls = [...xml.window.document.querySelectorAll('loc')].map(node => node.textContent.trim()).sort(); }
  finally { xml.window.close(); }
  if (new Set(urls).size !== urls.length) throw Error('Duplicate sitemap URL');
  const pages = {};
  for (const url of urls) {
    const u = new URL(url);
    if (u.origin !== ORIGIN) throw Error('Unexpected sitemap origin');
    const route = u.pathname;
    const filename = path.join('dist', route.endsWith('/') ? route + 'index.html' : route + '.html');
    pages[url] = fingerprint(await fs.readFile(filename,'utf8'),url);
  }
  validatePages(pages);
  // Remove a stale artifact even when the build directory was reused.
  await fs.rm('dist/indexnow-assets/manifest.json',{force:true});
  await fs.mkdir(path.dirname(MANIFEST),{recursive:true});
  await fs.writeFile(MANIFEST, JSON.stringify({ version: 1, pages }));
  await fs.writeFile('dist/' + KEY + '.txt',KEY);
  console.log('[indexnow] manifest: ' + urls.length + ' canonical URLs; no network submission during build');
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await buildIndexNow();
