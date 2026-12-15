import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,readFile,writeFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { CITIES } from '../scripts/build-city-catalog-preview.mjs';
import { writeCityPublication,verifyCityPublication } from '../scripts/build-city-publication.mjs';
import { localizeCityPage,writeLocalizedCityPages,verifyLocalizedCityPages,verifyCityHeaderLanguages } from '../scripts/build-localized-city-pages.mjs';
import { CITY_LANGS,cityLocalePath,cityLocaleCopy,cityEventsPath } from '../scripts/city-locale-copy.mjs';
import { installCityBack,cityBackLink,installCityOverviewBack } from '../shared/event-details/city-visuals.js';
import { installLandingExpiry } from '../shared/event-landing-expiry.js';
const origin='https://ajsee.cz',now=new Date('2026-12-15T10:00:00Z');
const shell=lang=>'<!doctype html><html lang="'+lang+'"><head><!--AJSEE_EVENT_HEAD--></head><body><header class="site-header"><div class="header-inner"><nav class="main-nav"><ul></ul></nav></div></header><!--AJSEE_EVENT_BODY--></body></html>';
const event={id:'smsticket-locale',provider:'smsticket',slug:'tip-0123456789abcdef0123',city:'praha',country:'CZ',actualCity:'Praha',venue:'Sál',title:'Originální název',category:'concert',date:'2027-01-10',time:'19:00',startDate:'2027-01-10T19:00:00+01:00',observedAt:now.toISOString(),expiresAt:+now+86400000,tickets:'https://www.smsticket.cz/event?a_box=test',price:{minimum:1250,currency:'CZK'},artwork:'https://www.smsticket.cz/cdn/events/a.jpg'};
const detail='/udalosti/akce-0123456789abcdef01234567/',other='/udalosti/akce-abcdef0123456789abcdef01/';
const plan={enabled:true,cities:CITIES.map(c=>({...c,items:c.slug==='praha'?[event,{...event,id:'smsticket-locale-direct',slug:'tip-1234567890abcdef1234',title:'Druhý titul',category:'stage',price:null}]:[],counts:{concert:c.slug==='praha'?1:0,stage:c.slug==='praha'?1:0,sport:0}})),approvedDetails:new Map([[event.id,detail]]),additionalDetails:new Map([['praha',[{slug:other.split('/')[2],baseline:{title:'Původní jiný titul',startDate:event.startDate,time:event.time,venue:event.venue}}]]])};
const config={version:1,enabled:true,providers:Object.fromEntries(['smsticket','colosseumticket','ticketmaster'].map(p=>[p,{factualListingsConfirmed:true,rightsRef:'TEST-ONLY',approvedAt:now.toISOString()}]))};
test('localized city renderer preserves original identities, exact dates, seller URLs, currency and artwork while localizing all controls',()=>{
  for(const lang of CITY_LANGS.filter(l=>l!=='cs'))for(const city of plan.cities){
    const t=cityLocaleCopy(lang,city.slug),dom=new JSDOM(localizeCityPage(shell(lang),city,{lang,approvedDetails:plan.approvedDetails,additionalDetails:plan.additionalDetails.get(city.slug)||[]}),{url:origin+cityLocalePath(city.slug,lang),runScripts:'outside-only'});
    try{
      const d=dom.window.document;
      assert.equal(d.querySelector('h1').textContent,t.heading(t.place));
      assert.equal(d.querySelector('meta[name=description]').content,t.description(t.place));
      assert.equal(d.querySelectorAll('head link[hreflang]').length,7);
      verifyCityHeaderLanguages(d,city.slug,lang);
      assert.equal(d.querySelectorAll('.detail-main .city-language-nav').length,0);
      for(const context of ['desktop','mobile']){
        const dropdown=d.querySelector('[data-city-language-switcher="'+context+'"] details');
        assert.equal(dropdown.open,false);
        dropdown.querySelector('summary').click();
        assert.equal(dropdown.open,true);
        assert.equal(dropdown.querySelector('a[hreflang="cs"]').getAttribute('href'),cityLocalePath(city.slug,'cs'));
        assert.equal(dropdown.querySelector('a[aria-current="page"]').hreflang,lang);
        dropdown.querySelector('summary').click();
        assert.equal(dropdown.open,false);
      }
      assert.equal(d.querySelector('[data-city-overview-back]').getAttribute('href'),cityEventsPath(lang)+'#city-catalogue-title');
      assert.equal(d.querySelector('.city-photo--hero img').alt,t.imageAlt);
      assert.equal(d.querySelector('[data-city-count]').textContent,t.count+city.items.length);
      assert.equal(d.querySelector('[data-landing-catalogue]').getAttribute('href'),cityEventsPath(lang)+'?'+new URLSearchParams({city:city.name,cityCc:city.country}));
      if(city.slug==='praha'){
        const cards=[...d.querySelectorAll('[data-city-category]')];
        assert.equal(cards[0].querySelector('h3').textContent,event.title);
        assert.equal(cards[0].querySelector('time').dateTime,event.startDate);
        assert.equal(cards[0].querySelector('.detail-text-link').getAttribute('href'),detail);
        assert.equal(cards[0].querySelector('.detail-text-link').textContent,t.detail);
        assert.equal(cards[0].querySelector('.detail-text-link').hreflang,'cs');
        assert.equal(cards[0].querySelectorAll('.city-event-card-copy > p')[2].textContent,t.from+new Intl.NumberFormat(t.locale,{style:'currency',currency:'CZK',maximumFractionDigits:2}).format(1250));
        assert.equal(cards[1].querySelector('.detail-text-link').getAttribute('href'),event.tickets);
        assert.match(cards[1].querySelector('.detail-text-link').rel,/sponsored/);
        assert.equal(d.querySelector('[data-city-additional-events] a').getAttribute('href'),other);
        dom.window.Date.now=()=>+now;
        dom.window.eval([...d.querySelectorAll('script')].find(x=>x.textContent.includes('installCityFilters')).textContent);
        const control=d.querySelector('#city-filter-stage');control.checked=true;control.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
        assert.equal(d.querySelector('[data-city-count]').textContent,t.count+1);
        assert.equal(cards[0].hidden,true);
        const stop=installLandingExpiry(d,{now:()=>+now+86400001,schedule:()=>0,cancel:()=>{}});
        try{assert.equal(d.querySelector('[data-landing-empty]').textContent,t.expired);}
        finally{stop();}
      }else assert.equal(d.querySelector('[data-city-empty]').textContent,t.empty);
    }finally{dom.window.close();}
  }
});
test('real localized writer produces all 36 canonical city pages and localized native home and Events links; missing or corrupted variants fail verification',async()=>{
  const dist=await mkdtemp(join(tmpdir(),'ajsee-city-localized-'));
  try{
    await mkdir(join(dist,'event-detail-assets'),{recursive:true});
    for(const lang of CITY_LANGS){
      const dir=lang==='cs'?dist:join(dist,lang);
      await mkdir(join(dir,'events'),{recursive:true});
      await writeFile(join(dist,'event-detail-assets',lang+'.txt'),shell(lang));
      await writeFile(join(dir,'index.html'),'<html lang="'+lang+'"><head><title>Home</title></head><body><main><section class="home-partners--tickets"><h2>Partners</h2></section><section id="existing">Existing</section></main></body></html>');
      const events='<html lang="'+lang+'"><head><title>Events</title></head><body><main><section id="existing-events">Search</section>'+(lang==='cs'?'<section data-event-landings><h2>Topics</h2></section>':'')+'</main></body></html>';
      await writeFile(join(dir,'events','index.html'),events);
      if(lang==='cs')await writeFile(join(dist,'events.html'),events);
    }
    await writeCityPublication(dist,shell('cs'),plan);
    await writeLocalizedCityPages(dist,plan);
    const locs=new Set([...CITIES.flatMap(c=>CITY_LANGS.map(lang=>origin+cityLocalePath(c.slug,lang))),...['koncerty-praha','divadlo-brno','sport-praha'].map(slug=>origin+'/akce/'+slug+'/'),origin+detail,origin+other]);
    await writeFile(join(dist,'sitemap.xml'),'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+[...locs].map(u=>'<url><loc>'+u+'</loc></url>').join('')+'</urlset>');
    assert.equal((await verifyCityPublication(dist,config,{localized:true})).localizedPages,36);
    assert.equal(await verifyLocalizedCityPages(dist,true,locs),36);
    // Exercise the runtime injected by the real build, not just direct URL
    // loads. The same events are dispatched by the existing Home/Events
    // language switchers after history.replaceState (without a page reload).
    const snapshots={};
    const overview=d=>{
      const section=d.querySelector('[data-city-catalogue]');
      return [section.querySelector('h2').textContent,section.querySelector(':scope > p').textContent,
        [...section.querySelectorAll('.city-card')].map(card=>[
          card.querySelector('.city-name-link').textContent,card.querySelector('.city-teaser').textContent,card.querySelector('.city-card-copy > p:not(.city-teaser)').textContent,
          card.querySelector('.city-action').textContent,card.querySelector('.city-action').getAttribute('aria-label'),
          card.querySelector('.city-photo-link').getAttribute('aria-label'),card.querySelector('img').alt,card.querySelector('figcaption').textContent,
          ...[...card.querySelectorAll('.city-photo-link,.city-name-link,.city-action')].map(a=>[a.getAttribute('href'),a.hreflang])
        ])];
    };
    for(const lang of CITY_LANGS){
      const staticPage=new JSDOM(await readFile(join(dist,lang==='cs'?'index.html':lang+'/index.html'),'utf8'));
      try{snapshots[lang]=overview(staticPage.window.document);}
      finally{staticPage.window.close();}
    }
    for(const start of CITY_LANGS){
      const prefix=start==='cs'?'':start+'/';
      const files=[prefix+'index.html',prefix+'events/index.html',...(start==='cs'?['events.html']:[])];
      for(const file of files){
        const dom=new JSDOM(await readFile(join(dist,file),'utf8'),{url:origin+'/'+prefix+(file.includes('events')?'events/':''),runScripts:'outside-only'});
        try{
          const w=dom.window,d=w.document,section=d.querySelector('[data-city-catalogue]'),images=[...section.querySelectorAll('img')];
          const script=d.querySelector('[data-city-overview-i18n]');
          assert.ok(script,file);
          w.eval(script.textContent);
          const originalMain=d.querySelector('main');
          const existing=d.querySelector('#existing,#existing-events');
          for(const lang of [...CITY_LANGS,'cs','en']){
            const path=(lang==='cs'?'':'/'+lang)+(file.includes('events')?(lang==='cs'?'/events':'/events/'):'/');
            w.history.replaceState({keep:'filter state'},'',path+'?city=Brno#city-catalogue-title');
            d.documentElement.lang=lang;
            w.dispatchEvent(new w.CustomEvent('AJSEE:langChanged',{detail:{lang}}));
            w.dispatchEvent(new w.CustomEvent('ajsee:lang-changed',{detail:{lang}}));
            assert.deepEqual(overview(d),snapshots[lang],file+' -> '+lang);
            assert.equal(d.querySelector('main'),originalMain);
            assert.equal(d.querySelector('#existing,#existing-events'),existing);
            assert.deepEqual([...section.querySelectorAll('img')],images);
            assert.equal(w.history.state.keep,'filter state');
            assert.equal(w.location.search,'?city=Brno');
            assert.equal(w.location.hash,'#city-catalogue-title');
          }
          // Repeated bootstrap and history restoration must remain safe.
          w.eval(script.textContent);
          d.documentElement.lang='de';
          w.dispatchEvent(new w.Event('pageshow'));
          assert.deepEqual(overview(d),snapshots.de);
        }finally{dom.window.close();}
      }
    }
    for(const city of CITIES)for(const lang of CITY_LANGS){
      const file=join(dist,cityLocalePath(city.slug,lang).slice(1),'index.html');
      const dom=new JSDOM(await readFile(file,'utf8'));
      try{
        const d=dom.window.document;
        verifyCityHeaderLanguages(d,city.slug,lang);
        assert.equal(d.querySelectorAll('main [data-city-language-switcher]').length,0);
        const link=d.querySelector('[data-city-language-switcher="mobile"] a[hreflang="de"]');
        link.setAttribute('href','/de/');
        assert.throws(()=>verifyCityHeaderLanguages(d,city.slug,lang),/Invalid city language navigation/);
      }finally{dom.window.close();}
    }
    const missing=new Set(locs);missing.delete(origin+'/de/akce/praha/');
    await assert.rejects(verifyLocalizedCityPages(dist,true,missing),/Invalid localized city identity/);
    const file=join(dist,'de','akce','praha','index.html'),original=await readFile(file,'utf8');
    await writeFile(file,original.replace('href="'+origin+'/en/akce/praha/"','href="'+origin+'/en/akce/brno/"'));
    await assert.rejects(verifyLocalizedCityPages(dist,true,locs),/Invalid city alternate cluster/);
    await writeFile(file,original);
  }finally{await rm(dist,{recursive:true,force:true});}
});
test('localized city return keeps origin language for native fallback and exact stored history, never trusts foreign or different-city referrers',()=>{
  for(const [ref,expected] of [[origin+'/en/akce/praha/','/en/akce/praha/'],[origin+'/de/akce/brno/','/akce/praha/'],['https://external.test/en/akce/praha/','/akce/praha/']]){
    const dom=new JSDOM(cityBackLink('praha'),{url:origin+detail,referrer:ref});
    try{
      const w=dom.window;let count=0;w.history.back=()=>count++;w.history.pushState({},'',origin+detail);
      w.sessionStorage.setItem('ajsee-city-return:'+expected,JSON.stringify({target:detail}));
      installCityBack(w.document);
      const a=w.document.querySelector('a');
      assert.equal(a.getAttribute('href'),expected);
      const click=new w.MouseEvent('click',{bubbles:true,cancelable:true,button:0});a.dispatchEvent(click);
      assert.equal(count,expected.startsWith('/en/')?1:0);
    }finally{dom.window.close();}
  }
  const dom=new JSDOM(localizeCityPage(shell('en'),plan.cities[0],{lang:'en'}),{url:origin+'/en/akce/praha/',referrer:origin+'/en/'});
  try{installCityOverviewBack(dom.window.document);assert.equal(dom.window.document.querySelector('[data-city-overview-back]').getAttribute('href'),'/en/#city-catalogue-title');}
  finally{dom.window.close();}
});

test('preview-only city links open the same approved detail directly in the requested language; seller links stay untouched',()=>{
 const city=plan.cities[0];
 for(const lang of CITY_LANGS){
  const dom=new JSDOM(localizeCityPage(shell(lang),city,{lang,approvedDetails:plan.approvedDetails,additionalDetails:plan.additionalDetails.get(city.slug)||[],detailTranslations:true}));
  try{
   const d=dom.window.document,links=[...d.querySelectorAll('[data-city-category] .detail-text-link')];
   assert.equal(links[0].getAttribute('href'),(lang==='cs'?'':'/'+lang)+detail);
   if(lang!=='cs'){assert.equal(links[0].textContent,cityLocaleCopy(lang,city.slug).localizedDetail);assert.match(links[0].getAttribute('aria-label'),new RegExp('^'+cityLocaleCopy(lang,city.slug).localizedDetail));}
   assert.equal(links[1].getAttribute('href'),event.tickets);
   assert.equal(d.querySelector('[data-city-additional-events] a').getAttribute('href'),(lang==='cs'?'':'/'+lang)+other);
  }finally{dom.window.close();}
 }
});

test('all six localized city pages retain compact uncropped event card styling',()=>{
 for(const lang of CITY_LANGS){
  const dom=new JSDOM(localizeCityPage(shell(lang),plan.cities[0],{lang,approvedDetails:plan.approvedDetails,detailTranslations:true}));
  try{
   const d=dom.window.document,css=d.querySelector('[data-city-visuals]').textContent;
   assert.match(css,/\.detail-main \[data-city-events\] \.city-event-card\{display:grid;grid-template-columns:96px/);
   assert.match(css,/\[data-city-events\] \.city-event-thumbnail img\{[^}]*object-fit:contain/);
   assert.equal(d.querySelectorAll('.detail-main [data-city-events] .city-event-card').length,2);
  }finally{dom.window.close();}
 }
});


import {resolveCityTitle} from '../shared/translations/city-title-localization.js';
import {createCityTitleBundle,readCityTitleBundle} from '../shared/translations/city-title-bundle.js';
test('title dictionary translates only exact generic concert terms and delimited suffixes, preserving names and Czech baseline',()=>{
 const source={provider:'smsticket',category:'concert',original:'Pokáč – akustický koncert',native:{}};
 assert.equal(resolveCityTitle(source,'en').title,'Pokáč – Acoustic Concert');
 assert.equal(resolveCityTitle(source,'de').title,'Pokáč – Akustikkonzert');
 assert.equal(resolveCityTitle(source,'cs').title,source.original);
 for(const original of ['Scorpions – Coming Home Tour','Céline Dion','Tosca','Ples upírů','Akustický koncert s Pokáčem','Vánoční koncert 2027','<script>']){
  assert.equal(resolveCityTitle({...source,original},'en').title,original);
 }
 assert.equal(resolveCityTitle({...source,category:'sport'},'en').title,source.original);
 assert.equal(resolveCityTitle({...source,provider:'ticketmaster',native:{en:'Wrong'}},'en').title,'Pokáč – Acoustic Concert');
 assert.equal(resolveCityTitle({...source,provider:'colosseumticket',native:{sk:'Pokáč – akustické vystúpenie'}},'sk').title,'Pokáč – akustické vystúpenie');
});
test('preview city card and additional detail use localized display name only; preserve original and commercial links',()=>{
 const original='Pokáč – akustický koncert',sample={...event,title:original};
 const city={...plan.cities[0],items:[sample]};
 const source={id:event.id,slug:detail.split('/')[2],provider:'smsticket',category:'concert',original,native:{}};
 const titleSources=new Map([[source.slug,source]]);
 for(const lang of CITY_LANGS){
  const dom=new JSDOM(localizeCityPage(shell(lang),city,{lang,approvedDetails:plan.approvedDetails,detailTranslations:true,titleSources}));
  try{
   const d=dom.window.document,title=resolveCityTitle(source,lang),card=d.querySelector('[data-city-category]');
   assert.equal(card.querySelector('h3').textContent,title.title);
   assert.equal(card.querySelector('.detail-text-link').getAttribute('href'),(lang==='cs'?'':'/'+lang)+detail);
   assert.equal(card.querySelector('[data-original-title]')?.textContent,title.kind==='original'?undefined:title.label+': '+original);
   assert.equal(card.querySelector('time').dateTime,event.startDate);
  }finally{dom.window.close();}
 }
 const legacy=new JSDOM(localizeCityPage(shell('en'),city,{lang:'en',approvedDetails:plan.approvedDetails,titleSources}));
 try{assert.equal(legacy.window.document.querySelector('.city-event-card h3').textContent,original);}finally{legacy.window.close();}
});
test('title bundle rejects incorrect deploy or changed occurrence snapshot',()=>{
 const snapshot={records:[]},deployId='synthetic-deploy-0001';
 const {bundle,inventory}=createCityTitleBundle({manifest:{entries:[]},snapshot,deployId,now,feeds:{smsticket:{events:[{id:'a',partner:'smsticket',title:{cs:'A',en:'A'}}]},colosseumticket:{events:[{id:'b',partner:'colosseumticket',title:{cs:'B',sk:'C'}}]}}});
 assert.equal(inventory.smsticket.identicalMultiKeyRows,1);
 assert.equal(inventory.colosseumticket.distinctVariantRows,1);
 assert.equal(readCityTitleBundle(bundle,{snapshot,deployId}).size,0);
 assert.throws(()=>readCityTitleBundle(bundle,{snapshot,deployId:'different-deploy-0002'}),/Invalid title bundle/);
 assert.throws(()=>readCityTitleBundle(bundle,{snapshot:{records:[],changed:true},deployId}),/Invalid title bundle/);
});
