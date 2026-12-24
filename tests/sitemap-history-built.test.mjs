import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { HISTORY_MANIFEST } from '../shared/sitemap-history.js';
import { historyFingerprint } from '../scripts/build-sitemap-history.mjs';
import { REGISTRY_XML } from '../scripts/sitemap-publication.mjs';

test('private history candidate covers final sitemap with unchanged public dates and matching content', async () => {
  assert.ok(!HISTORY_MANIFEST.startsWith('dist/'));
  assert.ok(!fs.existsSync('dist/'+HISTORY_MANIFEST));
  assert.ok(fs.readFileSync('netlify.toml','utf8').includes('included_files = ["'+HISTORY_MANIFEST+'"]'));
  const manifest=JSON.parse(fs.readFileSync(HISTORY_MANIFEST,'utf8'));
  assert.equal(manifest.version,2);
  assert.equal(manifest.deployId,process.env.DEPLOY_ID||null);
  assert.ok(Number.isFinite(Date.parse(manifest.observedAt)));
  assert.deepEqual(Object.keys(manifest.proposed).sort(),Object.keys(manifest.pages).sort());
  const dom=new JSDOM(fs.readFileSync(REGISTRY_XML,'utf8'),{contentType:'application/xml'});
  try {
    const nodes=[...dom.window.document.querySelectorAll('url')];
    assert.equal(nodes.length,Object.keys(manifest.pages).length);
    for(const [i,node] of nodes.entries()){
      // Closed documents are released only between event loop turns.
      if(i%25===0)await new Promise(setImmediate);
      const url=node.querySelector('loc').textContent.trim(), p=new URL(url).pathname;
      const html=fs.readFileSync('dist'+(p.endsWith('/')?p+'index.html':p+'.html'),'utf8');
      assert.deepEqual(manifest.pages[url],{hash:historyFingerprint(html,url),date:node.querySelector('lastmod')?.textContent.trim()||null},url);
    }
  } finally {dom.window.close();}
});

test('private XML candidate contains exactly the projected dates and preserves all other sitemap fields',async()=>{
  const {CANDIDATE_XML}=await import('../shared/sitemap-candidate.js');
  assert.ok(!fs.existsSync('dist/'+CANDIDATE_XML));
  const manifest=JSON.parse(fs.readFileSync(HISTORY_MANIFEST,'utf8'));
  const original=new JSDOM(fs.readFileSync(REGISTRY_XML,'utf8'),{contentType:'application/xml'});
  const candidate=new JSDOM(fs.readFileSync(CANDIDATE_XML,'utf8'),{contentType:'application/xml'});
  try {
    const entries=dom=>[...dom.window.document.querySelectorAll('url')];
    const otherFields=node=>[...node.children].filter(n=>n.localName!=='lastmod').map(n=>[n.localName,n.textContent]);
    assert.deepEqual(entries(candidate).map(otherFields),entries(original).map(otherFields));
    assert.equal(entries(candidate).length,Object.keys(manifest.proposed).length);
    for(const node of entries(candidate)){
      const url=node.querySelector('loc').textContent.trim();
      assert.equal(node.querySelectorAll('lastmod').length,manifest.proposed[url].date===null?0:1,url);
      assert.equal(node.querySelector('lastmod')?.textContent||null,manifest.proposed[url].date,url);
    }
  } finally {original.window.close();candidate.window.close();}
});

test('hosted static sitemap is byte-identical to selected XML and private registry is not published',async()=>{
  const {CANDIDATE_XML}=await import('../shared/sitemap-candidate.js');
  const manifest=JSON.parse(fs.readFileSync(HISTORY_MANIFEST,'utf8'));
  assert.ok(!fs.existsSync('dist/'+REGISTRY_XML));
  if(['production','deploy-preview'].includes(process.env.CONTEXT)){
    assert.ok(manifest.activation);
    assert.deepEqual(fs.readFileSync('dist/sitemap.xml'),fs.readFileSync(CANDIDATE_XML));
  } else assert.deepEqual(fs.readFileSync('dist/sitemap.xml'),fs.readFileSync(REGISTRY_XML));
});
