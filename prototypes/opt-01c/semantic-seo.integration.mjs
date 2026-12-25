import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {catalogSeoCluster} from '../../shared/translations/catalog-seo.js';
import {fingerprint} from '../../scripts/build-indexnow.mjs';
import {validatePages,changedUrls} from '../../shared/indexnow.js';
import {isDeepStrictEqual} from 'node:util';
import {verifySEO as verify,verifySEOAsync} from './semantic-seo.mjs';
import {createEvidenceGate} from './semantic-evidence.mjs';
const slug='akce-'+'a'.repeat(24);
function fixture(langs){
 const cluster=catalogSeoCluster(slug,new Map(langs.map(l=>[l,{}])));
 const all=catalogSeoCluster(slug,new Map(['cs','en','de','sk','pl','hu'].map(l=>[l,{}])));
 const links=a=>a.map(x=>'<link rel="alternate" hreflang="'+x.language+'" href="'+x.url+'"/>').join('');
 const html=Object.fromEntries(all.sitemapCandidates.map(x=>[x.loc,'<!doctype html><html lang="'+x.language+'"><head><title>Fixture</title><link rel="canonical" href="'+x.loc+'"/>'+ (langs.includes(x.language)?links(cluster.alternates):'<meta name="robots" content="noindex,follow"/>')+'</head><body><main><h1>Fixture</h1></main></body></html>']));
 const xml='<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">'+cluster.sitemapCandidates.map(x=>'<url><loc>'+x.loc+'</loc>'+x.alternates.map(a=>'<xhtml:link rel="alternate" hreflang="'+a.language+'" href="'+a.url+'"/>').join('')+'</url>').join('')+'</urlset>';
 return {xml,html,clusters:[cluster]};
}
test('daily locale eligibility change keeps six UI routes but only eligible sitemap URLs',()=>{
 const a=fixture(['cs','en']),b=fixture(['cs','en','de']);
 const old=verify(a),next=verify(b);
 assert.equal(Object.keys(old).length,2);assert.equal(Object.keys(next).length,3);
 assert.deepEqual(changedUrls(next,next),[]);
 assert.ok(changedUrls(old,next).includes(b.clusters[0].sitemapCandidates.find(x=>x.language==='de').loc));
});
test('reject missing sitemap locale, broken canonical, noindex and nonreciprocal alternates',()=>{
 const f=fixture(['cs','en']),url=Object.keys(f.html)[0];
 assert.throws(()=>verify({...f,xml:f.xml.replace(/<url>.*?<\/url>/,'')}),/Missing sitemap/);
 assert.throws(()=>verify({...f,html:{...f.html,[url]:f.html[url].replace('rel="canonical"','rel="invalid"')}}),/Canonical/);
 assert.throws(()=>verify({...f,html:{...f.html,[url]:f.html[url].replace('</head>','<meta name="robots" content="noindex"/></head>')}}),/Index eligibility/);
 assert.throws(()=>verify({...f,html:{...f.html,[url]:f.html[url].replace('hreflang="en"','hreflang="de"')}}),/HTML alternates/);
});

test('composed evidence gate rejects cache, affiliate and sitemap mutations',async()=>{
 const f=fixture(['cs','en']);
 const names=['localized-release.json','full-sources.json','title-sources.json','approvals.json'];
 const files=Object.fromEntries([...names,'catalog.json','registry.json'].map(n=>[n,'{"fixture":true}']));
 const affiliate=Object.fromEntries(Object.keys(f.html).map(u=>[u,['https://www.smsticket.cz/event?a_box=test']]));
 const html=Object.fromEntries(Object.entries(f.html).map(([u,h])=>[u,h.replace('</main>','<a class="detail-cta" href="'+affiliate[u][0]+'">Tickets</a></main>')]));
 const evidence={html,renderedPages:verify({...f,html})};
 const gate=createEvidenceGate({rebuild:async()=>({files,clusters:f.clusters,affiliate})});
 const next={...files,'sitemap.xml':f.xml};
 assert.equal(await gate(next,{},evidence),true);
 for(const n of ['catalog.json','registry.json']){
  await assert.rejects(gate({...next,[n]:'{}'},{},evidence),/Planner evidence/);
  const incomplete={...files};delete incomplete[n];
  const missing=createEvidenceGate({rebuild:async()=>({files:incomplete,clusters:f.clusters,affiliate})});
  await assert.rejects(missing(next,{},evidence),/Planner evidence/);
 }
 for(const n of names)await assert.rejects(gate({...next,[n]:'{}'},{},evidence),/Protected evidence/);
 await assert.rejects(gate({...next,'sitemap.xml':'<urlset/>'},{},evidence),/Missing sitemap/);
 const bad=Object.fromEntries(Object.entries(html).map(([u,h])=>[u,h.replace('a_box=test','a_box=wrong')]));
 await assert.rejects(gate(next,{},{html:bad,renderedPages:verify({...f,html:bad})}),/Affiliate mismatch/);
});

