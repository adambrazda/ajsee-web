// GROW-05F: isolated discovery rehearsal. Never modifies the public catalogue,
// sitemap, canonical URLs, publication decisions or production storage.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { reconcileCatalogCohort } from '../shared/event-details/catalog-cohort.js';
import { ORIGIN, localDateTime, detailPath } from '../shared/event-details/state.js';
import { normalizeHomeFeaturedLocalEvent } from '../shared/home-featured-source.js';
import { exactCrossProviderOccurrenceKey } from '../src/event-cross-provider-merge.js';
import { eventLocalStart } from '../src/event-date-time.js';
import { resolveEventLocation } from '../src/event-location.js';
import { matchesCityIdentity } from '../shared/city/canonical.js';
import { matchesEventCategoryFilter } from '../src/taxonomy/event-filtering.js';
import { isSpectatorSport } from '../src/taxonomy/spectator-sport.js';
import { PREVIEW_ROOT, reviewFlags } from './build-catalog-detail-preview.mjs';
import { escapeHtml as e } from './event-detail-pilot.mjs';

export const DISCOVERY_ROOT = '/previews/catalog-discovery/';
const providers = ['smsticket','colosseumticket'];
const slugPattern = /^tip-[a-f0-9]{20}$/;
const pathFor = entry => PREVIEW_ROOT + entry.slug + '/';
const fold = s => String(s || '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();

// Equal normalized name, verified local minute and city is only a review
// signal, not proof of identity. Check the full feeds, not just the cohort.
function occurrenceKey(row) {
  const {date,time} = eventLocalStart(row);
  if (!date || !time || !localDateTime(date+'T'+time+':00')) return '';
  const {actualCity} = resolveEventLocation(row);
  if (!actualCity) return '';
  return exactCrossProviderOccurrenceKey({...row,datetime:date+'T'+time,location:{city:actualCity}});
}
export function planDiscovery(report, feeds, pages, now = new Date()) {
  if (report?.mode !== 'review-only' || report.publicationApproved !== false ||
      !Array.isArray(report.entries) || !Array.isArray(pages) || !Number.isFinite(+now)) throw Error('Invalid discovery rehearsal');
  const rows = new Map(), keys = new Map(), byId = new Map();
  for (const provider of providers) for (const row of feeds?.[provider]?.events || []) {
    if (typeof row?.id !== 'string' || row.partner !== provider) continue;
    rows.set(row.id,row);
    const key = occurrenceKey(row);
    if (!key) continue;
    byId.set(row.id,key);
    if (!keys.has(key)) keys.set(key,new Set());
    keys.get(key).add(row.id);
  }
  const bothVerified = providers.every(provider=>Boolean(report.sources?.[provider]));
  const seen = new Set(), candidates = [], held = [];
  for (const entry of report.entries) {
    if (!slugPattern.test(entry.slug) || seen.has(entry.slug) || entry.proposedPath !== detailPath(entry.slug) || entry.publicationApproved !== false) throw Error('Invalid or duplicate review URL');
    seen.add(entry.slug);
    const c = entry.current;
    const instant = c && localDateTime(c.date+'T'+c.time+':00');
    const reasons = [];
    if (!bothVerified) reasons.push('neověřený partnerský zdroj');
    if (entry.state !== 'unchanged' || !instant || Date.parse(instant) <= +now) reasons.push('neaktuální nebo změněný termín');
    if (entry.reviewFlags?.length || (c && reviewFlags(c).length)) reasons.push('obsahové varování');
    const key = byId.get(entry.id);
    const peers = key ? [...keys.get(key)].filter(id=>id!==entry.id) : [];
    if (!key || !rows.has(entry.id)) reasons.push('nelze porovnat identitu');
    if (peers.length) reasons.push('možný duplicitní záznam');
    const item = {id:entry.id,slug:entry.slug,title:entry.baseline.title,city:entry.baseline.city,
      date:entry.baseline.date,time:entry.baseline.time,category:entry.baseline.category,
      previewPath:pathFor(entry),proposedPath:entry.proposedPath,peers,reasons};
    if (reasons.length) held.push(item); else candidates.push(item);
  }
  const landings = pages.map(page=>{
    if (!/^[a-z0-9-]+$/.test(page.slug)) throw Error('Invalid landing slug');
    return {slug:page.slug,title:page.title,publicPath:'/akce/'+page.slug+'/',previewPath:DISCOVERY_ROOT+page.slug+'/',
      items:candidates.filter(item=>{
        const event=normalizeHomeFeaturedLocalEvent(rows.get(item.id));
        const {country,city}=resolveEventLocation(event);
        return country==='CZ' && matchesCityIdentity(city,page.city) &&
          matchesEventCategoryFilter(event,page.category) &&
          (page.category!=='sport' || isSpectatorSport(event));
      })};
  });
  // The actual public sitemap must not gain any of these unapproved paths.
  return {mode:'review-only',publicationApproved:false,publicSitemapAdditions:[],
    candidates,held,landings,unlinkedByLanding:candidates.filter(item=>!landings.some(p=>p.items.some(x=>x.id===item.id)))};
}

function document(title,body) {
  return '<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>'+e(title)+' | AJSEE – test</title><style>body{font:1rem/1.6 system-ui,sans-serif;max-width:65rem;margin:auto;padding:1.5rem;color:#17333d;background:#fff}li{margin:.5rem 0;overflow-wrap:anywhere}a{color:#075b74}a:focus-visible{outline:3px solid currentColor;outline-offset:3px}code{overflow-wrap:anywhere}section{margin-block:2rem}</style></head><body><main>'+body+'</main></body></html>';
}
function links(items) {
  return items.length ? '<ul>'+items.map(item=>'<li><a href="'+e(item.previewPath)+'">'+e(item.title)+'</a> · '+e(item.city)+' · '+e(item.date)+' '+e(item.time)+'</li>').join('')+'</ul>' : '<p>Žádný vhodný kandidát v tomto vzorku.</p>';
}
export function renderDiscovery(plan) {
  const sections=plan.landings.map(page=>'<li><a href="'+e(page.previewPath)+'">'+e(page.title)+'</a> ('+page.items.length+')</li>').join('');
  const proposal=plan.candidates.map(item=>'<li><code>'+e(item.proposedPath)+'</code></li>').join('');
  const held=plan.held.map(item=>'<li>'+e(item.title)+' · '+e(item.reasons.join('; '))+'</li>').join('');
  const root=document('Prolinkování katalogu','<h1>Test interního prolinkování katalogu</h1><p>Izolovaný náhled. Žádné URL nejsou schválené pro indexaci.</p><section><h2>Akce podle města a žánru</h2><ul>'+sections+'</ul></section><section><h2>Detaily v katalogu</h2>'+links(plan.candidates)+'</section><section><h2>Návrh cest pro budoucí sitemap (není sitemap XML)</h2><p>Do skutečné sitemap přidáno: 0.</p><ul>'+proposal+'</ul></section><section><h2>Pozastavené položky</h2><ul>'+held+'</ul></section><p><a href="'+PREVIEW_ROOT+'">Úplný seznam registrovaných detailů</a></p>');
  const pages=plan.landings.map(page=>({path:page.previewPath,html:document(page.title,'<p><a href="'+DISCOVERY_ROOT+'">Zpět na test katalogu</a></p><h1>'+e(page.title)+'</h1><p>Testovací výběr pro existující stránku '+e(page.publicPath)+'. Žádná změna veřejné stránky.</p><section><h2>Detaily událostí</h2>'+links(page.items)+'</section>')}));
  return [{path:DISCOVERY_ROOT,html:root},...pages];
}

export function verifyDiscoverySitemap(xml,report) {
  const dom=new JSDOM(xml,{contentType:'text/xml'});
  try {
    const doc=dom.window.document;
    if (doc.documentElement.localName!=='urlset') throw Error('Expected public sitemap URL set');
    const proposed=new Set(report.entries.map(entry=>ORIGIN+entry.proposedPath));
    const locs=[...doc.getElementsByTagNameNS('*','loc')].map(n=>n.textContent.trim());
    if (!locs.length || locs.some(loc=>proposed.has(loc)||new URL(loc).pathname.startsWith('/previews/'))) throw Error('Unapproved discovery URL in sitemap');
    return locs.length;
  } finally {dom.window.close();}
}

async function build() {
  const publication=JSON.parse(await readFile('content/catalog-publication.json','utf8'));
  if(publication.enabled) {
    console.log('[catalog discovery] review-only rehearsal skipped for explicitly enabled publication; real integration verified separately');
    return;
  }
  const now=new Date();
  const feeds=Object.fromEntries(await Promise.all(providers.map(async p=>[p,JSON.parse(await readFile('public/data/'+p+'-events.json','utf8'))])));
  const cohort=JSON.parse(await readFile('content/catalog-review-cohort.json','utf8'));
  const pages=JSON.parse(await readFile('content/event-landing-pages.json','utf8'));
  const report=reconcileCatalogCohort(cohort,feeds,{now});
  const plan=planDiscovery(report,feeds,pages,now);
  const sitemap=await readFile('dist/sitemap.xml','utf8');
  const count=verifyDiscoverySitemap(sitemap,report);
  for (const page of plan.landings) await readFile('dist'+page.publicPath+'index.html','utf8');
  for (const candidate of plan.candidates) {
    const dom=new JSDOM(await readFile('dist'+candidate.previewPath+'index.html','utf8'));
    try {
      const doc=dom.window.document;
      if (!doc.querySelector('meta[name=robots]')?.content.includes('noindex') || !doc.querySelector('.detail-cta')) throw Error('Unverified preview destination');
    } finally {dom.window.close();}
  }
  for (const page of renderDiscovery(plan)) {
    await mkdir('dist'+page.path,{recursive:true});
    await writeFile('dist'+page.path+'index.html',page.html);
  }
  if (await readFile('dist/sitemap.xml','utf8')!==sitemap) throw Error('Public sitemap changed during rehearsal');
  console.log('[catalog discovery] '+JSON.stringify({mode:plan.mode,registered:report.count,candidates:plan.candidates.length,held:plan.held.length,
    duplicateSignals:plan.held.filter(x=>x.peers.length).map(x=>({id:x.id,peers:x.peers})),
    landings:plan.landings.map(p=>({slug:p.slug,count:p.items.length})),directOnly:plan.unlinkedByLanding.length,
    publicSitemapCount:count,publicSitemapAdditions:0,publicationApproved:false}));
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url && process.env.CONTEXT==='deploy-preview') await build();
