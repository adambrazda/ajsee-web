const fs = require('node:fs');
const path = require('node:path');

const ROOT = process.cwd();
const DIST = path.join(ROOT, 'dist');
const DIST_SITEMAP = path.join(DIST, 'sitemap.xml');

const ORIGIN = 'https://ajsee.cz';
const LANG_PREFIX_RE = /^\/(en|de|sk|pl|hu)(?=\/|$)/i;


function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;

  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);

    if (item.isDirectory()) {
      walk(full, out);
      continue;
    }

    if (item.isFile() && item.name.toLowerCase().endsWith('.html')) {
      out.push(full);
    }
  }

  return out;
}

function read(file) {
  return fs.readFileSync(file, 'utf8');
}

function writeIfChanged(file, content) {
  const prev = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (prev === content) return false;

  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
  return true;
}

function getAttr(tag, name) {
  const re = new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i');
  return tag.match(re)?.[1] || '';
}

function robotsContent(html) {
  const tag = html.match(/<meta\b(?=[^>]*\bname=["']robots["'])[^>]*>/i)?.[0] || '';
  return getAttr(tag, 'content').toLowerCase();
}

function isNoindex(html) {
  return /\bnoindex\b/i.test(robotsContent(html));
}

function canonicalHref(html) {
  const tag = html.match(/<link\b(?=[^>]*\brel=["']canonical["'])[^>]*>/i)?.[0] || '';
  return getAttr(tag, 'href').trim();
}

function normalizeCanonical(raw) {
  if (!raw) return '';

  try {
    const url = new URL(raw, ORIGIN);
    if (url.origin !== ORIGIN) return '';

    url.hash = '';
    url.search = '';

    let pathname = url.pathname || '/';
    pathname = pathname.replace(/\/index\.html$/i, '/');

    if (pathname !== '/' && pathname.endsWith('/')) {
      // Czech canonical routes in project intentionally use no trailing slash for main pages,
      // while localized routes and generated content often keep slash. Preserve what canonical says.
    }

    return url.origin + pathname;
  } catch {
    return '';
  }
}

function canonicalPath(url) {
  try {
    return new URL(url).pathname || '/';
  } catch {
    return '';
  }
}

function isLocalizedBlogArticle(pathname) {
  return /^\/(en|de|sk|pl|hu)\/blog\/[^/]+\/?$/i.test(pathname);
}

function shouldInclude(url) {
  const pathname = canonicalPath(url);

  if (!pathname) return false;

  // Technical / fallback / non-search pages.
  if (/\/admin(\/|$)/i.test(pathname)) return false;
  if (/\/blog-detail\/?$/i.test(pathname)) return false;
  if (/\/coming-soon(\/|$)/i.test(pathname)) return false;
  if (/\/soutez-instagram\/?$/i.test(pathname)) return false;
  if (/\/thank-you\/?$/i.test(pathname)) return false;

  // Important: localized blog article clones currently reuse Czech article content.
  // Keep only Czech blog article URLs in sitemap until real translated article content exists.
  if (isLocalizedBlogArticle(pathname)) return false;

  return true;
}

function validLastmod(value, today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Prague', dateStyle: 'short' }).format(new Date())) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(value)) return undefined;
  const date = value.slice(0, 10);
  const parsed = new Date(date + 'T00:00:00Z');
  if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== date || date > today) return undefined;
  if (value.length > 10 && !Number.isFinite(Date.parse(value))) return undefined;
  return date;
}

// The editorial registry is explicit, not feed data: malformed values are
// configuration errors. Only localized overrides may explicitly omit a date.
function validateRegistryDates(updates, today) {
  for (const section of ['pages', 'templates', 'localizedPages']) {
    const entries = updates[section];
    if (section === 'localizedPages' && entries === undefined) continue;
    if (!entries || typeof entries !== 'object' || Array.isArray(entries)) throw Error('Invalid lastmod registry section: ' + section);
    for (const [key, value] of Object.entries(entries)) {
      if (section === 'localizedPages' && value === null) continue;
      if (typeof value !== 'string' || validLastmod(value, today) !== value) {
        throw Error('Invalid lastmod registry date: ' + section + '.' + key);
      }
    }
  }
}

// Exact canonical paths allow an individual translation to be updated without
// touching other languages. Legacy shared dates remain a migration baseline.
function readMeaningfulLastmods() {
  const updates = JSON.parse(read(path.join(ROOT, 'content/seo-updates.json')));
  validateRegistryDates(updates);
  const dates = new Map();
  const set = (route, values) => {
    const date = values.map(value => validLastmod(value)).filter(Boolean).sort().at(-1);
    if (date) dates.set(route, date);
  };
  for (const [route, date] of Object.entries(updates.pages || {})) set(route, [date]);
  const guides = JSON.parse(read(path.join(ROOT,'content/microguides/index.json')));
  for (const item of guides.items || guides) {
    if(item.status === 'published') set('/microguides/' + item.slug, [item.updatedAt,item.publishedAt,updates.templates.microguides,updates.templates.microguideDetails]);
  }
  set('/microguides',[updates.templates.microguides]);
  const reviewDirectory = path.join(ROOT,'content/reviews/items');
  for(const file of fs.readdirSync(reviewDirectory).filter(name=>name.endsWith('.json'))) {
    const item=JSON.parse(read(path.join(reviewDirectory,file)));
    if(item.status==='published' && item.published === true) set('/reviews/' + item.slug,[item.updatedAt,item.publishedAt,item.reviewDate,updates.templates.reviews]);
  }
  const details = JSON.parse(read(path.join(ROOT,'content/event-detail-pilot.json')));
  for (const item of details.events) set('/udalosti/' + item.slug, [details.publishedAt, item.updatedAt, updates.templates.eventDetails]);
  const overrides = new Map();
  for (const [route, value] of Object.entries(updates.localizedPages || {})) {
    if (!route.startsWith('/') || route.startsWith('//') || /[?#]/.test(route)) throw Error('Invalid localized lastmod path: ' + route);
    const date = validLastmod(value);
    if (value !== null && !date) throw Error('Invalid localized lastmod date: ' + route);
    overrides.set(route, date);
  }
  return { dates, overrides };
}

function meaningfulDate(url, { dates, overrides }) {
  const pathname = canonicalPath(url);
  if (overrides.has(pathname)) return overrides.get(pathname);
  let route = pathname.replace(LANG_PREFIX_RE,'').replace(/\/+$/,'') || '/';
  if(['/london-musicals','/londynskie-musicale','/londoni-musicalek'].includes(route)) route='/londynske-muzikaly';
  return dates.get(route);
}

function priorityFor(pathname) {
  const clean = pathname.replace(/\/+$/g, '') || '/';
  const withoutLang = clean.replace(LANG_PREFIX_RE, '') || '/';

  if (clean === '/') return '1.0';
  if (/^\/(en|de|sk|pl|hu)$/i.test(clean)) return '0.8';

  if (withoutLang === '/events') return '0.9';
  if (withoutLang === '/accommodation') return '0.8';
  if (withoutLang === '/partners') return '0.8';
  if (withoutLang === '/about') return '0.7';
  if (withoutLang === '/blog') return '0.7';
  if (/^\/blog\/[^/]+$/i.test(withoutLang)) return '0.6';
  if (withoutLang === '/faq') return '0.6';
  if (withoutLang === '/microguides') return '0.6';
  if (/^\/microguides\/[^/]+$/i.test(withoutLang)) return '0.5';
  if (withoutLang === '/privacy-policy' || withoutLang === '/cookies-policy') return '0.3';

  return '0.5';
}

function changefreqFor(pathname) {
  const clean = pathname.replace(/\/+$/g, '') || '/';
  const withoutLang = clean.replace(LANG_PREFIX_RE, '') || '/';

  if (withoutLang === '/') return 'weekly';
  if (withoutLang === '/events') return 'daily';
  if (withoutLang === '/blog') return 'weekly';
  if (withoutLang === '/microguides') return 'weekly';
  if (withoutLang === '/privacy-policy' || withoutLang === '/cookies-policy') return 'yearly';

  return 'monthly';
}

function sortRank(url) {
  const pathname = canonicalPath(url);
  const clean = pathname.replace(/\/+$/g, '') || '/';
  const withoutLang = clean.replace(LANG_PREFIX_RE, '') || '/';
  const langWeight = LANG_PREFIX_RE.test(clean) ? 1 : 0;

  let section = 90;

  if (withoutLang === '/') section = 0;
  else if (withoutLang === '/events') section = 10;
  else if (withoutLang === '/accommodation') section = 20;
  else if (withoutLang === '/partners') section = 30;
  else if (withoutLang === '/about') section = 40;
  else if (withoutLang === '/blog') section = 50;
  else if (/^\/blog\/[^/]+$/i.test(withoutLang)) section = 55;
  else if (withoutLang === '/faq') section = 60;
  else if (withoutLang === '/microguides') section = 70;
  else if (/^\/microguides\/[^/]+$/i.test(withoutLang)) section = 75;
  else if (withoutLang === '/privacy-policy' || withoutLang === '/cookies-policy') section = 95;

  return `${String(section).padStart(3, '0')}-${langWeight}-${url}`;
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildSitemap(urls, lastmods) {
  const body = urls.map((url) => {
    const pathname = canonicalPath(url);
    const lastmod = meaningfulDate(url, lastmods);

    return [
      '  <url>',
      `    <loc>${escapeXml(url)}</loc>`,
      ...(lastmod ? [`    <lastmod>${escapeXml(lastmod)}</lastmod>`] : []),
      `    <changefreq>${changefreqFor(pathname)}</changefreq>`,
      `    <priority>${priorityFor(pathname)}</priority>`,
      '  </url>'
    ].join('\n');
  }).join('\n\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    body,
    '</urlset>',
    ''
  ].join('\n');
}

function main() {
  if (!fs.existsSync(DIST)) {
    throw new Error('dist neexistuje. Nejdřív spusť npm run build.');
  }

  const lastmods = readMeaningfulLastmods();
  const urls = new Map();

  for (const file of walk(DIST)) {
    const html = read(file);

    if (isNoindex(html)) continue;

    const canonical = normalizeCanonical(canonicalHref(html));
    if (!canonical) continue;
    if (!shouldInclude(canonical)) continue;

    if (!urls.has(canonical)) {
      urls.set(canonical, path.relative(DIST, file));
    }
  }

  const sortedUrls = [...urls.keys()].sort((a, b) => sortRank(a).localeCompare(sortRank(b)));
  const xml = buildSitemap(sortedUrls, lastmods);

  const output = process.argv[2] === '--output' && process.argv[3] ? path.resolve(process.argv[3]) : DIST_SITEMAP;
  const wroteDist = writeIfChanged(output, xml);

  console.log('AJSEE sitemap generated');
  console.log('============================================================');
  console.log(`URLs: ${sortedUrls.length}`);
  console.log(`dist/sitemap.xml: ${wroteDist ? 'updated' : 'unchanged'}`);
}

module.exports = { validLastmod, validateRegistryDates, readMeaningfulLastmods, meaningfulDate };
if (require.main === module) main();
