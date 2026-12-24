import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { KEY, MANIFEST, validatePages } from '../shared/indexnow.js';
import { fingerprint } from '../scripts/build-indexnow.mjs';

test('IndexNow manifest exactly covers final sitemap, key is public and hashes match final HTML',async()=>{
  assert.ok(!MANIFEST.startsWith('dist/'),'manifest must be outside publish directory');
  assert.ok(!fs.existsSync('dist/indexnow-assets/manifest.json'),'legacy public manifest must be absent');
  assert.ok(fs.readFileSync('netlify.toml','utf8').includes('included_files = ["'+MANIFEST+'"]'),'private manifest must be bundled');
  const manifest=JSON.parse(fs.readFileSync(MANIFEST,'utf8'));
  assert.equal(manifest.version,1);validatePages(manifest.pages);
  assert.equal(fs.readFileSync('dist/'+KEY+'.txt','utf8'),KEY);
  const dom=new JSDOM(fs.readFileSync('dist/sitemap.xml','utf8'),{contentType:'application/xml'});
  try {
    const urls=[...dom.window.document.querySelectorAll('loc')].map(n=>n.textContent.trim()).sort();
    assert.deepEqual(Object.keys(manifest.pages).sort(),urls);
    for(const [i,url] of urls.entries()){
      // Closed documents are released only between event loop turns.
      if(i%25===0)await new Promise(setImmediate);
      const p=new URL(url).pathname;
      const file='dist'+(p.endsWith('/')?p+'index.html':p+'.html');
      assert.equal(manifest.pages[url],fingerprint(fs.readFileSync(file,'utf8'),url),url);
    }
  }finally{dom.window.close();}
});
