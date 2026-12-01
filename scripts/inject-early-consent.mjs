import { readdir, readFile, writeFile } from 'node:fs/promises';

// Vite combines HTML module scripts into one entry. Insert the separately
// compiled async module only after bundling, before language cloning.
const assets = await readdir('dist/assets');
const early = assets.filter(name => /^cookie-early-[\w-]+\.js$/.test(name));
if (early.length !== 1) throw new Error('Expected exactly one early consent entry: ' + early.join(', '));
const tag = '<script type="module" async crossorigin src="/assets/' + early[0] + '" data-ajsee-early-consent></script>';
const entries = [
  ['dist/index.html', /<script\b(?=[^>]*\btype=["']module["'])(?=[^>]*\bsrc=["']\/assets\/(?:main|index)-[\w-]+\.js["'])[^>]*><\/script>/gi],
  ['dist/events.html', /<script\b(?=[^>]*\btype=["']module["'])(?=[^>]*\bsrc=["']\/assets\/events-[\w-]+\.js["'])[^>]*><\/script>/gi]
];
for (const [file, main] of entries) {
  const html = await readFile(file, 'utf8');
  if ([...html.matchAll(main)].length !== 1) throw new Error(file + ': expected one compiled main entry');
  if (html.includes('data-ajsee-early-consent')) throw new Error(file + ': duplicate early consent entry');
  await writeFile(file, html.replace(main, match => tag + '\n  ' + match));
}
