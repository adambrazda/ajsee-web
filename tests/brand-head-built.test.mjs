import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import sharp from 'sharp';
import { applyBrandHead } from '../shared/brand-head.js';
import { isTechnicalPath } from '../shared/canonical-page-path.js';

function checkHead(doc,label) {
  assert.deepEqual([...doc.head.querySelectorAll('link[rel="icon"]')].map(e=>e.getAttribute('href')),['/favicon.ico','/favicon-96x96.png'],label);
  assert.equal(doc.head.querySelector('link[href="/favicon-96x96.png"]').getAttribute('sizes'),'96x96',label);
  assert.equal(doc.head.querySelectorAll('link[rel="manifest"]').length,1,label);
  assert.equal(doc.head.querySelector('link[rel="manifest"]').getAttribute('href'),'/manifest.webmanifest',label);
  assert.equal(doc.head.querySelectorAll('link[rel="apple-touch-icon"]').length,1,label);
  assert.equal(doc.head.querySelector('link[rel="apple-touch-icon"]').getAttribute('href'),'/apple-touch-icon.png',label);
  assert.equal(doc.head.querySelector('meta[property="og:site_name"]').content,'AJSEE',label);
}
test('brand head normalization is idempotent and preserves unrelated metadata',()=>{
  const dom=new JSDOM('<head><link rel="shortcut icon" href="/old.ico"><link rel="manifest" href="/old.json"><link rel="canonical" href="https://ajsee.cz/"><meta name="robots" content="noindex"></head>');
  try {
    const doc=dom.window.document;
    applyBrandHead(doc);const head=doc.head.innerHTML;applyBrandHead(doc);
    assert.equal(doc.head.innerHTML,head);checkHead(doc,'unit');
    assert.equal(doc.querySelector('link[rel="canonical"]').getAttribute('href'),'https://ajsee.cz/');
    assert.equal(doc.querySelector('meta[name="robots"]').content,'noindex');
  } finally {dom.window.close();}
});
test('all sitemap pages and all six dynamic event shells share stable AJSEE icons and manifest',async()=>{
  const xml=new JSDOM(await fs.readFile('dist/sitemap.xml','utf8'),{contentType:'application/xml'});
  const urls=[...xml.window.document.querySelectorAll('loc')].map(e=>e.textContent.trim());xml.window.close();
  assert.ok(urls.length>0);
  for (const url of urls) {
    const u=new URL(url);
    const file='dist'+(u.pathname.endsWith('/')?u.pathname+'index.html':u.pathname+'.html');
    const dom=new JSDOM(await fs.readFile(file,'utf8'));
    try {checkHead(dom.window.document,url);}finally{dom.window.close();}
  }
  for(const lang of ['cs','en','de','sk','pl','hu']){
    const dom=new JSDOM(await fs.readFile('dist/event-detail-assets/'+lang+'.txt','utf8'));
    try{checkHead(dom.window.document,lang);}finally{dom.window.close();}
  }
});
test('generated icon formats and manifest dimensions are valid; legacy assets unchanged',async()=>{
  for(const [name,size] of [['favicon-96x96.png',96],['favicon-192x192.png',192],['favicon.png',512],['apple-touch-icon.png',180]]){
    const meta=await sharp('dist/'+name).metadata();
    assert.equal(meta.format,'png');assert.equal(meta.width,size);assert.equal(meta.height,size);
  }
  for(const name of ['favicon.png','favicon-32x32.png','apple-touch-icon.png','images/logo-ajsee.png']){
    assert.deepEqual(await fs.readFile('dist/'+name),await fs.readFile('public/'+name),name);
  }
  const ico=await fs.readFile('dist/favicon.ico');assert.equal(ico.readUInt16LE(0),0);assert.equal(ico.readUInt16LE(2),1);assert.equal(ico.readUInt16LE(4),3);
  for(const [i,size] of [16,32,48].entries()){
    const at=6+i*16,len=ico.readUInt32LE(at+8),offset=ico.readUInt32LE(at+12);
    assert.equal(ico[at],size);assert.equal(ico[at+1],size);
    assert.ok(offset>=54&&offset+len<=ico.length);
    const info=await sharp(ico.subarray(offset,offset+len)).metadata();
    assert.equal(info.format,'png');assert.equal(info.width,size);assert.equal(info.height,size);
  }
  const manifest=JSON.parse(await fs.readFile('dist/manifest.webmanifest','utf8'));
  assert.equal(manifest.name,'AJSEE');assert.equal(manifest.id,'/');assert.equal(manifest.scope,'/');assert.equal(manifest.start_url,'/');assert.equal(manifest.display,'browser');
  for(const icon of manifest.icons){
    const info=await sharp('dist'+icon.src).metadata();assert.equal(icon.sizes,info.width+'x'+info.height);
  }
  assert.ok(manifest.icons.some(x=>x.sizes==='192x192'));assert.ok(manifest.icons.some(x=>x.sizes==='512x512'));
  assert.equal(isTechnicalPath('/manifest.webmanifest'),true);
});
