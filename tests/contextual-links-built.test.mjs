import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { createEventDetailPage } from '../netlify/functions/event-detail-page.js';
import pilot from '../content/event-detail-pilot.json' with { type: 'json' };
import { LANGUAGES, detailPath } from '../shared/event-details/state.js';

const origin='https://ajsee.cz';
const xml=new JSDOM(fs.readFileSync('dist/sitemap.xml','utf8'),{contentType:'application/xml'});
const urls=[...xml.window.document.querySelectorAll('loc')].map(n=>n.textContent.trim());
xml.window.close();
const allowed=new Set(urls);
const read=route=>fs.readFileSync('dist'+(route.endsWith('/')?route+'index.html':route+'.html'),'utf8');
test('contextual links are visible canonical same-language anchors in initial HTML',()=>{
  let pages=0,links=0;
  for(const url of urls){
    const route=new URL(url).pathname, html=read(route);
    if(!html.includes('data-contextual-links='))continue;
    const dom=new JSDOM(html,{url});const doc=dom.window.document;
    try{
      const section=doc.querySelector('main [data-contextual-links]');
      assert.ok(section&&!section.hidden,route);
      assert.equal(doc.querySelectorAll('[data-contextual-links]').length,1,route);
      assert.equal(section.dataset.contextualLinks,doc.documentElement.lang,route);
      if (!/^\/(?:[a-z]{2}\/)?udalosti\//.test(route)) {
        assert.ok(section.querySelector('p')?.textContent.trim(), route);
      }
      const seen=new Set();
      for(const a of section.querySelectorAll('a[data-contextual-link]')){
        assert.ok(a.textContent.trim(),route);
        assert.ok(allowed.has(a.href),a.href);
        assert.notEqual(a.href,url,route);
        assert.ok(!seen.has(a.href),route);seen.add(a.href);
        const locale=new URL(a.href).pathname.match(/^\/(en|de|sk|pl|hu)(?=\/|$)/)?.[1]||'cs';
        assert.equal(locale,doc.documentElement.lang,route);
        assert.ok(!a.rel.includes('nofollow'),route);
      }
      assert.ok(seen.size>=1&&seen.size<=8,route);
      pages++;links+=seen.size;
    }finally{dom.window.close();}
  }
  assert.ok(pages>=100,'coverage '+pages);assert.ok(links>=250,'links '+links);
});
test('all six home and catalogue pages have contextual guide links; Czech homepage links to all three landings',()=>{
  for(const lang of ['cs','en','de','sk','pl','hu']){
    const prefix=lang==='cs'?'':'/'+lang;
    for(const route of [prefix+'/',prefix+'/events'+(lang==='cs'?'':'/')]){
      const dom=new JSDOM(read(route));const doc=dom.window.document;
      assert.ok(doc.querySelector('main a[href="'+prefix+'/microguides/fees-refund/"]'),route);
      assert.ok(doc.querySelector('main [data-contextual-links] a[href="'+prefix+'/microguides/stadium-entry/"]'),route);
      dom.window.close();
    }
  }
  const dom=new JSDOM(read('/'));
  for(const slug of ['koncerty-praha','divadlo-brno','sport-praha'])assert.ok(dom.window.document.querySelector('main [data-contextual-links] a[href="/akce/'+slug+'/"]'));
  dom.window.close();
});
test('in-place language changes update labels and valid target URLs without inventing translated landings',()=>{
  const dom=new JSDOM(read('/'),{url:origin,runScripts:'outside-only'});
  const win=dom.window,doc=win.document;
  try{
    win.eval(doc.querySelector('#ajsee-contextual-runtime').textContent);
    const section=doc.querySelector('[data-contextual-links]');
    const before=section.innerHTML;
    win.dispatchEvent(new win.CustomEvent('ajsee:lang-changed',{detail:{lang:'cs'}}));
    assert.equal(section.innerHTML,before);
    win.dispatchEvent(new win.CustomEvent('ajsee:lang-changed',{detail:{lang:'en'}}));
    assert.equal(section.dataset.contextualLinks,'en');
    assert.equal(section.querySelector('h2').textContent,'Explore more experiences');
    for(const a of section.querySelectorAll('a')){assert.ok(a.pathname.startsWith('/en/'));assert.ok(allowed.has(a.href));}
    win.dispatchEvent(new win.CustomEvent('ajsee:lang-changed',{detail:{lang:'cs'}}));
    assert.equal(section.innerHTML,before);
  }finally{win.close();}
});


