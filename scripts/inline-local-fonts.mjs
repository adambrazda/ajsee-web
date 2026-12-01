// Remove font stylesheet round trips from the critical rendering path.
// Run on the Vite templates and again after the static page generators.
import { readFile, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';

const dist = path.resolve('dist');
const slugs = ['inter', 'plus-jakarta-sans', 'playfair-display', 'poppins'];
const css = new Map(await Promise.all(slugs.map(async slug => {
  const source = await readFile(path.join(dist, 'fonts', slug + '.css'), 'utf8');
  return [slug, source.replace(/url\(\.\//g, 'url(/fonts/')];
})));

const fontLinks = /<link\b(?=[^>]*\bhref=["']\/fonts\/(inter|plus-jakarta-sans|playfair-display|poppins)\.css["'])[^>]*>/gi;
const fontStyles = /<style\b[^>]*\bdata-ajsee-local-fonts=["'](inter|plus-jakarta-sans|playfair-display|poppins)["'][^>]*>[\s\S]*?<\/style>/gi;
const fontPreloads = /<link\b[^>]*\bdata-ajsee-font-preload(?:=["'][^"']*["'])?[^>]*>/gi;

function inlineFonts(html) {
  const lang = (html.match(/<html\b[^>]*\blang=["']([^"']+)["']/i)?.[1] || 'cs').slice(0, 2).toLowerCase();
  return html.replace(/(<head\b[^>]*>)([\s\S]*?)(<\/head>)/i, (whole, open, head, close) => {
    const families = new Set([
      ...[...head.matchAll(fontLinks)].map(match => match[1]),
      ...[...head.matchAll(fontStyles)].map(match => match[1])
    ]);
    if (!families.size) return whole;
    // Latin is common to all supported languages. Czech, Slovak, Polish and
    // Hungarian need Latin Extended for their primary UI copy.
    const subsets = ['latin', ...(['cs', 'sk', 'pl', 'hu'].includes(lang) ? ['latin-ext'] : [])];
    const preload = [...families].flatMap(slug =>
      subsets.map(subset => slug === 'poppins'
        ? slug + '-' + subset + '-400-normal.woff2'
        : slug + '-' + subset + '-wght-normal.woff2')
    ).map(file =>
      '<link rel="preload" as="font" type="font/woff2" crossorigin="anonymous" data-ajsee-font-preload="" href="/fonts/' + file + '">'
    ).join('\n');
    const declarations = [...families].map(slug =>
      '<style data-ajsee-local-fonts="' + slug + '">\n' + css.get(slug) + '\n</style>'
    ).join('\n');
    const clean = head.replace(fontLinks, '').replace(fontStyles, '').replace(fontPreloads, '');
    const block = '\n' + preload + '\n' + declarations + '\n';
    // Keep charset first (within the first 1024 bytes).
    const charset = /<meta\b[^>]*\bcharset\s*=[^>]*>/i;
    const updated = charset.test(clean)
      ? clean.replace(charset, tag => tag + block)
      : block + clean;
    return open + updated + close;
  });
}

let changed = 0;
async function walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(file);
    else if (entry.isFile() && (/\.html$/i.test(file) ||
      (path.dirname(file) === path.join(dist, 'event-detail-assets') && /^[a-z]{2}\.txt$/i.test(entry.name)))) {
      const current = await readFile(file, 'utf8');
      const next = inlineFonts(current);
      if (next !== current) {
        await writeFile(file, next);
        changed++;
      }
    }
  }
}
await walk(dist);
console.log('[local fonts] optimized ' + changed + ' HTML pages or server shells');
