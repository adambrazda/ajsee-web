import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,writeFile,readFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { CITIES,renderCityPage } from '../scripts/build-city-catalog-preview.mjs';
import { validateCityPublication,prepareCityPublication,writeCityPublication,verifyCityPublication } from '../scripts/build-city-publication.mjs';
import committed from '../content/city-catalog-publication.json' with {type:'json'};
import detailGate from '../content/catalog-publication.json' with {type:'json'};
import contentPolicy from '../content/city-partner-content-policy.json' with {type:'json'};
import { automaticCityEnabled } from '../shared/city-automatic-manifest.js';
const now=new Date('2026-12-14T22:00:00Z'),stamp=now.toISOString();
const config={version:1,enabled:true,providers:Object.fromEntries(['smsticket','colosseumticket','ticketmaster'].map(p=>[p,{factualListingsConfirmed:true,rightsRef:'TEST-ONLY',approvedAt:stamp}]))};
const shell='<!doctype html><html lang="cs"><head><!--AJSEE_EVENT_HEAD--></head><body><!--AJSEE_EVENT_BODY--></body></html>';
const disabledCity={version:1,enabled:false,providers:{}};
const manifest={version:1,enabled:false,entries:[]},snapshot={version:1,records:[]};
function feeds(){
  const events=CITIES.map(c=>({id:'smsticket-'+c.slug,partner:'smsticket',title:{cs:'Koncert '+c.name},date:'2027-01-10',time:'19:00',datetime:'2027-01-10T19:00:00',
    location:{city:c.name,country:c.country},venue:{name:'Sál',city:c.name},image:'https://example.test/a.jpg',tickets:'https://www.smsticket.cz/event?a_box=test',categories:['Hudba'],category:'music'}));
  return {smsticket:{events,count:events.length,syncedAt:stamp,lastSyncAttemptAt:stamp,lastSyncStatus:'ok'},
    colosseumticket:{events:[{id:'unused',partner:'colosseumticket'}],count:1,generatedAt:stamp,markets:Object.fromEntries(['CZ','SK'].map(country=>[country,{market:country,sourceUrl:'https://example.test',count:1,generatedAt:stamp}]))},
    ticketmaster:{events:[],count:0,coverage:Object.fromEntries(CITIES.map(c=>[c.slug,{state:'ok',observedAt:stamp}]))}};
}
test('city publication is disabled by default and cannot infer rights or activate on stale sources',()=>{
  validateCityPublication(committed);
  assert.deepEqual(prepareCityPublication(disabledCity,null,null,null,now).cities,[]);
  assert.throws(()=>validateCityPublication({...config,providers:{}},now));
  const stale=feeds();stale.ticketmaster.coverage.praha.observedAt='2026-12-13T10:00:00Z';
  assert.throws(()=>prepareCityPublication(config,stale,manifest,snapshot,now),/source unavailable/);
});
test('public city renderer uses native seller links rather than pretend detail URLs and has Czech canonical only',()=>{
  const plan=prepareCityPublication(config,feeds(),manifest,snapshot,now);
  const dom=new JSDOM(renderCityPage(shell,plan.cities[0],{publicRoutes:true,approvedDetails:plan.approvedDetails}));
  try{
    const doc=dom.window.document;
    assert.equal(doc.querySelector('link[rel=canonical]').href,'https://ajsee.cz/akce/praha/');
    assert.equal(doc.querySelector('meta[name=robots]'),null);
    assert.equal(doc.querySelectorAll('link[hreflang]').length,0);
    assert.equal(doc.querySelector('[data-city-category] .detail-text-link').getAttribute('href'),'https://www.smsticket.cz/event?a_box=test');
    assert.match(doc.querySelector('[data-city-category] .detail-text-link').rel,/sponsored/);
    assert.ok(!doc.body.textContent.includes('Testovací výběr'));
    assert.ok(!doc.body.textContent.includes('Výběr nadcházejících akcí z partnerské nabídky'));
    assert.equal(doc.querySelector('[data-city-events] h2'),null);
    assert.equal(doc.querySelector('[data-city-events]').getAttribute('aria-label'),'Výběr událostí od zítřka');
    const back=doc.querySelector('a[data-city-overview-back]');
    assert.ok(back, 'Public city page must expose a native overview return link');
    assert.equal(back.getAttribute('href'),'/events#city-catalogue-title');
    assert.match(back.textContent,/Zpět na přehled měst/);
  }finally{dom.window.close();}
});
test('enabled city publication writes actual city URLs and verifies sitemap and native links in an isolated output directory',async()=>{
  const dist=await mkdtemp(join(tmpdir(),'ajsee-city-publication-'));
  try{
    await mkdir(join(dist,'events'));

    for(const lang of ['cs','en','de','sk','pl','hu']){
      const dir=lang==='cs'?dist:join(dist,lang);
      await mkdir(dir,{recursive:true});
      await writeFile(join(dir,'index.html'),'<html lang="'+lang+'"><head><title>Home</title></head><body><main><section class="home-partners--tickets"><h2>Partners</h2></section><section id="existing">Existing content</section></main></body></html>');
    }

    const events='<html><body><main><section data-event-landings><h2>Akce podle města a žánru</h2><a href="/akce/koncerty-praha/">Koncerty</a></section></main></body></html>';
    for(const file of ['events.html','events/index.html'])await writeFile(join(dist,file),events);
    const xml=urls=>'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+urls.map(u=>'<url><loc>'+u+'</loc></url>').join('')+'</urlset>';
    const legacy=['koncerty-praha','divadlo-brno','sport-praha'].map(slug=>'https://ajsee.cz/akce/'+slug+'/');
    await writeFile(join(dist,'sitemap.xml'),xml(['https://ajsee.cz/events',...legacy]));
    await writeCityPublication(dist,shell,prepareCityPublication(disabledCity,null,null,null,now));
    assert.equal((await verifyCityPublication(dist,disabledCity)).indexedCities,0);
    await writeCityPublication(dist,shell,prepareCityPublication(config,feeds(),manifest,snapshot,now));
    await assert.rejects(verifyCityPublication(dist,config),/sitemap permission mismatch/);
    await writeFile(join(dist,'sitemap.xml'),xml(['https://ajsee.cz/events',...legacy,...CITIES.map(c=>'https://ajsee.cz/akce/'+c.slug+'/')]));
    assert.equal((await verifyCityPublication(dist,config)).indexedCities,6);
    const html=await readFile(join(dist,'events.html'),'utf8');
    assert.ok(!html.includes('/akce/koncerty-praha/'), 'Legacy thematic navigation must leave Events');
    for(const file of ['events.html','events/index.html']){
      const output=new JSDOM(await readFile(join(dist,file),'utf8'));
      try{
        assert.equal(output.window.document.querySelector('[data-event-landings]'),null);
        assert.equal(output.window.document.querySelectorAll('#city-catalogue-title').length,1,'The return fragment must resolve to the actual city overview');
      }finally{output.window.close();}
    }
    for(const lang of ['cs','en','de','sk','pl','hu']){
      const file=join(dist,lang==='cs'?'index.html':lang+'/index.html');
      const home=new JSDOM(await readFile(file,'utf8'));
      try{
        const doc=home.window.document,section=doc.querySelector('[data-city-catalogue]');
        assert.equal(doc.querySelector('.home-partners--tickets').nextElementSibling,section);
        assert.equal(section.nextElementSibling.id,'existing');
        assert.equal(doc.querySelector('title').textContent,'Home');
        assert.equal(section.querySelectorAll('.city-card').length,6);
        if(lang!=='cs')assert.notEqual(section.querySelector('h2').textContent,'Kam vyrazíte za zážitky?');
        assert.equal(section.querySelector('.city-action').getAttribute('href'),'/akce/praha/');
        assert.equal(section.querySelector('.city-action').hreflang,'cs');
      }finally{home.window.close();}
    }
    const homeFile=join(dist,'en','index.html'),original=await readFile(homeFile,'utf8');
    await writeFile(homeFile,original.replace('href="/akce/praha/"','href="/en/akce/praha/"'));
    await assert.rejects(verifyCityPublication(dist,config),/Invalid homepage city link/);
    await writeFile(homeFile,original);
    await assert.rejects(verifyCityPublication(dist,disabledCity),/sitemap permission mismatch/);
  }finally{await rm(dist,{recursive:true,force:true});}
});

