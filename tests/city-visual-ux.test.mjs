import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { CITY_PHOTOS,cityPhotoUrls,eventThumbnail,cityBackLink,installCityOverviewBack,installCityBack,installCityReturn,installThumbnailFallback } from '../shared/event-details/city-visuals.js';
import { CITIES,ROOT,cityNavigation,renderCityPage,renderCityDetail } from '../scripts/build-city-catalog-preview.mjs';
const now=new Date('2026-12-15T12:00:00Z');
const shell='<!doctype html><html lang="cs"><head><!--AJSEE_EVENT_HEAD--></head><body><!--AJSEE_EVENT_BODY--></body></html>';
const item={id:'smsticket-visual',provider:'smsticket',slug:'tip-0123456789abcdef0123',city:'praha',country:'CZ',actualCity:'Praha',venue:'Sál',title:'Koncert',category:'concert',date:'2027-01-10',time:'19:00',startDate:'2027-01-10T19:00:00+01:00',observedAt:now.toISOString(),expiresAt:+now+86400000,tickets:'https://www.smsticket.cz/event?a_box=test',price:null,artwork:'https://www.smsticket.cz/cdn/events/a.jpg'};
const cities=CITIES.map(c=>({...c,items:c.slug==='praha'?[item]:[],counts:{concert:c.slug==='praha'?1:0,stage:0,sport:0},sources:{}}));
test('six credited distinct city photographs appear in three-column desktop grid and in city hero',()=>{
  const dom=new JSDOM(cityNavigation(cities));
  try{
    const d=dom.window.document;
    assert.equal(d.querySelectorAll('.city-card-grid .city-card').length,6);
    assert.equal(d.querySelectorAll('.city-card .city-photo img').length,6);
    assert.match(d.querySelector('[data-city-visuals]').textContent,/min-width:1024px[^}]+repeat\(3,minmax\(0,1fr\)\)/);
    assert.equal(new Set([...d.querySelectorAll('.city-photo img')].map(img=>img.src)).size,6);
    for(const c of cities){
      const p=CITY_PHOTOS[c.slug],u=cityPhotoUrls(p);
      const hero=new JSDOM(renderCityPage(shell,c));
      try{
        const h=hero.window.document.querySelector('.city-photo--hero');
        assert.equal(h.querySelector('img').getAttribute('src'),u.large);
        assert.equal(h.querySelector('img').getAttribute('alt'),p.alt);
        assert.equal(h.querySelector('figcaption a').href,u.source);
        assert.equal(h.querySelector('figcaption a:nth-of-type(2)').href,u.license);
      }finally{hero.window.close();}
    }
  }finally{dom.window.close();}
});
test('small artwork thumbnails use the approved original, reserve space, preserve the complete image and safely fall back',()=>{
  const dom=new JSDOM(renderCityPage(shell,cities[0]));
  try{
    const img=dom.window.document.querySelector('[data-city-thumbnail-original]');
    assert.equal(img.getAttribute('src'),item.artwork);
    assert.equal(img.loading??img.getAttribute('loading'),'lazy');
    assert.equal(img.getAttribute('width'),'160');assert.equal(img.getAttribute('height'),'120');
    const css=dom.window.document.querySelector('[data-city-visuals]').textContent;
    assert.match(css,/\[data-city-events\] \.city-event-thumbnail img\{[^}]*object-fit:contain/);
    assert.match(css,/\[data-city-events\] \.city-event-thumbnail\{[^}]*background:var\(--detail-soft,#eef4f1\)/);
    const fill=img.parentElement.querySelector('[data-city-thumbnail-fill]');
    assert.equal(fill.getAttribute('src'),item.artwork);assert.equal(fill.getAttribute('aria-hidden'),'true');
    assert.match(eventThumbnail({...item,provider:'smsticket',artwork:'https://www.smsticket.cz/cdn/events/a.jpg',artworkLarge:'https://www.smsticket.cz/cdn/events/b.jpg'}),/srcset="[^"]*a\.jpg 242w, [^"]*b\.jpg 1200w"/);
    assert.ok(!eventThumbnail({...item,artworkLarge:'https://evil.test/b.jpg'}).includes('evil.test'));
    Object.defineProperty(img,'naturalWidth',{value:1200,configurable:true});Object.defineProperty(img,'naturalHeight',{value:540,configurable:true});
    installThumbnailFallback(dom.window.document);
    img.dispatchEvent(new dom.window.Event('load'));assert.ok(img.hasAttribute('data-city-thumbnail-wide'));
    img.dispatchEvent(new dom.window.Event('error'));
    assert.equal(img.getAttribute('src'),'/images/fallbacks/concert0.jpg');assert.equal(fill.isConnected,false);
    assert.ok(!eventThumbnail({...item,artwork:'https://evil.test/image.jpg'}).includes('evil.test'));
  }finally{dom.window.close();}
});
test('actual detail preserves original artwork and has native city return before heading, no black background',()=>{
  const material={description:'Koncert v Praze',partnerContent:{description:'Původní popis',language:'cs',image:item.artwork},eligible:true};
  const dom=new JSDOM(renderCityDetail(shell,item,cities[0],now,material));
  try{
    const d=dom.window.document;
    const back=d.querySelector('[data-city-back]');
    assert.equal(back.getAttribute('href'),ROOT+'praha/');
    assert.ok(back.compareDocumentPosition(d.querySelector('h1'))&dom.window.Node.DOCUMENT_POSITION_FOLLOWING);
    assert.equal(d.querySelector('[data-city-artwork] img').getAttribute('src'),item.artwork);
    assert.match(d.querySelector('[data-city-detail-visuals]').textContent,/background:#e8efee/);
    assert.match(d.querySelector('[data-city-detail-visuals]').textContent,/object-fit:contain/);
    assert.equal(d.querySelector('meta[name=robots]').content,'noindex, nofollow');
    assert.match(cityBackLink('praha'),/href="\/akce\/praha\/"/);
    assert.equal(cityBackLink('https://evil.test'),'');
  }finally{dom.window.close();}
});
test('return history is used only for matching same-origin city and stored selected detail',()=>{
  const origin='https://preview.example.test',city=ROOT+'praha/',detail=ROOT+'detail/'+item.slug+'/';
  for(const [ref,matching] of [[origin+city,true],['https://external.test'+city,false],[origin+ROOT+'brno/',false]]){
    const dom=new JSDOM(cityBackLink('praha',{preview:true}),{url:origin+detail,referrer:ref});
    try{
      const w=dom.window;let count=0;w.history.back=()=>count++;w.history.pushState({},'',origin+detail);
      w.sessionStorage.setItem('ajsee-city-return:'+city,JSON.stringify({target:detail}));
      installCityBack(w.document);
      const click=new w.MouseEvent('click',{bubbles:true,cancelable:true,button:0});
      w.document.querySelector('a').dispatchEvent(click);
      assert.equal(count,matching?1:0);assert.equal(click.defaultPrevented,matching);
    }finally{dom.window.close();}
  }
});
test('city return restores saved category and scroll for matching detail, not unrelated navigation',()=>{
  const origin='https://preview.example.test',city=ROOT+'praha/',detail=ROOT+'detail/'+item.slug+'/';
  const markup=renderCityPage(shell,cities[0]);
  const dom=new JSDOM(markup,{url:origin+city,referrer:origin+detail});
  try{
    const w=dom.window,d=w.document;let scroll=-1;w.scrollTo=(x,y)=>{scroll=y;};w.requestAnimationFrame=fn=>{fn();return 1;};
    const key='ajsee-city-return:'+city;
    w.sessionStorage.setItem(key,JSON.stringify({target:detail,category:'concert',scroll:350,card:'city-event-'+item.slug}));
    installCityReturn(d);
    assert.equal(d.querySelector('[data-city-filter]:checked').value,'concert');
    assert.equal(scroll,350);assert.equal(w.sessionStorage.getItem(key),null);
  }finally{dom.window.close();}
});

test('all six city photos, names and CTAs are native links to the same city in both contexts, with separate credits',()=>{
  for(const publicRoutes of [false,true]){
    const dom=new JSDOM(cityNavigation(cities,{publicRoutes}));
    try{
      const cards=[...dom.window.document.querySelectorAll('.city-card-grid .city-card')];
      assert.equal(cards.length,6);
      for(const [i,card] of cards.entries()){
        const city=cities[i],href=(publicRoutes?'/akce/':ROOT)+city.slug+'/';
        for(const selector of ['.city-photo-link','.city-name-link','.city-action']){
          const a=card.querySelector(selector);
          assert.equal(a.tagName,'A');
          assert.equal(a.getAttribute('href'),href);
          assert.equal(a.getAttribute('target'),null);
        }
        assert.ok(card.querySelector('.city-photo-link img'));
        assert.ok(card.querySelector('.city-photo-link').getAttribute('aria-label').includes(city.name));
        assert.equal(card.querySelector('.city-name-link').textContent,city.name);
        assert.equal(card.querySelector('.city-photo-link a'),null);
        assert.equal(card.querySelector('figcaption a').href,cityPhotoUrls(CITY_PHOTOS[city.slug]).source);
        assert.equal(card.querySelector('figcaption a:nth-of-type(2)').href,cityPhotoUrls(CITY_PHOTOS[city.slug]).license);
      }
    }finally{dom.window.close();}
  }
});
test('Ostrava and Plzen heroes preserve the approved source aspect ratio while four other heroes and all thumbnails remain unchanged',()=>{
  for(const city of cities){
    const dom=new JSDOM(renderCityPage(shell,city));
    const nav=new JSDOM(cityNavigation([city]));
    try{
      const d=dom.window.document,hero=d.querySelector('.city-photo--hero'),img=hero.querySelector('img');
      const full=['ostrava','plzen'].includes(city.slug);
      assert.equal(hero.classList.contains('city-photo--full'),full);
      assert.equal(img.getAttribute('src'),cityPhotoUrls(CITY_PHOTOS[city.slug]).large);
      assert.equal(img.getAttribute('width'),'960');
      assert.equal(Number(img.getAttribute('height')),city.slug==='ostrava'?626:city.slug==='plzen'?540:400);
      assert.equal(hero.querySelector('figcaption').textContent.includes('výřez'),!full);
      assert.match(d.querySelector('[data-city-visuals]').textContent,/\.city-photo--hero\.city-photo--full img\{aspect-ratio:auto;max-height:none;height:auto;object-fit:contain/);
      const thumb=nav.window.document.querySelector('.city-photo');
      assert.equal(thumb.classList.contains('city-photo--full'),false);
      assert.equal(thumb.querySelector('img').getAttribute('height'),'540');
    }finally{dom.window.close();nav.window.close();}
  }
});

test('all six city pages have a visible native overview return before H1 in preview and public routes',()=>{
  for(const city of cities)for(const publicRoutes of [false,true]){
    const dom=new JSDOM(renderCityPage(shell,city,{publicRoutes}));
    try{
      const d=dom.window.document;
      const back=d.querySelector('[data-city-overview-back]');
      assert.equal(d.querySelectorAll('[data-city-overview-back]').length,1);
      assert.equal(back.tagName,'A');
      assert.equal(back.getAttribute('href'),publicRoutes?'/events#city-catalogue-title':ROOT);
      assert.equal(back.getAttribute('target'),null);
      assert.match(back.textContent,/Zpět na přehled měst/);
      assert.ok(back.compareDocumentPosition(d.querySelector('h1'))&dom.window.Node.DOCUMENT_POSITION_FOLLOWING);
      assert.equal(back.hidden,false);
      assert.equal(back.closest('[hidden],.detail-breadcrumbs'),null);
      assert.match(d.querySelector('[data-city-visuals]').textContent,/\.detail-main \.city-back\{display:inline-flex/);
      assert.equal(d.querySelector('[data-city-back]'),null);
    }finally{dom.window.close();}
  }
});


test('mobile overview bar is sticky below the header, with one native return link across all city pages',()=>{
  for(const city of cities)for(const publicRoutes of [false,true]){
    const dom=new JSDOM(renderCityPage(shell,city,{publicRoutes}));
    try{
      const d=dom.window.document,bar=d.querySelector('[data-city-overview-bar]');
      assert.equal(d.querySelectorAll('[data-city-overview-bar]').length,1);
      assert.equal(bar.querySelectorAll('a[data-city-overview-back]').length,1);
      assert.equal(bar.parentElement.className,'detail-container');
      assert.ok(bar.compareDocumentPosition(d.querySelector('[data-city-events]'))&dom.window.Node.DOCUMENT_POSITION_FOLLOWING);
      assert.match(d.querySelector('[data-city-visuals]').textContent,/@media\(max-width:760px\)\{\.detail-main \[data-city-overview-bar\]\{position:sticky;top:var\(--city-header-height/);
      assert.match(d.querySelector('[data-city-visuals]').textContent,/scroll-margin-top:calc\(var\(--city-header-height/);
      assert.ok(d.querySelector('script').textContent.includes('installCityOverviewBack'));
    }finally{dom.window.close();}
  }
});
test('city overview return targets the exact originating homepage only; direct or untrusted visits keep the native Events fallback',()=>{
  const origin='https://preview.example.test';
  const fallback='/events#city-catalogue-title';
  const cases=[...['/','/en/','/de/','/sk/','/pl/','/hu/'].map(path=>[origin+path,path+'#city-catalogue-title']),
    [origin+'/events',fallback],[origin+'/akce/brno/',fallback],[origin+'/unknown/',fallback],['https://external.test/en/',fallback],['',fallback]];
  for(const [referrer,expected] of cases){
    const dom=new JSDOM(renderCityPage(shell,cities[0],{publicRoutes:true}),{url:origin+'/akce/praha/',...(referrer?{referrer}:{})});
    try{
      const d=dom.window.document;
      const header=d.createElement('header');header.className='site-header';d.body.prepend(header);
      header.getBoundingClientRect=()=>({height:81.4});
      const bar=d.querySelector('[data-city-overview-bar]');bar.getBoundingClientRect=()=>({height:60});
      installCityOverviewBack(d);
      assert.equal(bar.querySelector('a').getAttribute('href'),expected);
      assert.equal(d.querySelector('.detail-main').style.getPropertyValue('--city-header-height'),'82px');
      assert.equal(d.querySelector('.detail-main').style.getPropertyValue('--city-overview-height'),'60px');
    }finally{dom.window.close();}
  }
  const dom=new JSDOM(renderCityPage(shell,cities[0]),{url:origin+ROOT+'praha/',referrer:origin+'/'});
  try{installCityOverviewBack(dom.window.document);assert.equal(dom.window.document.querySelector('[data-city-overview-back]').getAttribute('href'),ROOT);}
  finally{dom.window.close();}
});

test('city event card layout outranks generic event-related flex cards at every breakpoint and retains hidden state',()=>{
 const dom=new JSDOM(renderCityPage(shell,cities[0]));
 try{
  const d=dom.window.document,card=d.querySelector('.city-event-card'),css=d.querySelector('[data-city-visuals]').textContent;
  assert.ok(card.matches('.detail-main [data-city-events] .city-event-card'));
  // Three class/attribute selectors beat the generic body:is([data-page]) .detail-related-card (two plus body).
  const selector='\\.detail-main \\[data-city-events\\] \\.city-event-card';
  assert.match(css,new RegExp(selector+'\\{display:flex;flex-direction:column'));
  assert.match(css,/@media\(min-width:1000px\)\{\.detail-main \[data-city-events\] \.detail-related-grid\{grid-template-columns:repeat\(3/);
  assert.match(css,new RegExp(selector+'\\[hidden\\]\\{display:none\\}'));
  assert.equal(card.querySelectorAll('.city-event-thumbnail img:not([data-city-thumbnail-fill])').length,1);
  assert.equal(card.querySelectorAll('.city-event-card-copy').length,1);
 }finally{dom.window.close();}
});
