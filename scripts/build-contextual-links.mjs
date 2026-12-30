// Visible, crawlable contextual links. The sitemap is the allow-list: never
// link to a draft, guessed translated route, query URL, or expired sales CTA.
import fs from 'node:fs/promises';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { fileURLToPath } from 'node:url';
import london from '../shared/london-musicals-routes.json' with { type: 'json' };
import landings from '../content/event-landing-pages.json' with { type: 'json' };

const ORIGIN = 'https://ajsee.cz';
const LANGS = ['cs','en','de','sk','pl','hu'];
const COPY = {
  cs: ['Kam dál za zážitky','Praktické tipy, inspirace a další možnosti, které vám pomohou s výběrem.','Katalog událostí','Recenze a články','Praktické průvodce','Muzikály v Londýně'],
  en: ['Explore more experiences','Practical advice, inspiration and more ways to choose your next experience.','Explore events','Reviews and articles','Practical guides','London musicals'],
  de: ['Weitere Erlebnisse entdecken','Praktische Tipps, Inspiration und weitere Möglichkeiten für Ihr nächstes Erlebnis.','Veranstaltungen entdecken','Rezensionen und Artikel','Praktische Ratgeber','Musicals in London'],
  sk: ['Kam ďalej za zážitkami','Praktické tipy, inšpirácia a ďalšie možnosti, ktoré vám pomôžu s výberom.','Katalóg podujatí','Recenzie a články','Praktickí sprievodcovia','Muzikály v Londýne'],
  pl: ['Odkryj więcej wydarzeń','Praktyczne porady, inspiracje i kolejne możliwości, które pomogą Ci wybrać.','Katalog wydarzeń','Recenzje i artykuły','Praktyczne poradniki','Musicale w Londynie'],
  hu: ['Fedezz fel további élményeket','Gyakorlati tanácsok, inspiráció és további lehetőségek a választáshoz.','Események keresése','Kritikák és cikkek','Gyakorlati útmutatók','Londoni musicalek']
};
const prefix = lang => lang === 'cs' ? '' : '/' + lang;
const core = (lang, name) => prefix(lang) + '/' + name + (lang === 'cs' ? '' : '/');
const guide = (lang, slug = '') => prefix(lang) + '/microguides/' + (slug ? slug + '/' : '');
const review = (lang, slug) => prefix(lang) + '/reviews/' + slug + '/';
const event = (lang, slug) => prefix(lang) + '/udalosti/' + slug + '/';
const baseRoute = route => route.replace(/^\/(?:en|de|sk|pl|hu)(?=\/|$)/,'').replace(/\/+$/,'') || '/';
const safe = value => String(value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const londonRead = ['10-west-end-musicals-worth-travelling-to-london-for','why-west-end-changed-how-i-experience-live-theatre'];
const jcs = 'jesus-christ-superstar-ostrava-2026-12-13';
const guideTopics = {
  'fees-refund': ['when-to-buy','seating-map','theatre-last-minute'],
  'when-to-buy': ['fees-refund','theatre-last-minute','seating-map'],
  'seating-map': ['fees-refund','when-to-buy','theatre-last-minute'],
  'theatre-last-minute': ['london-musical-guide','fees-refund','seating-map','when-to-buy'],
  'london-musical-guide': ['theatre-last-minute','seating-map','when-to-buy'],
  'stadium-entry': ['fees-refund','when-to-buy'],
  'set-times-merch': ['fees-refund','when-to-buy']
};
import { appendEventContextualLinks, contextualStyle as style } from '../shared/event-details/contextual.js';
import pilot from '../content/event-detail-pilot.json' with { type: 'json' };
import { resolveEvent } from '../shared/event-details/state.js';
const readJson = async file => JSON.parse(await fs.readFile(file,'utf8'));

export async function buildContextualLinks(directory = 'dist') {
  const xml = new JSDOM(await fs.readFile(path.join(directory,'sitemap.xml'),'utf8'),{contentType:'application/xml'});
  const allowed = new Set([...xml.window.document.querySelectorAll('loc')].map(n=>new URL(n.textContent.trim()).pathname));
  xml.window.close();
  const guides = (await readJson('content/microguides/index.json')).items.filter(x=>x.status==='published');
  const reviews = new Map();
  for (const file of (await fs.readdir('content/reviews/items')).filter(x=>x.endsWith('.json')).sort()) {
    const item = await readJson(path.join('content/reviews/items',file));
    if(item.published===true&&item.status==='published'&&!item.previewOnly) reviews.set(item.slug,item);
  }
  const guideTitles = new Map();
  for(const g of guides) for(const lang of LANGS) {
    const data=await readJson('content/microguides/'+g.slug+'.'+lang+'.json');
    if(data.status==='published'&&data.title) guideTitles.set(guide(lang,g.slug),data.title);
  }
  const landingTitles=new Map(landings.map(x=>['/akce/'+x.slug+'/',x.title]));
  const sourceRoutes = [...allowed].filter(route=>{
    const b=baseRoute(route);
    return b==='/'||b==='/events'||/^\/reviews\/[^/]+$/.test(b)||/^\/microguides\/[^/]+$/.test(b)||landingTitles.has(route);
  });
  const titleFor=(route,lang)=>{
    const c=COPY[lang];
    if(route===core(lang,'events'))return c[2];
    if(route===core(lang,'blog'))return c[3];
    if(route===guide(lang))return c[4];
    if(route===london[lang])return c[5];
    if(guideTitles.has(route))return guideTitles.get(route);
    if(landingTitles.has(route))return landingTitles.get(route);
    if(baseRoute(route).startsWith('/reviews/'))return reviews.get(baseRoute(route).split('/').at(-1))?.translations?.[lang]?.title;
    if(route===event(lang,jcs))return 'Jesus Christ Superstar · Ostrava';
    return '';
  };
  function targets(b,lang){
    const c=core(lang,'events'),g=slug=>guide(lang,slug),rr=slug=>review(lang,slug);
    const slug=b.split('/').at(-1);
    const localLandings=lang==='cs'?[...landingTitles.keys()]:[];
    const topicLandings = type => lang==='cs'?landings.filter(x=>x.category===type).map(x=>'/akce/'+x.slug+'/'):[];
    if(b==='/')return [g('fees-refund'),g('stadium-entry'),g('set-times-merch'),london[lang],...localLandings,rr(londonRead[0])];
    if(b==='/events')return [g('fees-refund'),g('when-to-buy'),g('stadium-entry'),g('set-times-merch'),london[lang],rr(londonRead[0])];
    if(b.startsWith('/reviews/')){
      const item=reviews.get(slug); if(!item)return [];
      const isLondon=item.city==='London'||slug==='mary-poppins-from-film-to-west-end-stage';
      const peers=[...reviews.values()].filter(x=>x.slug!==slug&&item.city&&x.city===item.city&&x.category===item.category).map(x=>x.slug);
      // Stable reciprocal city clusters; no fabricated relationship or translated event titles.
      const related=[...(item.relatedSlugs||[]),...peers].filter((x,i,a)=>a.indexOf(x)===i).slice(0,2);
      return [g('seating-map'),g('theatre-last-minute'),...(isLondon?[london[lang]]:[]),...(slug==='jesus-christ-superstar-london-2026'?[event(lang,jcs)]:[]),c,...related.map(rr)];
    }
    if(b.startsWith('/microguides/')){
      const related=guideTopics[slug]||[];
      const isSport=slug==='stadium-entry',isConcert=slug==='set-times-merch';
      return [...related.map(g),...topicLandings(isSport?'sport':isConcert?'concert':'theatre'),c,...(!isSport&&!isConcert?[london[lang],rr(londonRead[0])]:[])];
    }
    if(b.startsWith('/akce/')){
      const landing=landings.find(x=>b==='/akce/'+x.slug);if(!landing)return [];
      return [g(landing.category==='sport'?'stadium-entry':landing.category==='concert'?'set-times-merch':'seating-map'),g('fees-refund'),g('when-to-buy'),...localLandings.filter(x=>baseRoute(x)!==b)];
    }
    return [];
  }
  let pages=0,links=0;
  for(const route of sourceRoutes){
    const lang=route.match(/^\/(en|de|sk|pl|hu)(?=\/|$)/)?.[1]||'cs',b=baseRoute(route);
    const filename=route.endsWith('/')?path.join(directory,route,'index.html'):path.join(directory,route+'.html');
    const files=[filename,...(route==='/events'?[path.join(directory,'events/index.html')]:[])];
    for(const file of files){
      const dom=new JSDOM(await fs.readFile(file,'utf8')),doc=dom.window.document;
      try{
        const main=doc.querySelector('main');
        if(!main||doc.querySelector('link[rel="canonical"]')?.href!==ORIGIN+route||/\bnoindex\b/i.test(doc.querySelector('meta[name="robots"]')?.content||''))throw Error('Invalid contextual source '+file);
        main.querySelector('[data-contextual-links]')?.remove();
        doc.querySelector('#ajsee-contextual-style')?.remove();
        doc.querySelector('#ajsee-contextual-runtime')?.remove();
        const existing=new Set([...main.querySelectorAll('a[href]')].flatMap(a=>{
          try{const u=new URL(a.getAttribute('href'),ORIGIN+route);return u.origin===ORIGIN&&!u.search&&!u.hash?[baseRoute(u.pathname)]:[];}catch{return [];}
        }));
        const variants=Object.fromEntries(LANGS.map(l=>[l, [...new Set(targets(b,l))].filter(href=>allowed.has(href)&&baseRoute(href)!==b&&!existing.has(baseRoute(href))).map(href=>({href,label:titleFor(href,l)})).filter(x=>x.label).slice(0,8)]));
        const items=variants[lang];
        if(!items.length)continue;
        const section=doc.createElement('section');
        section.setAttribute('data-contextual-links',lang);
        section.setAttribute('aria-labelledby','ajsee-contextual-title');
        section.innerHTML='<h2 id="ajsee-contextual-title">'+safe(COPY[lang][0])+'</h2><p>'+safe(COPY[lang][1])+'</p><ul>'+items.map(x=>'<li><a data-contextual-link href="'+safe(x.href)+'">'+safe(x.label)+'</a></li>').join('')+'</ul>';
        main.appendChild(section);
        const css=doc.createElement('style');css.id='ajsee-contextual-style';css.textContent=style;doc.head.appendChild(css);
        // Keep real anchors in initial HTML. Rebuild only on an actual in-place language change.
        // The map includes only published canonical routes, and does not create network requests.
        const runtime=doc.createElement('script');runtime.id='ajsee-contextual-runtime';
        const payload=Object.fromEntries(LANGS.map(l=>[l,{heading:COPY[l][0],lead:COPY[l][1],items:variants[l]}]));
        runtime.textContent='(function(data){function sync(e){var s=document.querySelector("[data-contextual-links]"),l=e&&e.detail&&e.detail.lang||document.documentElement.lang,d=data[l];if(!s||!d||s.dataset.contextualLinks===l)return;s.dataset.contextualLinks=l;s.hidden=!d.items.length;s.querySelector("h2").textContent=d.heading;s.querySelector("p").textContent=d.lead;var u=s.querySelector("ul");u.replaceChildren();d.items.forEach(function(x){var li=document.createElement("li"),a=document.createElement("a");a.setAttribute("data-contextual-link","");a.setAttribute("href",x.href);a.textContent=x.label;li.append(a);u.append(li);});}window.addEventListener("ajsee:lang-changed",sync);sync();})('+JSON.stringify(payload).replace(/</g,'\\u003c')+');';
        doc.body.appendChild(runtime);
        await fs.writeFile(file,dom.serialize());pages++;links+=items.length;
      }finally{dom.window.close();}
    }
  }

  // Build once from the same canonical allow-list as the other contextual links.
  // The function can reuse category-level links for rotated tips not in the sitemap.
  const manifest = Object.fromEntries(LANGS.map(lang => [lang, {
    heading: COPY[lang][0],
    guides: Object.fromEntries(guides.flatMap(g => {
      const href = guide(lang, g.slug), label = guideTitles.get(href);
      return allowed.has(href) && label ? [[g.slug, { href, label }]] : [];
    })),
    landings: lang === 'cs' ? landings.flatMap(item => {
      const href = '/akce/' + item.slug + '/';
      return allowed.has(href) ? [{ href, label: item.title, category: item.category, city: item.city }] : [];
    }) : []
  }]));
  const assetDir = path.join(directory, 'event-detail-assets');
  await fs.writeFile(path.join(assetDir, 'contextual-links.json'), JSON.stringify(manifest));
  const featured = await readJson(path.join(assetDir, 'featured.json'));
  const snapshot = await readJson(path.join(assetDir, 'seed.json'));
  const events = new Map([...pilot.events, ...featured].map(item => [item.slug, item]));
  const now = new Date();
  // Noindex detail pages are still useful to people arriving via older URLs.
  // Keep their contextual navigation too, but never add them as SEO targets.
  for (const route of [...events.keys()].flatMap(slug => LANGS.map(lang => event(lang, slug)))) {
    const match = route.match(/^\/(?:(en|de|sk|pl|hu)\/)?udalosti\/([a-z0-9-]+)\/$/);
    if (!match) continue;
    const lang = match[1] || 'cs', eventSeed = events.get(match[2]);
    if (!eventSeed) throw Error('Missing published event detail: ' + route);
    const file = path.join(directory, route, 'index.html');
    const before = await fs.readFile(file, 'utf8');
    const after = appendEventContextualLinks(before, resolveEvent(eventSeed, snapshot, now), lang, manifest);
    const dom = new JSDOM(after);
    try {
      const section = dom.window.document.querySelector('main [data-contextual-links]');
      if (!section) throw Error('Missing contextual links on detail: ' + route);
      links += section.querySelectorAll('a[data-contextual-link]').length;
      pages++;
    } finally { dom.window.close(); }
    await fs.writeFile(file, after);
  }
  console.log('[contextual links] '+pages+' HTML files, '+links+' visible canonical links');
  return {pages,links};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await buildContextualLinks();
