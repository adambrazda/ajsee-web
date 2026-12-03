import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { HISTORY_MANIFEST } from '../shared/sitemap-history.js';
import { historyFingerprint } from '../scripts/build-sitemap-history.mjs';

test('private history candidate covers final sitemap with unchanged public dates and matching content', () => {
  assert.ok(!HISTORY_MANIFEST.startsWith('dist/'));
  assert.ok(!fs.existsSync('dist/'+HISTORY_MANIFEST));
  assert.ok(fs.readFileSync('netlify.toml','utf8').includes('included_files = ["'+HISTORY_MANIFEST+'"]'));
  const manifest=JSON.parse(fs.readFileSync(HISTORY_MANIFEST,'utf8'));
  assert.equal(manifest.version,2);
  assert.equal(manifest.deployId,process.env.DEPLOY_ID||null);
  assert.ok(Number.isFinite(Date.parse(manifest.observedAt)));
  assert.deepEqual(Object.keys(manifest.proposed).sort(),Object.keys(manifest.pages).sort());
  const dom=new JSDOM(fs.readFileSync('dist/sitemap.xml','utf8'),{contentType:'application/xml'});
  try {
    const nodes=[...dom.window.document.querySelectorAll('url')];
    assert.equal(nodes.length,Object.keys(manifest.pages).length);
    for(const node of nodes){
      const url=node.querySelector('loc').textContent.trim(), p=new URL(url).pathname;
      const html=fs.readFileSync('dist'+(p.endsWith('/')?p+'index.html':p+'.html'),'utf8');
      assert.deepEqual(manifest.pages[url],{hash:historyFingerprint(html,url),date:node.querySelector('lastmod')?.textContent.trim()||null},url);
    }
  } finally {dom.window.close();}
});
