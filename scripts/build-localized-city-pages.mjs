import { resolveCityTitle } from '../shared/translations/city-title-localization.js';
// Localized city guides share exactly one curated plan. Event details retain
// their approved Czech routes until the partner-content localization project.
import { readFile,mkdir,writeFile,access } from 'node:fs/promises';
import { join,dirname } from 'node:path';
import { JSDOM } from 'jsdom';
import { installCityOverviewLanguage } from '../shared/city-overview-i18n.js';
import { ORIGIN } from '../shared/event-details/state.js';
import { CITIES,renderCityPage } from './build-city-catalog-preview.mjs';
import { dateText } from './event-detail-pilot.mjs';
import { CITY_LANGS,CITY_LANGUAGE_NAMES,cityLocalePath,cityEventsPath,cityLocaleCopy } from './city-locale-copy.mjs';

const cityFile=(dist,slug,lang)=>join(dist,cityLocalePath(slug,lang).slice(1),'index.html');
const labels=['all','concert','stage','sport'];
const seller={smsticket:'Ticket.cz',colosseumticket:'Colosseum Ticket',ticketmaster:'Ticketmaster'};
const set=(doc,selector,value)=>{const node=doc.querySelector(selector);if(!node)throw Error('Missing localized city element: '+selector);node.textContent=value;};
function addLanguageLinks(doc,slug,lang){
  for(const language of [...CITY_LANGS,'x-default']){
    const link=doc.createElement('link');
    link.rel='alternate';link.hreflang=language;link.href=ORIGIN+cityLocalePath(slug,language==='x-default'?'cs':language);
    doc.head.append(link);
  }
  addHeaderLanguages(doc,{lang,label:lang==='cs'?'Jazyk':cityLocaleCopy(lang,slug).languages,path:language=>cityLocalePath(slug,language)});
  verifyCityHeaderLanguages(doc,slug,lang);
}
export function addHeaderLanguages(doc,{lang,label,path}){
  // Match the existing site header: desktop dropdown and mobile drawer.
  // Native links reload the selected city in its actual language, rather than
  // asking a shared runtime to translate already server-rendered event cards.
  const header=doc.querySelector('.site-header .header-inner'),mobile=header?.querySelector('.main-nav');
  if(!header||!mobile||header.querySelector('.language-switcher'))throw Error('Missing or duplicate city header language anchor');
  const flags={cs:'cz',en:'gb',de:'de',sk:'sk',pl:'pl',hu:'hu'};
  function flag(language){
    const img=doc.createElement('img');img.src='/images/flags/'+flags[language]+'.svg';img.alt='';img.width=22;img.height=16;
    return img;
  }
  for(const [context,parent] of [['desktop',header],['mobile',mobile]]){
    const wrapper=doc.createElement('div');wrapper.className='language-switcher '+context+'-switcher';
    wrapper.setAttribute('data-city-language-switcher',context);
    const details=doc.createElement('details');details.className='lang-dropdown';
    const summary=doc.createElement('summary');summary.className='lang-current';summary.setAttribute('aria-label',label+': '+CITY_LANGUAGE_NAMES[lang]);
    const image=flag(lang);image.className='lang-current-flag';
    const name=doc.createElement('span');name.className='lang-current-label';name.lang=lang;name.textContent=CITY_LANGUAGE_NAMES[lang];
    const caret=doc.createElement('span');caret.className='lang-caret';caret.setAttribute('aria-hidden','true');caret.textContent='▾';
    summary.append(image,name,caret);
    const menu=doc.createElement('div');menu.className='lang-menu';
    for(const language of CITY_LANGS){
      const a=doc.createElement('a');a.className='lang-btn';a.dataset.lang=language;
      a.setAttribute('href',path(language));a.lang=language;a.hreflang=language;
      if(language===lang){a.setAttribute('aria-current','page');a.classList.add('is-active');}
      a.append(flag(language),doc.createTextNode(' '+CITY_LANGUAGE_NAMES[language]));
      menu.append(a);
    }
    details.append(summary,menu);wrapper.append(details);parent.append(wrapper);
  }
}
export function verifyCityHeaderLanguages(doc,slug,lang){
  if(doc.querySelectorAll('[data-city-language-switcher]').length!==2||doc.querySelector('.city-language-nav'))throw Error('Invalid city header switcher count');
  for(const [context,selector] of [['desktop','.site-header .header-inner > .desktop-switcher'],['mobile','.site-header .main-nav > .mobile-switcher']]){
    const wrapper=doc.querySelector(selector);
    const details=wrapper?.querySelector('details.lang-dropdown'),summary=details?.querySelector('summary');
    const links=[...(details?.querySelectorAll('a.lang-btn')||[])];
    if(!wrapper||wrapper.dataset.cityLanguageSwitcher!==context||!summary||details.open||
       summary.querySelector('.lang-current-label')?.textContent!==CITY_LANGUAGE_NAMES[lang]||
       summary.querySelector('img')?.getAttribute('alt')!==''||links.length!==CITY_LANGS.length||
       links.filter(a=>a.hasAttribute('aria-current')).length!==1)throw Error('Invalid city language switcher '+context);
    for(const [i,a] of links.entries()){
      const language=CITY_LANGS[i];
      if(a.getAttribute('href')!==cityLocalePath(slug,language)||a.hreflang!==language||a.lang!==language||a.dataset.lang!==language||
         a.textContent.trim()!==CITY_LANGUAGE_NAMES[language]||a.hasAttribute('aria-current')!==(language===lang)||a.hasAttribute('target'))throw Error('Invalid city language navigation '+context);
    }
  }
}
const cityDetailHref=/^\/udalosti\/akce-[a-f0-9]{24}\/$/;
const localizedDetailHref=(href,lang)=>lang!=='cs'&&cityDetailHref.test(href)?'/'+lang+href:href;
const sourceForHref=(href,sources)=>cityDetailHref.test(href)?sources.get(href.split('/')[2]):undefined;
function applyTitle(doc,heading,source,original,lang){
 if(!source||source.original!==original)return original;
 const title=resolveCityTitle(source,lang);
 if(title.kind==='original')return original;
 const target=heading.querySelector('a')||heading;
 target.textContent=title.title;
 const note=doc.createElement('span');note.className='city-original-title';note.dataset.originalTitle='1';
 note.textContent=title.label+': '+title.original;heading.after(note);
 return title.title;
}
// The original renderer remains the source of the city HTML. Callers may
// localize a single inert document without creating another browser window.
export function localizableCityHtml(shell,city,{approvedDetails=new Map(),additionalDetails=[]}){
  return renderCityPage(shell,city,{publicRoutes:true,approvedDetails,additionalDetails});
}
export function localizeCityDocument(doc,city,{lang,additionalDetails=[],detailTranslations=false,titleSources=new Map()}){
    if(doc.documentElement.lang!==lang)throw Error('Wrong localized city shell '+lang);
    if(lang!=='cs'){
      const t=cityLocaleCopy(lang,city.slug),place=t.place;
      const canonical=ORIGIN+cityLocalePath(city.slug,lang);
      doc.title=t.title(place)+' | AJSEE';
      doc.querySelector('link[rel=canonical]').href=canonical;
      doc.querySelector('meta[name=description]').content=t.description(place);
      doc.querySelector('meta[property="og:title"]').content=doc.title;
      doc.querySelector('meta[property="og:description"]').content=t.description(place);
      doc.querySelector('meta[property="og:url"]').content=canonical;
      doc.querySelector('meta[property="og:locale"]').content=t.locale.replace('-','_');
      set(doc,'.skip-link',t.skip);
      set(doc,'h1',t.heading(place));
      set(doc,'[data-city-introduction]',t.introduction);
      const back=doc.querySelector('[data-city-overview-back]');
      back.lastChild.textContent=' '+t.back;
      back.setAttribute('href',cityEventsPath(lang)+'#city-catalogue-title');
      const hero=doc.querySelector('.city-photo--hero');
      hero.querySelector('img').alt=t.imageAlt;
      const caption=hero.querySelector('figcaption');
      caption.firstChild.textContent=t.photo+': ';
      if(caption.lastChild.nodeType===3)caption.lastChild.textContent=' · '+t.crop;
      const root=doc.querySelector('[data-city-events]');
      root.setAttribute('aria-label',t.selection);
      root.dataset.cityCountLabel=t.count;
      root.dataset.landingEmptyMessage=t.expired;
      set(root,'legend',t.categories);
      for(const [i,key] of labels.entries())root.querySelector('label[for="city-filter-'+key+'"]').firstChild.textContent=t.labels[i];
      set(root,'[data-city-count]',t.count+city.items.length);
      set(root,'[data-city-empty]',t.empty);
      set(root,'.detail-affiliate-note',t.affiliate);
      const full=root.querySelector('[data-landing-catalogue]');
      full.textContent=t.full(place);
      full.setAttribute('href',cityEventsPath(lang)+'?'+new URLSearchParams({city:city.name,cityCc:city.country}));
      const date=(b)=>dateText(b.startDate,lang)+(b.endDate?' – '+dateText(b.endDate,lang):'')+(b.time?' · '+b.time:'');
      for(const [i,card] of [...root.querySelectorAll('[data-city-category]')].entries()){
        const event=city.items[i],ps=card.querySelectorAll('.city-event-card-copy > p');
        ps[0].textContent=t.labels[labels.indexOf(event.category)];
        card.querySelector('time').textContent=date(event);
        ps[2].textContent=event.price?t.from+new Intl.NumberFormat(t.locale,{style:'currency',currency:event.price.currency,maximumFractionDigits:2}).format(event.price.minimum):t.unknown;
        const link=card.querySelector('.detail-text-link'),direct=link.hasAttribute('data-partner');
        const action=direct?t.tickets+' · '+seller[event.provider]:detailTranslations&&cityDetailHref.test(link.getAttribute('href'))?t.localizedDetail:t.detail;
        const title=detailTranslations&&!direct?applyTitle(doc,card.querySelector('h3'),sourceForHref(link.getAttribute('href'),titleSources),event.title,lang):event.title;
        link.textContent=action;link.setAttribute('aria-label',action+' · '+title);
        if(!direct)for(const a of card.querySelectorAll('a[href]')){const href=a.getAttribute('href');if(detailTranslations&&cityDetailHref.test(href)){a.setAttribute('href',localizedDetailHref(href,lang));a.hreflang=lang;}else a.hreflang='cs';}
      }
      const extra=doc.querySelector('[data-city-additional-events]');
      if(extra){
        set(extra,'summary',t.extra(place)+' ('+additionalDetails.length+')');
        set(extra,'p',t.extraLead);
        for(const [i,li] of [...extra.querySelectorAll('li')].entries()){
          li.querySelector('time').textContent=date(additionalDetails[i].baseline);
          const a=li.querySelector('a'),href=a.getAttribute('href');
          if(detailTranslations&&cityDetailHref.test(href)){
            const source=sourceForHref(href,titleSources),original=additionalDetails[i].baseline.title;
            if(source?.original===original){const title=resolveCityTitle(source,lang);if(title.kind!=='original'){a.textContent=title.title;const note=doc.createElement('span');note.className='city-original-title';note.dataset.originalTitle='1';note.textContent=title.label+': '+title.original;a.after(note);}}
            a.setAttribute('href',localizedDetailHref(href,lang));a.hreflang=lang;
          }else a.hreflang='cs';
        }
      }
    }
    addLanguageLinks(doc,city.slug,lang);
}
// Caller owns the DOM on success; close it on every failed transform.
// The public build keeps the original live-window path.
export function localizeCityPageDom(shell,city,options){
  const dom=new JSDOM(localizableCityHtml(shell,city,options));
  try{
    localizeCityDocument(dom.window.document,city,options);
    return dom;
  }catch(e){dom.window.close();throw e;}
}
export function localizeCityPage(shell,city,options){
  const dom=localizeCityPageDom(shell,city,options);
  try{return dom.serialize();}finally{dom.window.close();}
}
export async function writeLocalizedCityPages(dist,plan,{detailTranslations=false,titleSources=new Map()}={}){
  if(!plan.enabled)return;
  const shells=new Map(await Promise.all(CITY_LANGS.map(async lang=>[lang,await readFile(join(dist,'event-detail-assets',lang+'.txt'),'utf8')])));
  for(const city of plan.cities)for(const lang of CITY_LANGS){
    const file=cityFile(dist,city.slug,lang);
    await mkdir(dirname(file),{recursive:true});
    await writeFile(file,localizeCityPage(shells.get(lang),city,{lang,approvedDetails:plan.approvedDetails,additionalDetails:plan.additionalDetails?.get(city.slug)||[],detailTranslations,titleSources}));
  }
  // Existing homepage tiles are generated once by the shared writer. Localize
  // their destinations and reuse their exact markup on each non-Czech Events.
  for(const lang of CITY_LANGS.filter(l=>l!=='cs')){
    const home=join(dist,lang,'index.html'),dom=new JSDOM(await readFile(home,'utf8'));
    try{
      const doc=dom.window.document,section=doc.querySelector('[data-city-catalogue]');
      if(!section)throw Error('Missing homepage city catalogue '+lang);
      const lead=section.querySelector(':scope > p');
      lead.textContent=lead.textContent.split('. ')[0]+(lead.textContent.includes('. ')?'.':'');
      for(const [i,card] of [...section.querySelectorAll('.city-card')].entries()){
        const city=plan.cities[i];
        for(const a of card.querySelectorAll('.city-photo-link,.city-name-link,.city-action')){
          a.href=cityLocalePath(city.slug,lang);a.hreflang=lang;
        }
        const img=card.querySelector('img');img.alt=cityLocaleCopy(lang,city.slug).imageAlt;img.removeAttribute('lang');
      }
      await writeFile(home,dom.serialize());
      const eventsFile=join(dist,lang,'events','index.html'),events=new JSDOM(await readFile(eventsFile,'utf8'));
      try{
        const d=events.window.document;
        if(d.querySelector('[data-city-catalogue]')||!d.querySelector('main'))throw Error('Invalid localized Events anchor '+lang);
        const clone=d.importNode(section,true);clone.classList.remove('home-container','home-city-catalogue');
        d.head.append(d.importNode(doc.querySelector('[data-city-visuals]'),true));
        d.querySelector('main').append(clone);
        await writeFile(eventsFile,events.serialize());
      }finally{events.window.close();}
    }finally{dom.window.close();}
  }
  await wireLocalizedCityOverviews(dist);
}

