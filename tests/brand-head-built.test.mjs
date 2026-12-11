import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import sharp from 'sharp';
import { applyBrandHead } from '../shared/brand-head.js';
import { applyBrandSocialImage, SOCIAL_CARD } from '../shared/brand-social.js';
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

test('generic social image replacement is localized and idempotent and preserves distinct editorial images',()=>{
  const langs=['cs','en','de','sk','pl','hu'];
  for(const lang of langs){
    const dom=new JSDOM('<head><meta property="og:image" content="https://ajsee.cz/images/logo-ajsee.png"><meta property="og:image:width" content="305"><meta name="twitter:card" content="summary"><meta name="twitter:image" content="https://ajsee.cz/images/logo-ajsee.png"><meta property="og:title" content="Original"></head>');
    try{
      const doc=dom.window.document;
      assert.equal(applyBrandSocialImage(doc,lang),true);
      assert.equal(doc.querySelector('meta[property="og:image"]').content,SOCIAL_CARD);
      assert.equal(doc.querySelector('meta[property="og:image:width"]').content,'1200');
      assert.equal(doc.querySelector('meta[property="og:image:height"]').content,'630');
      assert.equal(doc.querySelector('meta[property="og:image:type"]').content,'image/jpeg');
      assert.equal(doc.querySelector('meta[name="twitter:card"]').content,'summary_large_image');
      assert.equal(doc.querySelector('meta[name="twitter:image"]').content,SOCIAL_CARD);
      assert.equal(doc.querySelector('meta[name="twitter:image:alt"]').content,doc.querySelector('meta[property="og:image:alt"]').content);
      assert.equal(doc.querySelector('meta[property="og:title"]').content,'Original');
      const html=doc.head.innerHTML;
      assert.equal(applyBrandSocialImage(doc,lang),false);assert.equal(doc.head.innerHTML,html);
    }finally{dom.window.close();}
  }
  for(const html of [
    '<meta property="og:image" content="https://example.com/event.jpg"><meta property="og:image:width" content="800">',
    '<meta property="og:image" content="https://ajsee.cz/images/logo-ajsee.png"><meta property="og:image" content="/article.jpg">',
    '<meta property="og:image" content="https://ajsee.cz/images/logo-ajsee.png"><meta name="twitter:image" content="/article.jpg">'
  ]){
    const dom=new JSDOM('<head>'+html+'</head>');
    try{const doc=dom.window.document;const original=doc.head.innerHTML;assert.equal(applyBrandSocialImage(doc,'cs'),false);assert.equal(doc.head.innerHTML,original);}finally{dom.window.close();}
  }
});
test('six published homepages use the landscape JPEG with correct image metadata and original logo unchanged',async()=>{
  const data=await fs.readFile('dist/images/ajsee-social-card.jpg');
  const meta=await sharp(data).metadata();
  assert.equal(meta.format,'jpeg');assert.equal(meta.width,1200);assert.equal(meta.height,630);assert.ok(data.length<=180000);
  assert.deepEqual(await fs.readFile('dist/images/logo-ajsee.png'),await fs.readFile('public/images/logo-ajsee.png'));
  for(const lang of ['cs','en','de','sk','pl','hu']){
    const dom=new JSDOM(await fs.readFile('dist/'+(lang==='cs'?'':lang+'/')+'index.html','utf8'));
    try{
      const doc=dom.window.document;
      for(const [key,value] of Object.entries({'og:image':SOCIAL_CARD,'og:image:width':'1200','og:image:height':'630','og:image:type':'image/jpeg'}))assert.equal(doc.querySelector('meta[property="'+key+'"]').content,value,lang);
      assert.equal(doc.querySelector('meta[name="twitter:image"]').content,SOCIAL_CARD,lang);
      assert.equal(doc.querySelector('meta[name="twitter:card"]').content,'summary_large_image',lang);
    }finally{dom.window.close();}
  }
});