test('sitemap rejects duplicate expected URLs, duplicate loc and invalid alternate relation',()=>{
 const f=fixture(['cs','en']);
 assert.throws(()=>verify({...f,clusters:[...f.clusters,...f.clusters]}),/Duplicate expected/);
 assert.throws(()=>verify({...f,xml:f.xml.replace('</loc>','</loc><loc>https://ajsee.cz/other</loc>')}),/Invalid sitemap loc/);
 assert.throws(()=>verify({...f,xml:f.xml.replace('rel="alternate"','rel="canonical"')}),/Invalid sitemap alternate/);
 assert.throws(()=>verify({...f,xml:f.xml.replace('http://www.sitemaps.org/schemas/sitemap/0.9','urn:invalid')}),/Missing sitemap namespace/);
});

import {composeSiteSEO,composeSiteSEOAsync} from './site-seo.mjs';
test('site composition retains unrelated pages and lastmod while changing catalog eligibility',async()=>{
 const a=fixture(['cs','en']),b=fixture(['cs','de']);
 const url='https://ajsee.cz/events';
 const pages={...verify(a),[url]:'a'.repeat(64)};
 const previous={'sitemap.xml':a.xml.replace('</urlset>','<url><loc>'+url+'</loc><lastmod>2026-12-15</lastmod></url></urlset>'),'indexnow-manifest.json':JSON.stringify({version:1,pages}),'history.json':JSON.stringify({pages:Object.fromEntries(Object.entries(pages).map(([u,hash])=>[u,{hash}]))})};
 const ownedUrls=Object.keys(a.html);
 const result=composeSiteSEO({previous,ownedUrls,delta:b});
 assert.deepEqual(await composeSiteSEOAsync({previous,ownedUrls,delta:b}),result);
 assert.equal(result.pages[url],pages[url]);
 assert.ok(result.xml.includes('<lastmod>2026-12-15</lastmod>'));
 assert.deepEqual(result.pages,{[url]:pages[url],...verify(b)});
 assert.ok(!changedUrls(pages,result.pages).includes(url));
 assert.throws(()=>composeSiteSEO({previous,ownedUrls:[],delta:b}),/Noncatalog URL collision/);
 assert.throws(()=>composeSiteSEO({previous:{...previous,'history.json':'{"pages":{}}'},ownedUrls,delta:b}),/Baseline history mismatch/);
 assert.throws(()=>composeSiteSEO({previous:{...previous,'sitemap.xml':a.xml},ownedUrls,delta:b}),/Baseline sitemap mismatch/);
});

test('full-site evidence gate rejects unrelated URL deletion and altered fingerprints',async()=>{
 const a=fixture(['cs','en']),b=fixture(['cs','de']);
 const url='https://ajsee.cz/events';
 const pages={...verify(a),[url]:'a'.repeat(64)};
 const previous={'sitemap.xml':a.xml.replace('</urlset>','<url><loc>'+url+'</loc><lastmod>2026-12-15</lastmod></url></urlset>'),'indexnow-manifest.json':JSON.stringify({version:1,pages}),'history.json':JSON.stringify({pages:Object.fromEntries(Object.entries(pages).map(([u,hash])=>[u,{hash}]))})};
 const files=Object.fromEntries(['localized-release.json','full-sources.json','title-sources.json','approvals.json','catalog.json','registry.json'].map(n=>[n,'{}']));
 const affiliate=Object.fromEntries(Object.keys(b.html).map(u=>[u,[]]));
 const siteSEO={ownedUrls:Object.keys(a.html),catalogXml:b.xml};
 const composed=composeSiteSEO({previous,ownedUrls:siteSEO.ownedUrls,delta:b});
 const gate=createEvidenceGate({rebuild:async()=>({files,clusters:b.clusters,affiliate,siteSEO})});
 const next={...files,'sitemap.xml':composed.xml};
 const evidence={html:b.html,renderedPages:composed.pages};
 assert.equal(await gate(next,previous,evidence),true);
 await assert.rejects(gate({...next,'sitemap.xml':b.xml},previous,evidence),/Full-site sitemap mismatch/);
 await assert.rejects(gate(next,previous,{...evidence,renderedPages:{...composed.pages,[url]:'b'.repeat(64)}}),/Rendered fingerprint mismatch/);
});