test('committed city activation is atomic: all three gates disabled or all three explicitly enabled',()=>{
  const flags=[committed.enabled,detailGate.enabled,contentPolicy.productionEnabled];
  assert.ok(flags.every(x=>x===false)||flags.every(x=>x===true),'Partial city activation is forbidden');
  if(flags[0]){
    assert.equal(automaticCityEnabled(detailGate,contentPolicy),true);
    assert.equal(detailGate.entries.length,0);
    for(const p of ['smsticket','colosseumticket','ticketmaster']){
      assert.equal(committed.providers[p].factualListingsConfirmed,true);
      assert.doesNotMatch(committed.providers[p].rightsRef,/^(?:test|rehearsal)/i);
    }
  }
});


test('fresh same-day-only city has a genuine empty curated selection without failing publication',()=>{
  const input=feeds();
  Object.assign(input.smsticket.events[0],{date:'2026-12-14',time:'23:30',datetime:'2026-12-14T23:30:00'});
  const plan=prepareCityPublication(config,input,manifest,snapshot,now),city=plan.cities[0];
  assert.equal(city.items.length,0);
  assert.equal(city.inventory.length,1);
  const dom=new JSDOM(renderCityPage(shell,city,{publicRoutes:true,approvedDetails:plan.approvedDetails}));
  try{
    assert.equal(dom.window.document.querySelectorAll('[data-city-category]').length,0);
    assert.equal(dom.window.document.querySelector('[data-city-empty]').hidden,false);
    assert.ok(dom.window.document.querySelector('[data-landing-catalogue]'));
  }finally{dom.window.close();}
});
