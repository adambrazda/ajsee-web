import { readdir, readFile, writeFile } from 'node:fs/promises';

// Vite combines HTML module scripts into one entry. Insert the separately
// compiled async module only after bundling, before language cloning.
const assets = await readdir('dist/assets');
const early = assets.filter(name => /^cookie-early-[\w-]+\.js$/.test(name));
if (early.length !== 1) throw new Error('Expected exactly one early consent entry: ' + early.join(', '));
const file = 'dist/events.html';
const html = await readFile(file, 'utf8');
const main = /<script\b(?=[^>]*\btype=["']module["'])(?=[^>]*\bsrc=["']\/assets\/events-[\w-]+\.js["'])[^>]*><\/script>/gi;
if ([...html.matchAll(main)].length !== 1) throw new Error('Expected one compiled events entry');
const tag = '<script type="module" async crossorigin src="/assets/' + early[0] + '" data-ajsee-early-consent></script>';
await writeFile(file, html.replace(main, match => tag + '\n  ' + match));