import {createHash} from 'node:crypto';
import {fingerprintDocument} from '../../scripts/build-indexnow.mjs';
import {historyFingerprint} from '../../scripts/sitemap-artifacts.mjs';
// Independent reference copied from the pre-E24 fingerprint algorithm: always
// clone the main and strip descendants, including when there is nothing to strip.
function legacyFingerprint(html,url){
 const d=new JSDOM(html,{url});try{
  const doc=d.window.document,clean=v=>String(v||'').replace(/\s+/g,' ').trim();
  const sortJson=value=>Array.isArray(value)?value.map(sortJson):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,sortJson(value[key])])):value;
  const schema=[...doc.querySelectorAll('script[type="application/ld+json"]')].map(n=>sortJson(JSON.parse(n.textContent)));
  const copy=doc.querySelector('main').cloneNode(true);
  copy.querySelectorAll('script,style,template,noscript,[hidden]').forEach(n=>n.remove());
  const links=[...copy.querySelectorAll('a[href]')].map(n=>[n.getAttribute('href'),clean(n.textContent)]);
  const images=[...copy.querySelectorAll('img')].map(n=>[n.getAttribute('src'),n.getAttribute('alt')]);
  const headings=[...copy.querySelectorAll('h1,h2,h3,h4,h5,h6')].map(n=>[n.tagName,clean(n.textContent)]);
  return createHash('sha256').update(JSON.stringify({title:clean(doc.title),description:clean(doc.querySelector('meta[name="description"]')?.content),text:clean(copy.textContent),links,images,headings,schema,alternates:[...doc.querySelectorAll('link[hreflang]')].map(n=>[n.hreflang,n.href]).sort()})).digest('hex');
 }finally{d.window.close();}
}
test('no-clone fingerprint exactly matches the legacy algorithm with and without ignored markup',()=>{
 const f=fixture(['cs']),url=f.clusters[0].sitemapCandidates[0].loc,body=f.html[url];
 const visible='<h2>Second</h2><a href="/events">Other</a><img src="/image.webp" alt="Image">';
 for(const extra of [visible,visible+'<div hidden><a href="/private">hidden</a></div><script>void 0</script><style>p{color:red}</style><template><a href="/template">Never visible</a></template><noscript>Fallback</noscript>']){
  const html=body.replace('</main>',extra+'</main>'),d=new JSDOM(html,{url});
  try{const before=d.serialize();assert.equal(fingerprintDocument(d.window.document,url),legacyFingerprint(html,url));assert.equal(d.serialize(),before,'Fingerprint must not mutate supplied document');}finally{d.window.close();}
 }
});
test('single-pass affiliate checks cover ordered raw hrefs, hidden and noindex pages, and missing coverage',()=>{
 const f=fixture(['cs','en']);
 const html=Object.fromEntries(Object.entries(f.html).map(([u,h])=>[u,h.replace('</main>','<a class="detail-cta" href="/tickets?x=1&amp;y=2">First</a><a hidden class="detail-cta" href="https://example.test/second">Second</a></main>')]));
 const expectedAffiliate=Object.fromEntries(Object.keys(html).map(u=>[u,['/tickets?x=1&y=2','https://example.test/second']]));
 const optimized=verify({...f,html,expectedAffiliate});assert.deepEqual(optimized,verify({...f,html}));
 const hiddenUrl=Object.keys(html).find(u=>!Object.hasOwn(optimized,u));assert.ok(hiddenUrl);
 const missing={...expectedAffiliate};delete missing[hiddenUrl];assert.throws(()=>verify({...f,html,expectedAffiliate:missing}),/Affiliate coverage/);
 assert.throws(()=>verify({...f,html,expectedAffiliate:{...expectedAffiliate,[hiddenUrl]:[...expectedAffiliate[hiddenUrl]].reverse()}}),/Affiliate mismatch/);
 assert.throws(()=>verify({...f,html:{...html,[hiddenUrl]:html[hiddenUrl].replace('href="https://example.test/second"','data-href="https://example.test/second"')},expectedAffiliate}),/Affiliate mismatch/);
});
test('history reuses exact serialized input and otherwise preserves legacy reparse including price notes',()=>{
 const f=fixture(['cs']),url=f.clusters[0].sitemapCandidates[0].loc,html=f.html[url];
 const d=new JSDOM(html,{url});let canonical;try{canonical=d.serialize();}finally{d.window.close();}
 for(const body of [canonical,html,html.replace('</main>','<p class="detail-price-note">Checked today</p></main>'),html.replace('</main>','<p>Text <b>bold</p> dangling</b></main>')]){
  const result=verify({...f,html:{...f.html,[url]:body},includeHistory:true});
  assert.equal(result.pages[url],legacyFingerprint(body,url));assert.equal(result.historyPages[url],historyFingerprint(body,url));
 }
});

