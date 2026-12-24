// Language versions that search engines must not index are read by visitors
// only. Netlify parses every .html file after upload (form detection), which
// for thousands of pages exceeds its time limit. These pages are therefore
// stored as .txt and served at their usual address by rules in _redirects,
// with the HTML type set in netlify.toml.
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const PACKED = 'page-files';
const LANGS = ['cs', 'en', 'de', 'sk', 'pl', 'hu'], SECTIONS = ['akce', 'destinace'];
const folders = async directory => (await readdir(directory, { withFileTypes: true }).catch(() => [])).filter(entry => entry.isDirectory()).map(entry => entry.name);

// Real files win over these rules, so indexed pages are served as before. An
// ended title has no file and continues to its city's own 404 rule.
export function withPackedRules(redirects, groups) {
  const at = redirects.search(/^\S+ +\S*\/akce-neni-v-nabidce\/ 404$/m);
  if (at < 0) throw Error('Missing 404 rules');
  const rules = groups.map(([lang, section, city]) => `${lang === 'cs' ? '' : '/' + lang}/${section}/${city}/:title /${PACKED}/${lang}/${section}/${city}/:title.txt 200\n`);
  return redirects.slice(0, at) + rules.join('') + redirects.slice(at);
}

export async function packVisitorPages(dist = 'dist') {
  const count = { packed: 0, indexed: 0 }, groups = new Map();
  for (const lang of LANGS) for (const section of SECTIONS) {
    const root = path.join(dist, lang === 'cs' ? '' : lang, section);
    for (const city of await folders(root)) for (const slug of await folders(path.join(root, city))) {
      const page = path.join(root, city, slug), files = await readdir(page);
      const html = files.length === 1 && files[0] === 'index.html' ? await readFile(path.join(page, 'index.html'), 'utf8') : '';
      if (!html.includes('<meta name="robots" content="noindex, follow">') || html.includes('data-netlify')) { count.indexed++; continue; }
      const target = path.join(dist, PACKED, lang, section, city);
      await mkdir(target, { recursive: true });
      await rename(path.join(page, 'index.html'), path.join(target, slug + '.txt'));
      await rm(page, { recursive: true });
      groups.set([lang, section, city].join(), [lang, section, city]);
      count.packed++;
    }
  }
  if (groups.size) {
    const file = path.join(dist, '_redirects');
    await writeFile(file, withPackedRules(await readFile(file, 'utf8'), [...groups.values()]));
  }
  return count;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) console.log('[visitor pages]', JSON.stringify(await packVisitorPages()));
