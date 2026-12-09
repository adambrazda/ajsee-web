import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { applyPageAccessibility, skipLabel } from '../shared/page-accessibility.js';
function verify(doc,lang,label){
  const skip=doc.body.firstElementChild;
  assert.ok(skip.classList.contains('ajsee-skip-link'),label);
  assert.equal(skip.textContent,skipLabel(lang),label);
  assert.equal(doc.querySelectorAll('.skip-link,.ajsee-skip-link').length,1,label);
  const target=doc.getElementById(decodeURIComponent(skip.getAttribute('href').slice(1)));
  assert.equal(target,doc.querySelector('main'),label);
  assert.equal(target.getAttribute('tabindex'),'-1',label);
  assert.ok(target.hasAttribute('data-ajsee-main'),label);
  assert.equal(doc.querySelectorAll('link[data-ajsee-accessibility][href="/accessibility.css"]').length,1,label);
  target.focus();assert.equal(doc.activeElement,target,label);
}
test('skip link normalizes old links, preserves main ID and is idempotent',()=>{
  for(const lang of ['cs','en','de','sk','pl','hu']){
    const dom=new JSDOM('<body><header class="site-header"><a href="/">AJSEE</a></header><a class="skip-link" href="#content">Old</a><main id="content"><a href="/events">Events</a></main></body>');
    const doc=dom.window.document;
    try{assert.ok(applyPageAccessibility(doc,lang));const html=doc.body.innerHTML;applyPageAccessibility(doc,lang);assert.equal(doc.body.innerHTML,html);verify(doc,lang,lang);assert.equal(doc.querySelector('main').id,'content');}finally{dom.window.close();}
  }
});
test('all canonical pages have native first skip link and unique focusable main',async()=>{
  const xml=new JSDOM(await fs.readFile('dist/sitemap.xml','utf8'),{contentType:'application/xml'});
  const urls=[...xml.window.document.querySelectorAll('loc')].map(e=>e.textContent.trim());xml.window.close();
  let checked=0;
  for(const url of urls){
    const u=new URL(url), file='dist'+(u.pathname.endsWith('/')?u.pathname+'index.html':u.pathname+'.html');
    const dom=new JSDOM(await fs.readFile(file,'utf8'));
    try{const doc=dom.window.document;if(!doc.querySelector('.site-header'))continue;verify(doc,doc.documentElement.lang,url);checked++;}finally{dom.window.close();}
  }
  assert.ok(checked>=urls.length-1,'Unexpected canonical pages without common header: '+checked+'/'+urls.length);
});
test('published keyboard stylesheet is local and contains explicit focus and forced-colors rules',async()=>{
  const css=await fs.readFile('dist/accessibility.css','utf8');
  assert.match(css,/a\.ajsee-skip-link:focus/);assert.match(css,/#modalClose\.event-modal-close:focus-visible/);
  assert.match(css,/forced-colors: active/);assert.doesNotMatch(css,/!\s*important\b|url\(/i);
  for(const lang of ['cs','en','de','sk','pl','hu']){
    const shell=await fs.readFile('dist/event-detail-assets/'+lang+'.txt','utf8');
    assert.match(shell,/href="\/accessibility.css"/);
  }
});
