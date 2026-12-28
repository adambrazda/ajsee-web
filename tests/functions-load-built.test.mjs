// AWS Lambda starts Node without require(esm). A dependency that needs it only
// fails on the live site, as /udalosti/ did on 26 December 2026. Every function
// is therefore bundled the way Netlify does it and started under that rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { build } from 'esbuild';
import { securityTxt } from '../scripts/build-security-txt.mjs';

const run = promisify(execFile), DIRECTORY = 'netlify/functions';
const BANNER = "import{createRequire as __r}from'node:module';import{fileURLToPath as __f}from'node:url';import{dirname as __d}from'node:path';const require=__r(import.meta.url),__filename=__f(import.meta.url),__dirname=__d(__filename);";

test('every Netlify function starts without require(esm)', async () => {
  // Inside the project, so that packages left outside the bundle are found.
  const out = await mkdtemp(path.resolve('node_modules', '.functions-load-'));
  try {
    const entries = (await readdir(DIRECTORY)).filter(file => /\.m?js$/.test(file));
    assert.ok(entries.length > 30);
    await build({ entryPoints: entries.map(file => path.join(DIRECTORY, file)), outdir: out, outExtension: { '.js': '.mjs' }, bundle: true, platform: 'node', format: 'esm', target: 'node22', external: ['jsdom', '@netlify/*'], banner: { js: BANNER }, logLevel: 'error' });
    const failed = [];
    for (const file of (await readdir(out)).filter(name => name.endsWith('.mjs'))) {
      const code = `import(${JSON.stringify(pathToFileURL(path.join(out, file)).href)}).then(()=>process.exit(0)).catch(e=>{console.error(e.code||'',e.message);process.exit(1)})`;
      await run(process.execPath, ['--no-experimental-require-module', '--input-type=module', '-e', code], { timeout: 20000 }).catch(error => failed.push(file + ': ' + String(error.stderr || error.message).trim().slice(0, 300)));
    }
    assert.deepEqual(failed, []);
  } finally { await rm(out, { recursive: true, force: true }); }
});

test('the security contact is published with a valid expiry', () => {
  const now = new Date('2026-12-28T03:40:00Z'), text = securityTxt(now), expires = new Date(text.match(/^Expires: (.+)$/m)[1]);
  assert.match(text, /^Contact: mailto:info@ajsee\.cz$/m);
  assert.ok(expires > now && expires - now < 366 * 86400000);
});