test('real event-detail function serves the same contextual links as static HTML for every published detail', async () => {
  const handler = createEventDetailPage({
    now: () => new Date(),
    getStoreFn: () => ({ get: async () => { throw Error('offline'); } }),
    loadAsset: name => fs.readFileSync('dist/event-detail-assets/' + name, 'utf8')
  });
  const featured=JSON.parse(fs.readFileSync('dist/event-detail-assets/featured.json','utf8'));
  const detailUrls=[...pilot.events,...featured].flatMap(event=>LANGUAGES.map(lang=>origin+detailPath(event.slug,lang)));
  assert.ok(detailUrls.length>=24);
  for (const url of detailUrls) {
    const response = await handler(new Request(url));
    assert.equal(response.status, 200, url);
    const dom = new JSDOM(await response.text(), { url });
    const staticDom = new JSDOM(read(new URL(url).pathname), { url });
    try {
      const doc = dom.window.document, section = doc.querySelector('main [data-contextual-links]');
      assert.ok(section && !section.hidden, url);
      assert.deepEqual([...section.children].map(node => node.tagName), ['H2', 'UL'], url);
      assert.ok(section.querySelector('h2').textContent.trim(), url);
      assert.equal(doc.querySelectorAll('[data-contextual-links]').length, 1, url);
      assert.equal(doc.querySelectorAll('#ajsee-contextual-style').length, 1, url);
      assert.equal(doc.querySelectorAll('#ajsee-contextual-runtime').length, 0, url);
      assert.equal(section.dataset.contextualLinks, doc.documentElement.lang, url);
      const links = [...section.querySelectorAll('a[data-contextual-link]')];
      assert.ok(links.length >= 1 && links.length <= 8, url);
      const oldLinks = new Set([...doc.querySelectorAll('main a:not([data-contextual-link])')].map(a => a.href));
      for (const a of links) {
        assert.ok(allowed.has(a.href), a.href);
        assert.ok(!oldLinks.has(a.href), 'duplicate: ' + a.href);
        assert.ok(!a.rel.includes('sponsored'), a.href);
        assert.equal(new URL(a.href).pathname.match(/^\/(en|de|sk|pl|hu)\//)?.[1] || 'cs', doc.documentElement.lang);
      }
      assert.equal(section.outerHTML, staticDom.window.document.querySelector('[data-contextual-links]').outerHTML, url);
      assert.equal(doc.querySelector('link[rel=canonical]').href, url);
      assert.equal(doc.querySelectorAll('link[hreflang]').length, 7);
      const builtRobots=staticDom.window.document.querySelector('meta[name=robots]')?.content;
      assert.equal(allowed.has(url),builtRobots!=='noindex, follow',url);
      if(new URL(url).pathname.includes('/tip-')){
        assert.equal(builtRobots,'noindex, follow',url);
        assert.equal(response.headers.get('X-Robots-Tag'),'noindex, follow',url);
      }
    } finally { dom.window.close(); staticDom.window.close(); }
  }
});

test('rotated and past event details retain useful navigation without reviving ticket sales', async () => {
  const tip = {
    id: 'smsticket-test-contextual', slug: 'tip-1234567890abcdef1234', featured: true,
    title: 'Archived concert', category: 'concert', startDate: '2026-10-01', status: 'scheduled',
    venue: { name: 'Sál', city: 'Praha', country: 'CZ' }, partner: 'smsticket',
    tickets: 'https://www.smsticket.cz/vstupenky/test?a_box=kept', descriptions: {},
    image: { url: 'https://ajsee.cz/existing.webp', alt: 'Archived concert' },
    lastVerifiedAt: '2026-10-01T10:00:00Z', price: null
  };
  const handler = createEventDetailPage({
    now: () => new Date('2026-12-02T10:00:00Z'),
    getStoreFn: () => ({ get: async () => tip }),
    loadAsset: name => fs.readFileSync('dist/event-detail-assets/' + name, 'utf8')
  });
  for (const lang of ['cs','en','de','sk','pl','hu']) {
    const url = origin + (lang === 'cs' ? '' : '/' + lang) + '/udalosti/' + tip.slug + '/';
    const response = await handler(new Request(url));
    assert.equal(response.status, 200);
    const dom = new JSDOM(await response.text(), { url });
    try {
      const doc = dom.window.document;
      assert.ok(doc.querySelector('.detail-status'));
      assert.equal(doc.querySelector('.detail-cta'), null);
      const section = doc.querySelector('[data-contextual-links]');
      assert.deepEqual([...section.children].map(node => node.tagName), ['H2', 'UL'], url);
      assert.ok(section.querySelector('a[href="' + (lang === 'cs' ? '' : '/' + lang) + '/microguides/set-times-merch/"]'));
      assert.ok(doc.querySelector('main a[href="' + (lang === 'cs' ? '/events' : '/' + lang + '/events/') + '"]'));
      assert.equal(Boolean(section.querySelector('a[href="/akce/koncerty-praha/"]')), lang === 'cs');
    } finally { dom.window.close(); }
  }
});

// GEO-02A: the initial editorial cohort is intentionally explicit. Future
// articles need not have three recommendations before publication.
test('curated editorial cohort has three localized related links and two inbound sources per article',()=>{
  const cohort=[
  "10-west-end-musicals-worth-travelling-to-london-for",
  "why-west-end-changed-how-i-experience-live-theatre",
  "mamma-mia-from-abba-to-the-west-end",
  "grease-the-immersive-movie-musical-london-2026",
  "jesus-christ-superstar-london-2026",
  "evita-from-madonna-to-rachel-zegler",
  "phantom-of-the-opera-2026",
  "phantom-of-the-opera-40th-anniversary-reunion",
  "les-miserables-arena-spectacular-royal-albert-hall-2026",
  "notre-dame-de-paris-poland-2027",
  "sunset-boulevard-the-hollywood-classic-that-became-a-musical",
  "singin-in-the-rain-from-hollywood-to-the-stage",
  "mary-poppins-from-film-to-west-end-stage",
  "my-fair-lady-70-years-musical-legend",
  "beetlejuice-in-prague-from-tim-burtons-film-to-the-stage",
  "sweeney-todd-prague-2026",
  "chicago-the-musical-uk-tour-2027",
  "who-cares-ballet-prague-2026",
  "muller-musical-nova-scena-bratislava"
];
  const records=new Map(cohort.map(slug=>[slug,JSON.parse(fs.readFileSync('content/reviews/items/'+slug+'.json','utf8'))]));
  const published=item=>item.published===true&&item.status==='published'&&!item.previewOnly;
  for(const lang of ['cs','en','de','sk','pl','hu']){
    const prefix=lang==='cs'?'':'/'+lang;
    const routeFor=slug=>prefix+'/reviews/'+slug+'/';
    const incoming=new Map(cohort.map(slug=>[slug,new Set()]));
    for(const [slug,item] of records){
      // A later editorial unpublish must not block an otherwise valid build.
      if(!published(item))continue;
      const route=routeFor(slug),url=origin+route;
      assert.ok(allowed.has(url),url);
      assert.ok(item.translations[lang]?.title,url);
      assert.equal(item.relatedSlugs.length,3,slug);
      assert.equal(new Set(item.relatedSlugs).size,3,slug);
      assert.ok(!item.relatedSlugs.includes(slug),slug);
      const expected=item.relatedSlugs.filter(target=>{
        const record=records.get(target);
        assert.ok(record,'unknown curated target '+target);
        return published(record);
      });
      const dom=new JSDOM(read(route),{url});
      try{
        const doc=dom.window.document;
        assert.equal(doc.querySelector('link[rel=canonical]')?.href,url);
        assert.equal(doc.querySelectorAll('link[rel=alternate][hreflang]').length,7,url);
        const links=[...doc.querySelectorAll('main .review-related-reading a[href]')];
        assert.deepEqual(links.map(a=>a.getAttribute('href')),expected.map(routeFor),url);
        if(expected.length)assert.equal(doc.querySelectorAll('main .review-related-reading').length,1,url);
        const contextual=new Set([...doc.querySelectorAll('main [data-contextual-links] a[href]')].map(a=>a.href));
        for(const [index,a] of links.entries()){
          assert.ok(a.textContent.trim(),url);
          assert.ok(allowed.has(a.href),a.href);
          assert.ok(!contextual.has(a.href),'duplicate related/contextual: '+a.href);
          assert.ok(!a.relList.contains('nofollow')&&!a.relList.contains('sponsored'),a.href);
          incoming.get(expected[index]).add(slug);
        }
      }finally{dom.window.close();}
    }
    for(const [slug,sources] of incoming){
      if(!published(records.get(slug)))continue;
      const expected=[...records.values()].filter(x=>published(x)&&x.relatedSlugs.includes(slug)).length;
      assert.equal(sources.size,expected,slug+' '+lang);
      if([...records.values()].every(published))assert.ok(sources.size>=2,slug+' '+lang);
    }
  }
});