// Derive the runtime dictionary from the already localized, native HTML.
// No second set of translations or independent city-count calculation.
export async function wireLocalizedCityOverviews(dist){
  const files=lang=>lang==='cs'?['index.html','events.html','events/index.html']:[lang+'/index.html',lang+'/events/index.html'];
  const translations={};
  for(const lang of CITY_LANGS){
    const dom=new JSDOM(await readFile(join(dist,files(lang)[0]),'utf8'));
    try{
      const section=dom.window.document.querySelector('[data-city-catalogue]');
      if(!section)throw Error('Missing localized city overview '+lang);
      translations[lang]={
        title:section.querySelector('h2').textContent,lead:section.querySelector(':scope > p').textContent,
        cards:[...section.querySelectorAll('.city-card')].map((card,i)=>{
          const name=card.querySelector('.city-name-link'),action=card.querySelector('.city-action'),photo=card.querySelector('.city-photo-link'),caption=card.querySelector('figcaption');
          if(name.getAttribute('href')!==cityLocalePath(CITIES[i].slug,lang)||caption.firstChild.nodeType!==3||caption.lastChild.nodeType!==3)throw Error('Invalid localized city overview source '+lang);
          return {name:name.textContent,teaser:card.querySelector('.city-teaser').textContent,count:card.querySelector('.city-card-copy > p:not(.city-teaser)').textContent,
            action:action.firstChild.textContent,actionLabel:action.getAttribute('aria-label'),photoLabel:photo.getAttribute('aria-label'),
            alt:photo.querySelector('img').alt,creditPrefix:caption.firstChild.textContent,creditSuffix:caption.lastChild.textContent,href:name.getAttribute('href')};
        })
      };
      if(translations[lang].cards.length!==CITIES.length)throw Error('Invalid localized city overview count '+lang);
    }finally{dom.window.close();}
  }
  const payload=JSON.stringify(translations).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
  for(const lang of CITY_LANGS)for(const file of files(lang)){
    const path=join(dist,file),dom=new JSDOM(await readFile(path,'utf8'));
    try{
      const doc=dom.window.document,section=doc.querySelector('[data-city-catalogue]');
      if(!section||doc.querySelector('[data-city-overview-i18n]'))throw Error('Invalid localized runtime anchor '+file);
      const script=doc.createElement('script');
      script.setAttribute('data-city-overview-i18n','');
      script.textContent='('+installCityOverviewLanguage.toString()+')(document,'+payload+');';
      section.after(script);
      await writeFile(path,dom.serialize());
    }finally{dom.window.close();}
  }
}

