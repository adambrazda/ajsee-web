// Remove font stylesheet round trips from the critical rendering path.
// Run on the Vite templates and again after the static page generators.
import { readFile, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const dist = path.resolve('dist');
const slugs = ['inter', 'plus-jakarta-sans', 'playfair-display', 'poppins'];
const fontDir = path.join(dist, 'fonts');
const subset = JSON.parse(await readFile(path.join(fontDir, 'ajsee-central-europe.json'), 'utf8'));
const assets = new Map();
async function fingerprint(file) {
  if (assets.has(file)) return assets.get(file);
  const bytes = await readFile(path.join(fontDir, file));
  const digest = createHash('sha256').update(bytes).digest('hex').slice(0, 20);
  const name = 'font-' + file.replace(/\.woff2$/, '') + '-' + digest + '.woff2';
  await writeFile(path.join(dist, 'assets', name), bytes);
  const url = '/assets/' + name;
  assets.set(file, url);
  return url;
}

function sourceList(file, fallback = file) {
  return "url(" + assets.get(file) + ") format('woff2'), url(/fonts/" + fallback + ") format('woff2')";
}
const css = new Map();
for (const slug of slugs) {
  let source = await readFile(path.join(fontDir, slug + '.css'), 'utf8');
  const references = [...source.matchAll(/url\(\.\/([^)]*\.woff2)\)/g)].map(m => m[1]);
  for (const file of references) await fingerprint(file);
  if (slug === 'inter') await fingerprint(subset.subset);
  source = source.replace(/@font-face\s*\{[^}]*\}/g, face => {
    const file = face.match(/url\(\.\/([^)]*\.woff2)\)/)?.[1];
    if (!file) throw Error('Missing local WOFF2 source');
    const original = face.replace(/url\(\.\/[^)]*\.woff2\)\s*format\(['"]woff2['"]\)/, sourceList(file));
    if (slug !== 'inter' || file !== subset.original) return original;
    // The full face stays earlier in CSS and is available for all other glyphs.
    // The later, narrower face wins only on its actual supported characters.
    const ranges = subset.codepoints.map(cp => 'U+' + cp.toString(16).toUpperCase()).join(',');
    const narrow = face.replace(/url\(\.\/[^)]*\.woff2\)\s*format\(['"]woff2['"]\)/, sourceList(subset.subset, file))
      .replace(/unicode-range:[^;]+;/, 'unicode-range: ' + ranges + ';');
    return original + '\n' + narrow;
  });
  css.set(slug, source);
}
console.log('[local fonts] fingerprinted ' + assets.size + ' WOFF2 assets; original URLs retained as fallback');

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
      subsets.map(region => slug === 'inter' && region === 'latin-ext'
        ? subset.subset
        : slug === 'poppins'
          ? slug + '-' + region + '-400-normal.woff2'
          : slug + '-' + region + '-wght-normal.woff2')
    ).map(file =>
      '<link rel="preload" as="font" type="font/woff2" crossorigin="anonymous" data-ajsee-font-preload="" href="' + assets.get(file) + '">'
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