import {createDetachedSeoParser} from './detached-seo-document.mjs';
test('detached documents match independent windows, document serialization and URL resolution',()=>{
 const parser=createDetachedSeoParser();
 try{
  for(const url of ['https://ajsee.cz/udalosti/a/','https://ajsee.cz/en/udalosti/b/']){
   for(const base of ['', '<base href="https://ajsee.cz/en/">']){
    for(const prefix of ['', '<!DOCTYPE html>', '<!--before--><!DOCTYPE html PUBLIC "-//W3C//DTD HTML 4.01//EN" "http://www.w3.org/TR/html4/strict.dtd">']){
     const html=prefix+'<html><head><title>Fixture &amp; text</title>'+base+'<link rel="canonical" href="'+url+'"><link hreflang="en" href="../next"><meta name="description" content="Test"><script type="application/ld+json">{"b":2,"a":1}</script></head><body><main><h1>Title</h1><p>invalid <b>markup</p> trailing</b><noscript><a href="/fallback">Fallback</a></noscript><template><a href="/x">Hidden</a></template><img src="/x.webp" alt="Photo"><a class="detail-cta" href="?a=1&amp;b=2">Tickets</a><script>window.__unexpectedRun=true</script><div hidden>Hidden</div></main></body></html><!--after-->';
     const reference=new JSDOM(html,{url});
     try{
      parser.withDocument(html,url,(doc,serialize)=>{
       assert.equal(doc.defaultView,null,'Expected detached document, not fallback window');
       assert.equal(doc.URL,reference.window.document.URL);
       assert.equal(doc.baseURI,reference.window.document.baseURI);
       assert.equal(doc.compatMode,reference.window.document.compatMode);
       assert.equal(doc.querySelector('link[hreflang]').href,reference.window.document.querySelector('link[hreflang]').href);
       assert.equal(fingerprintDocument(doc,url),legacyFingerprint(html,url));
       assert.equal(serialize(),reference.serialize());
       doc.querySelector('main').appendChild(doc.createElement('span'));
      });
      // Same input is independently reparsed, not a document cache.
      parser.withDocument(html,url,doc=>assert.equal(doc.querySelector('main > span'),null));
     }finally{reference.window.close();}
    }
   }
  }
 }finally{parser.close();}
 assert.throws(()=>parser.withDocument('<main></main>','https://ajsee.cz/',()=>{}),/unavailable/);
});

test('fingerprint matches the independent reference for nested ignored nodes',()=>{
 const f=fixture(['cs']),url=f.clusters[0].sitemapCandidates[0].loc,body=f.html[url];
 const extras=[
  '<h2>A<span hidden>private</span>B<!--comment-->C</h2><a href="/events">x<em hidden>gone</em>y<img src="/one.webp" alt="one"><img hidden src="/two.webp"></a>',
  '<div hidden><h3>Hidden</h3><a href="/private">Hidden link</a><div hidden><img src="/private"></div></div><svg><a href="/svg"><text>svg label</text></a></svg>',
  '<template><h1>Template</h1></template><noscript>Fallback</noscript><script type="application/ld+json">{"@type":"Thing","name":"Fixture"}</script><style>p{color:red}</style><p>A <span hidden>hidden</span> Z</p>',
  '<h2>One</h2><a href="/events">Two</a><img src="/x.webp" alt="Photo">'
 ];
 for(const extra of extras){
  const html=body.replace('</main>',extra+'</main>'),d=new JSDOM(html,{url});
  try{
   const before=d.serialize(),doc=d.window.document;
   assert.equal(fingerprintDocument(doc,url),legacyFingerprint(html,url));
   assert.equal(d.serialize(),before,'Fingerprint must not mutate supplied document');
  }finally{d.window.close();}
 }
});

test('E28 XML and HTML checks remain ordered, and aborts do not yield a verified result',async()=>{
 const f=fixture(['cs','en']),phases=[];
 assert.deepEqual(await verifySEOAsync(f,p=>phases.push(p.phase)),verify(f));
 assert.equal(phases[0],'catalog-sitemap-verified');
 assert.ok(phases.includes('detail-seo'));
 const rejected=[];
 await assert.rejects(verifySEOAsync({...f,xml:f.xml.replace('rel="alternate"','rel="invalid"')},p=>rejected.push(p.phase)),/Invalid sitemap alternate/);
 assert.deepEqual(rejected,[]);
 await assert.rejects(verifySEOAsync(f,p=>{if(p.phase==='catalog-sitemap-verified')throw Error('E28 abort');}),/E28 abort/);
});