function links(doc,selector){return [...doc.querySelectorAll(selector)].map(a=>a.getAttribute('href'));}
function cardSignature(doc){return [...doc.querySelectorAll('[data-city-category]')].map(card=>[
  card.id,card.dataset.cityCategory,card.dataset.landingExpires,card.querySelector('h3').textContent,
  card.querySelector('time').dateTime,card.querySelector('.detail-text-link').getAttribute('href')
]);}
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export async function verifyLocalizedCityPages(dist,enabled,locs,{detailTranslations=false,titleSources=new Map()}={}){
  for(const city of CITIES){
    if(!enabled){
      for(const lang of CITY_LANGS.filter(l=>l!=='cs')){
        if(locs.has(ORIGIN+cityLocalePath(city.slug,lang)))throw Error('Disabled city translation in sitemap');
        try{await access(cityFile(dist,city.slug,lang));throw Error('Disabled city translation exists');}catch(error){if(error.code!=='ENOENT')throw error;}
      }
      continue;
    }
    let baseline;
    for(const lang of CITY_LANGS){
      const path=cityLocalePath(city.slug,lang),dom=new JSDOM(await readFile(cityFile(dist,city.slug,lang),'utf8'));
      try{
        const d=dom.window.document;
        if(!locs.has(ORIGIN+path)||d.documentElement.lang!==lang||d.querySelector('link[rel=canonical]')?.href!==ORIGIN+path||/noindex/i.test(d.querySelector('meta[name=robots]')?.content||''))throw Error('Invalid localized city identity '+path);
        const alternates=[...d.querySelectorAll('link[rel=alternate][hreflang]')].map(a=>[a.hreflang,a.href]);
        if(!same(alternates,[...CITY_LANGS,'x-default'].map(l=>[l,ORIGIN+cityLocalePath(city.slug,l==='x-default'?'cs':l)])))throw Error('Invalid city alternate cluster '+path);
        verifyCityHeaderLanguages(d,city.slug,lang);
        if(d.querySelector('[data-city-overview-back]')?.getAttribute('href')!==cityEventsPath(lang)+'#city-catalogue-title')throw Error('Invalid localized return '+path);
        const current=[cardSignature(d),links(d,'[data-city-additional-events] a'),d.querySelector('.city-photo--hero img')?.src];
        if(lang==='cs')baseline=current;
        else{
          if(detailTranslations){
            const expectedCards=baseline[0].map(row=>{
              const source=sourceForHref(row.at(-1),titleSources);
              const resolved=source?.original===row[3]?resolveCityTitle(source,lang):null;
              return [...row.slice(0,3),resolved?.title||row[3],row[4],localizedDetailHref(row.at(-1),lang)];
            });
            for(const [i,card] of [...d.querySelectorAll('[data-city-category]')].entries()){
              const original=baseline[0][i][3],source=sourceForHref(baseline[0][i].at(-1),titleSources);
              const resolved=source?.original===original?resolveCityTitle(source,lang):null;
              const note=card.querySelector('[data-original-title]');
              if(resolved&&resolved.kind!=='original'){
                if(note?.textContent!==resolved.label+': '+original)throw Error('Localized original title mismatch '+path);
              }else if(note)throw Error('Unexpected original title note '+path);
            }
            const expectedExtra=baseline[1].map(href=>localizedDetailHref(href,lang));
            for(const [i,a] of [...d.querySelectorAll('[data-city-additional-events] a')].entries()){
              const source=sourceForHref(baseline[1][i],titleSources);
              if(!source)continue;
              const resolved=resolveCityTitle(source,lang),note=a.parentElement.querySelector('[data-original-title]');
              if(a.textContent!==resolved.title||(resolved.kind==='original'?!!note:note?.textContent!==resolved.label+': '+resolved.original))throw Error('Localized additional title mismatch '+path);
            }
            if(!same(current,[expectedCards,expectedExtra,baseline[2]]))throw Error('Localized detail link mismatch '+path);
            for(const a of d.querySelectorAll('[data-city-events] a[href],[data-city-additional-events] a[href]'))if(a.getAttribute('href').startsWith('/'+lang+'/udalosti/')&&a.hreflang!==lang)throw Error('Localized detail language mismatch '+path);
            current[0]=baseline[0];current[1]=baseline[1];
          }
          const t=cityLocaleCopy(lang,city.slug);
          if(!same(current,baseline)||d.querySelector('h1')?.textContent!==t.heading(t.place)||d.querySelector('[data-city-introduction]')?.textContent!==t.introduction||d.querySelector('[data-city-count]')?.textContent!==t.count+baseline[0].length||
            d.querySelector('[data-city-events]')?.dataset.landingEmptyMessage!==t.expired||d.querySelector('.city-photo--hero img')?.alt!==t.imageAlt)throw Error('Localized city facts or copy mismatch '+path);
        }
      }finally{dom.window.close();}
    }
  }
  if(enabled)for(const lang of CITY_LANGS.filter(l=>l!=='cs'))for(const file of [join(dist,lang,'index.html'),join(dist,lang,'events','index.html')]){
    const dom=new JSDOM(await readFile(file,'utf8'));
    try{
      const d=dom.window.document;
      for(const selector of ['.city-photo-link','.city-name-link','.city-action'])if(!same(links(d,'[data-city-catalogue] '+selector),CITIES.map(c=>cityLocalePath(c.slug,lang))))throw Error('Localized city overview links missing '+file);
    }finally{dom.window.close();}
  }
  return enabled?CITIES.length*CITY_LANGS.length:0;
}
