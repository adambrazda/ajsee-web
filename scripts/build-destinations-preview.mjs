import { readFile, mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

// Isolated review surface. No production routes, sitemap entries, or analytics.
// External reference photos are opt-in only; partner originals are not published.
if (process.env.CONTEXT !== 'deploy-preview') process.exit(0);
const root = 'dist/previews/destinations';
const snapshot = JSON.parse(await readFile('content/london/catalogue.snapshot.json', 'utf8'));
const ids = ['302','25118','22807','37379'];
const catalogueCategories = new Map([
 ['302','musical'],['25118','music'],['22807','attraction'],['37379','immersive'],
 ['308','musical'],['20561','musical'],['304','musical'],['313','musical'],['44232','musical'],
 ['47105','play'],['333','play'],['345','play'],['22813','attraction'],['22815','attraction'],['23162','attraction']
]);
const products = [...catalogueCategories.keys()].map(id => {
  const product = snapshot.products.find(p => p.todaytix_id === id);
  assert(product && product.publication_status === 'review_required');
  return product;
});
const refs = [
  ['https://cdn.prod.website-files.com/625fe7fccc8e1d517ac37399/681b7c71588dff390cd8f27a_Circle%20of%20Life%20spread%20by%20Deen%20Van%20Meer%20%281%29.jpg','https://www.thelyceumtheatre.com/shows/disneys-the-lion-king','Lyceum Theatre · Deen Van Meer'],
  ['https://cdn-lnp.dataweavers.io/-/media/images/london/visit/whats-on/music/abba-voyage/abba-voyage-2023-images/dancing-queen-abba-voyage-abba-arena-london-1280x720-credit-johan-persson.jpg?h=360&hash=0AB329A8D2CD6B53799F26015FAB7CE0&rev=a88189c8b467480c82a1c1f2b9625c26&w=640','https://www.visitlondon.com/things-to-do/event/49130050-abba-voyage-at-the-abba-arena','Visit London · Johan Persson'],
  ['https://www.londoneye.com/media/xthg1dq4/usf-le-core-experience-2949-1.jpg?format=webp&height=460&quality=80&width=600','https://www.londoneye.com/','The London Eye · official reference'],
  ['https://www.visitlondon.com/-/media/images/london/visit/things-to-do/immersive-experiences/come-alive/come-alive-london-theatre-direct-luke-dyson-1920x1080.jpg?h=1080&hash=538A37EE7E13C0347A05D7EA4EA4890E&rev=61920e11b16748d38199bf0956d896f4&w=1920','https://www.visitlondon.com/blog/behind-the-scenes-come-alive','Visit London · Luke Dyson']
];
const copy = {
 cs:['Londýn','Cestujte za tím, co milujete.','Muzikály na West Endu, činohra, koncerty, sport a další výjimečné zážitky na jednom místě.','Prozkoumat zážitky','Co chcete v Londýně zažít?','Muzikály','Hudba','Atrakce','Imerzivní zážitky','Události','Ubytování','Magazín'],
 en:['London','Travel for what you love.','West End musicals, theatre, live music, sport and experiences worth travelling for.','Explore experiences','Discover your London','Musicals','Music','Attractions','Immersive shows','Events','Accommodation','Magazine'],
 de:['London','Reisen Sie für das, was Sie lieben.','West-End-Musicals, Theater, Livemusik, Sport und Erlebnisse, für die sich eine Reise lohnt.','Erlebnisse entdecken','Entdecken Sie Ihr London','Musicals','Musik','Attraktionen','Immersive Shows','Veranstaltungen','Unterkünfte','Magazin'],
 sk:['Londýn','Cestujte za tým, čo milujete.','Muzikály West Endu, divadlo, živá hudba, šport a zážitky, za ktorými sa oplatí cestovať.','Preskúmať zážitky','Objavte svoj Londýn','Muzikály','Hudba','Atrakcie','Imerzívne šou','Podujatia','Ubytovanie','Magazín'],
 pl:['Londyn','Podróżuj za tym, co kochasz.','Musicale West Endu, teatr, muzyka na żywo, sport i przeżycia, dla których warto podróżować.','Odkryj przeżycia','Odkryj swój Londyn','Musicale','Muzyka','Atrakcje','Pokazy immersyjne','Wydarzenia','Noclegi','Magazyn'],
 hu:['London','Utazz azért, amit szeretsz.','West End-musicalek, színház, élőzene, sport és élmények, amelyekért érdemes utazni.','Fedezd fel az élményeket','Fedezd fel a te Londonodat','Musicalek','Zene','Látnivalók','Immerzív előadások','Események','Szállás','Magazin']
};
const filterCopy = {
 cs:['Vše','Činohra','Hledat název nebo místo','Kategorie','Výsledky','Žádný odpovídající zážitek. Zkuste jiný název nebo kategorii.','Zobrazit nabídku vstupenek'],
 en:['All','Plays','Search by title or venue','Category','Results','No matching experiences. Try a different title or category.','View ticket options'],
 de:['Alle','Schauspiel','Nach Titel oder Spielstätte suchen','Kategorie','Ergebnisse','Keine passenden Erlebnisse. Versuchen Sie einen anderen Titel oder eine andere Kategorie.','Ticketangebote ansehen'],
 sk:['Všetko','Činohra','Hľadať názov alebo miesto','Kategória','Výsledky','Žiadne zodpovedajúce zážitky. Skúste iný názov alebo kategóriu.','Zobraziť ponuku vstupeniek'],
 pl:['Wszystko','Teatr','Szukaj tytułu lub miejsca','Kategoria','Wyniki','Brak pasujących atrakcji. Spróbuj innego tytułu lub kategorii.','Sprawdź ofertę biletów'],
 hu:['Összes','Színház','Keresés cím vagy helyszín szerint','Kategória','Találatok','Nincs megfelelő találat. Próbálj másik címet vagy kategóriát.','Jegylehetőségek megtekintése']
};
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const css = [
':root{color-scheme:light;--bg:#f7faf9;--ink:#153b47;--muted:#526971;--surface:#fff;--line:#d5e2de;--accent:#087573;--hero:#101c26;--heroInk:#f8fafc;--heroMuted:#c4d2d6;--highlight:#9ee6d7}',
'@media(prefers-color-scheme:dark){:root{color-scheme:dark;--bg:#10191e;--ink:#edf5f4;--muted:#bdcece;--surface:#17262c;--line:#35494d;--accent:#9ee6d7}}',
'*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 Inter,system-ui,sans-serif}a{color:inherit}button,input{font:inherit}button{cursor:pointer}a:focus-visible,button:focus-visible,input:focus-visible,summary:focus-visible{outline:3px solid #d58b39;outline-offset:4px}h1,h2,h3,p,figure{margin:0}img{display:block;max-width:100%}',
'.wrap{width:min(1240px,calc(100% - 48px));margin-inline:auto}.header{background:var(--surface);border-bottom:1px solid var(--line)}.nav{display:flex;align-items:center;gap:24px;min-height:76px;flex-wrap:wrap}.logo{margin-right:auto}.logo img{object-fit:contain}.nav a{text-decoration:none;font-weight:600}.nav .current{color:var(--accent);border-bottom:2px solid currentColor}.locale{font-size:13px;display:flex;gap:10px;flex-wrap:wrap}.locale a[aria-current]{text-decoration:underline;font-weight:700}',
'.hero{background:var(--hero);color:var(--heroInk);padding:56px 0 42px}.hero-top{display:grid;grid-template-columns:minmax(0,0.8fr) minmax(0,1.2fr);gap:42px;align-items:center}.eyebrow{font-size:12px;letter-spacing:.15em;font-weight:700;text-transform:uppercase;color:var(--highlight)}h1{font-size:clamp(54px,7vw,98px);line-height:1.04;letter-spacing:-.05em;margin:12px 0 18px;font-family:"Plus Jakarta Sans",Inter,system-ui,sans-serif}.claim{font-size:clamp(22px,3vw,34px);line-height:1.25;font-weight:650;letter-spacing:-.025em}.intro{margin-top:16px;color:var(--heroMuted);max-width:44ch}.cta{display:inline-flex;align-items:center;gap:12px;background:#a6e9dc;color:#102b30;font-weight:700;text-decoration:none;padding:12px 20px;border-radius:10px;margin-top:24px}',
'.tile{min-width:0}.visual{aspect-ratio:16/9;background:#20313b;border:1px solid #52616a;border-radius:14px;display:grid;place-items:center;overflow:hidden;position:relative}.visual img{width:100%;height:100%;object-fit:contain;position:absolute;inset:0}.visual img[hidden]{display:none}.placeholder{color:#d8e3e5;text-align:center;padding:16px;font-size:14px}.tile a{text-decoration:none;display:block}.tile a:hover .name{text-decoration:underline}.name{display:block;font-weight:700;font-size:18px;margin-top:9px;line-height:1.3}.kind{font-size:13px;color:var(--heroMuted)}.secondary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px;margin-top:26px}',
'.review{padding:18px 0;border-bottom:1px solid var(--line);font-size:14px;background:var(--surface)}.review .wrap{display:flex;flex-wrap:wrap;gap:12px;align-items:center}.review button{border:1px solid var(--line);background:var(--surface);color:var(--ink);border-radius:8px;padding:8px 12px}.review p{flex:1;min-width:220px;color:var(--muted)}.review details{width:100%}.review input[type=file]{max-width:100%}.review label{overflow-wrap:anywhere}.review summary{cursor:pointer}.files{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:12px 0}.files label{display:grid;gap:4px;min-width:0}.files input{width:100%;font-size:13px}.source{font-size:12px;color:var(--heroMuted);display:none}.references .source{display:inline-block;text-decoration:underline}.catalogue{padding:48px 0 64px}h2{font-size:clamp(26px,4vw,36px);line-height:1.2}.catalogue p{color:var(--muted);margin:12px 0 20px}.cards{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.filters{display:flex;flex-wrap:wrap;gap:12px;align-items:end;margin:20px 0}.filters label{display:grid;gap:5px;font-weight:600;flex:1;min-width:0}.filters input,.filters select{font:inherit;width:100%;min-height:44px;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:8px;padding:8px 12px}.filters select:focus-visible{outline:3px solid #d58b39;outline-offset:3px}.filter-status{min-height:24px;color:var(--muted);margin:0 0 12px}.card[hidden],#no-results[hidden]{display:none!important}.card a{overflow-wrap:anywhere}.card{background:var(--surface);border:1px solid var(--line);padding:20px;border-radius:14px;scroll-margin-top:16px}.card h3{line-height:1.3;font-size:20px}.card small{color:var(--muted)}.card a{display:inline-block;margin-top:12px;color:var(--accent);font-weight:650}.footer{border-top:1px solid var(--line);padding:24px 0;color:var(--muted)}',
'@media(max-width:850px){.hero-top{grid-template-columns:1fr;gap:28px}.hero{padding-top:36px}.nav{gap:16px}.locale{width:100%;padding-bottom:10px}.secondary{gap:12px}.name{font-size:16px}}@media(max-width:540px){.wrap{width:calc(100% - 32px)}.nav{gap:12px;font-size:14px}.logo{width:100%;margin:0}.logo img{width:48px;height:42px}.secondary{grid-template-columns:repeat(2,minmax(0,1fr))}.secondary .tile:last-child{grid-column:1/-1}.cards,.files{grid-template-columns:1fr}.filters{flex-direction:column;align-items:stretch}.hero{padding-bottom:28px}.hero-top{gap:24px}.review p{min-width:0;flex-basis:100%}}'
].join('\n');
const js = String.raw`
const figures=[...document.querySelectorAll('.tile')];
const active=new Map();
const local=new Map();
let refs=false;
function setPhoto(index,url){
 const figure=figures[index],img=figure.querySelector('img'),placeholder=figure.querySelector('.placeholder');
 img.hidden=true;placeholder.hidden=false;
 img.onload=()=>{img.hidden=false;placeholder.hidden=true;};
 img.onerror=()=>{img.hidden=true;placeholder.hidden=false;};
 if(url)img.src=url;else img.removeAttribute('src');
}
document.querySelector('#references').addEventListener('click',e=>{
 refs=!refs;document.body.classList.toggle('references',refs);
 e.currentTarget.setAttribute('aria-pressed',String(refs));
 figures.forEach((f,i)=>setPhoto(i,local.get(i)||(refs?f.dataset.reference:'')));
});
function useLocal(i,file){
 if(!Number.isInteger(i)||i<0||i>=figures.length)return;
 if(active.has(i))URL.revokeObjectURL(active.get(i));
 local.delete(i);active.delete(i);
 if(file&&file.type.startsWith('image/')){const url=URL.createObjectURL(file);local.set(i,url);active.set(i,url);}
 setPhoto(i,local.get(i)||(refs?figures[i].dataset.reference:''));
}
document.querySelectorAll('[data-file]').forEach(input=>input.addEventListener('change',()=>{useLocal(Number(input.dataset.file),input.files[0]);document.querySelector('#local-count').textContent=local.size+' / 4';}));
const batch=document.querySelector('#local-batch');
const fileNames=['lion-king','abba-voyage','london-eye','come-alive'];
batch.addEventListener('change',()=>{
 for(const file of batch.files){const i=fileNames.indexOf(file.name.toLowerCase().replace(/\.[^.]+$/,''));if(i>=0&&file.type.startsWith('image/'))useLocal(i,file);}
 document.querySelector('#local-count').textContent=local.size+' / 4';
 batch.value='';
});
window.addEventListener('pagehide',()=>active.forEach(url=>URL.revokeObjectURL(url)));
const search=document.querySelector('#catalogue-search'),category=document.querySelector('#catalogue-category');
const cards=[...document.querySelectorAll('.card[data-category]')];
const normalize=value=>value.normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase().trim();
function filter(){
 const q=normalize(search.value);
 let n=0;
 for(const card of cards){
  const show=(category.value==='all'||category.value===card.dataset.category)&&(!q||normalize(card.dataset.search).includes(q));
  card.hidden=!show;if(show)n++;
 }
 document.querySelector('#result-count').textContent=String(n);
 document.querySelector('#no-results').hidden=n!==0;
}
search.addEventListener('input',filter);
category.addEventListener('change',filter);
document.querySelectorAll('.tile a[href^="#show-"]').forEach(a=>a.addEventListener('click',()=>{search.value='';category.value='all';filter();}));
filter();
`;
await mkdir(root,{recursive:true});
await writeFile(root+'/pilot.css',css);
await writeFile(root+'/pilot.js',js);
for(const [lang,c] of Object.entries(copy)){
 const [city,claim,intro,cta,heading,...labels]=c;
 const prefix=lang==='cs'?'':'/'+lang;
 const builtHome=await readFile('dist'+prefix+'/index.html','utf8');
 const shell=new JSDOM(builtHome);
 const lookup=(key,fallback)=>shell.window.document.querySelector('.main-nav a[data-i18n-key="'+key+'"]')?.getAttribute('href')||fallback;
 const urls=[lookup('nav-events',prefix+'/events'),lookup('nav-accommodation',prefix+'/accommodation.html'),lookup('nav-blog',prefix+'/blog.html')];
 shell.window.close();
 const locales=Object.keys(copy).map(l=>'<a href="'+l+'.html" lang="'+l+'"'+(l===lang?' aria-current="page"':'')+'>'+l.toUpperCase()+'</a>').join('');
 const names=['The Lion King','ABBA Voyage','London Eye','Come Alive!'];
 const [all,play,searchLabel,categoryLabel,resultLabel,empty,ticketLabel]=filterCopy[lang];
 const categoryNames={musical:labels[0],music:labels[1],attraction:labels[2],immersive:labels[3],play};
 const filters='<div class="filters"><label for="catalogue-search">'+esc(searchLabel)+'<input type="search" id="catalogue-search" autocomplete="off"></label><label for="catalogue-category">'+esc(categoryLabel)+'<select id="catalogue-category"><option value="all">'+esc(all)+'</option>'+Object.entries(categoryNames).map(([key,label])=>'<option value="'+key+'">'+esc(label)+'</option>').join('')+'</select></label></div><div class="filter-status" role="status">'+esc(resultLabel)+': <span id="result-count">'+products.length+'</span></div><p id="no-results" hidden>'+esc(empty)+'</p>';
 const tile=i=>'<figure class="tile" data-reference="'+esc(refs[i][0])+'"><a href="#show-'+ids[i]+'"><div class="visual"><span class="placeholder">'+esc(names[i])+' · 16:9</span><img hidden alt="'+esc(names[i])+'" referrerpolicy="no-referrer" decoding="async" width="960" height="540"></div><figcaption><span class="name">'+esc(names[i])+'</span><span class="kind">'+esc(labels[i])+'</span></figcaption></a><a class="source" href="'+esc(refs[i][1])+'" target="_blank" rel="noopener noreferrer">'+esc(refs[i][2])+'</a></figure>';
 const cards=products.map(p=>'<article class="card" id="show-'+esc(p.todaytix_id)+'" data-category="'+catalogueCategories.get(p.todaytix_id)+'" data-search="'+esc(p.title+' '+p.venue)+'"><small>'+esc(categoryNames[catalogueCategories.get(p.todaytix_id)])+'</small><h3>'+esc(p.title)+'</h3>'+(p.venue?'<div>'+esc(p.venue)+'</div>':'')+'<a href="'+esc(p.purchase_url)+'" target="_blank" rel="noopener noreferrer">'+esc(ticketLabel)+' · TodayTix ↗</a></article>').join('');
 const note=lang==='cs'?'Pracovní náhled: referenční fotografie a místní soubory zatím nejsou schváleny k publikaci. Ceny a dostupnost neověřeny.':'Review only: external reference photos, not cleared for publication. Prices and availability not verified.';
 const html='<!doctype html><html lang="'+lang+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>'+esc(city)+' | AJSEE Destinations – preview</title><link rel="stylesheet" href="/fonts/inter.css"><link rel="stylesheet" href="/fonts/plus-jakarta-sans.css"><link rel="stylesheet" href="pilot.css"><script defer src="pilot.js"></script></head><body><header class="header"><nav class="wrap nav" aria-label="AJSEE"><a class="logo" href="'+prefix+'/"><img src="/images/logo-ajsee-header.png" alt="AJSEE" width="64" height="56"></a><a href="'+esc(urls[0])+'">'+esc(labels[4])+'</a><a class="current" href="'+lang+'.html" aria-current="page">'+esc(city)+'</a><a href="'+esc(urls[1])+'">'+esc(labels[5])+'</a><a href="'+esc(urls[2])+'">'+esc(labels[6])+'</a><div class="locale" aria-label="Language">'+locales+'</div></nav></header><aside class="review"><div class="wrap"><p>'+esc(note)+'</p><button id="references" type="button" aria-pressed="false">'+(lang==='cs'?'Zobrazit referenční fotografie':'Show reference photos')+'</button><details><summary>'+(lang==='cs'?'Vyzkoušet vlastní soubory (pouze v prohlížeči)':'Try local files (browser only)')+'</summary><p>'+ (lang==='cs'?'Vyberte najednou rozbalené soubory lion-king.webp, abba-voyage.webp, come-alive.webp a případně london-eye.webp. Soubory neopouštějí prohlížeč.':'Select the extracted files lion-king.webp, abba-voyage.webp, come-alive.webp and optionally london-eye.webp together. Files never leave your browser.')+'</p><label>'+(lang==='cs'?'Vybrat více fotografií':'Select multiple photos')+' <input id="local-batch" type="file" accept="image/*" multiple></label> <output id="local-count" aria-live="polite"></output><div class="files">'+names.map((n,i)=>'<label>'+esc(n)+'<input type="file" accept="image/*" data-file="'+i+'"></label>').join('')+'</div></details></div></aside><main><section class="hero"><div class="wrap"><div class="hero-top"><div><p class="eyebrow">AJSEE Destinations</p><h1>'+esc(city)+'</h1><p class="claim">'+esc(claim)+'</p><p class="intro">'+esc(intro)+'</p><a class="cta" href="#experiences">'+esc(cta)+' ↓</a></div>'+tile(0)+'</div><div class="secondary">'+[1,2,3].map(tile).join('')+'</div></div></section><section class="wrap catalogue" id="experiences"><h2>'+esc(heading)+'</h2><p>'+esc(note)+'</p>'+filters+'<div class="cards">'+cards+'</div></section></main><footer class="footer"><div class="wrap">AJSEE Destinations · London · preview</div></footer></body></html>';
 const dom=new JSDOM(html,{runScripts:'outside-only',url:'https://preview.invalid/previews/destinations/'+lang+'.html'});
 const doc=dom.window.document;
 assert.equal(doc.querySelectorAll('h1').length,1);
 assert.equal(doc.querySelectorAll('.tile').length,4);
 assert.equal(doc.querySelectorAll('.tile img[src]').length,0);
 assert.equal(doc.querySelector('meta[name=robots]').content,'noindex,nofollow');
 for(const a of doc.querySelectorAll('a[href^="#"]'))assert(doc.getElementById(a.hash.slice(1)));
 for(const a of doc.querySelectorAll('.card a'))assert(products.some(p=>p.purchase_url===a.href));
 assert.equal(doc.querySelectorAll('.card').length,15);
 dom.window.eval(js);
 const search=doc.querySelector('#catalogue-search'),category=doc.querySelector('#catalogue-category');
 const visible=()=>doc.querySelectorAll('.card:not([hidden])').length;
 assert.equal(visible(),15);
 category.value='play';category.dispatchEvent(new dom.window.Event('change'));assert.equal(visible(),3);
 search.value='mousetrap';search.dispatchEvent(new dom.window.Event('input'));assert.equal(visible(),1);
 search.value='zz-no-match';search.dispatchEvent(new dom.window.Event('input'));assert.equal(visible(),0);assert.equal(doc.querySelector('#no-results').hidden,false);
 doc.querySelector('.tile a[href="#show-302"]').dispatchEvent(new dom.window.Event('click'));assert.equal(visible(),15);
 dom.window.close();
 await writeFile(root+'/'+lang+'.html',html);
 if(lang==='cs')await writeFile(root+'/index.html',html);
}
console.log('[destinations] Six localized review pages; 15 selected catalogue products; search and category checks; opt-in reference images only.');
