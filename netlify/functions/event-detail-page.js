import { getStore } from '@netlify/blobs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import pilot from '../../content/event-detail-pilot.json' with { type: 'json' };
import contentPolicy from '../../content/city-partner-content-policy.json' with {type:'json'};
import { effectiveCatalogManifest } from '../../shared/city-automatic-manifest.js';
import catalogManifest from '../../content/catalog-publication.json' with { type: 'json' };
import { catalogApprovalMap,catalogApprovalForSlug, renderCatalogRecord,renderCatalogGone } from '../../shared/event-details/catalog-publication.js';
import { renderEventPage, isEventDetailIndexable } from '../../shared/event-details/page.js';
import { LANGUAGES, detailPath, resolveEvent, pageCacheSeconds, mergeEventSnapshots } from '../../shared/event-details/state.js';
import { validateCityRouteHistory } from '../../shared/city-route-history.js';
import { CITY_DETAIL_SLUG } from '../../shared/event-details/city-detail-publication.js';
import { FEATURED_EVENT_SLUG, FEATURED_EVENT_STORE } from '../../shared/event-details/featured.js';

const assets = new Map();
async function readAsset(name) {
  if (!assets.has(name)) assets.set(name, readFile(path.join(process.cwd(), 'dist/event-detail-assets', name), 'utf8').catch(error => { assets.delete(name); throw error; }));
  return assets.get(name);
}

async function readFeaturedEvent(slug, loadAsset, getStoreFn) {
  const seed = JSON.parse(await loadAsset('featured.json')).find(event => event.slug === slug);
  try {
    const saved = await getStoreFn({ name: FEATURED_EVENT_STORE, consistency: 'strong' }).get(slug, { type: 'json' });
    if (saved?.featured && saved.slug === slug && (!seed || Date.parse(saved.lastVerifiedAt) >= Date.parse(seed.lastVerifiedAt))) return saved;
    return seed;
  } catch (error) {
    if (seed) return seed;
    throw error;
  }
}

export function createEventDetailPage({ getStoreFn = getStore, loadAsset = readAsset, now = () => new Date(), publication = catalogManifest, policy = contentPolicy } = {}) {
  let cachedCityRaw,cachedCitySnapshot,cachedCityApprovals;
  return async request => {
    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    const match = new URL(request.url).pathname.match(/^\/(?:(en|de|sk|pl|hu)\/)?udalosti\/([a-z0-9-]+)\/?$/);
    const slug = match?.[2], lang = match?.[1] || 'cs';
    const oldEvent = pilot.events.find(item => item.slug === slug);
    const notFound = () => new Response('Not found', { status: 404, headers: { 'X-Robots-Tag': 'noindex' } });
    if ((!oldEvent && !FEATURED_EVENT_SLUG.test(slug) && !CITY_DETAIL_SLUG.test(slug)) || !LANGUAGES.includes(lang)) return notFound();
    try {
      const cityRoute=CITY_DETAIL_SLUG.test(slug);
      if(cityRoute&&lang!=='cs')return notFound();
      let citySnapshot=null;
      if(cityRoute){
        const raw=await loadAsset('catalog.json');
        if(raw!==cachedCityRaw){
          const parsed=JSON.parse(raw),effective=effectiveCatalogManifest(publication,parsed,policy,now());
          const approvals=catalogApprovalMap(effective);
          cachedCityRaw=raw;cachedCitySnapshot=parsed;cachedCityApprovals=approvals;
        }
        citySnapshot=cachedCitySnapshot;
      }
      const approval = !oldEvent && lang === 'cs' ? (cityRoute?cachedCityApprovals.get(slug):catalogApprovalForSlug(publication,slug)) : null;
      if (approval) {
        const snapshot=citySnapshot||JSON.parse(await loadAsset('catalog.json'));
        const record=snapshot.version===1 && snapshot.records.find(row=>row.id===approval.id && row.slug===slug);
        if (!record) throw Error('Missing approved catalogue asset');
        if (!new URL(request.url).pathname.endsWith('/')) return Response.redirect(new URL(detailPath(slug),request.url),301);
        const result=renderCatalogRecord(await loadAsset('cs.txt'),record,approval,now());
        return new Response(request.method==='HEAD'?null:result.html,{status:result.status||200,headers:{
          'Content-Type':'text/html; charset=utf-8','Content-Language':'cs',
          ...(!result.indexable?{'X-Robots-Tag':'noindex, follow'}:{}),
          'Cache-Control':'public, max-age=0, must-revalidate','Netlify-CDN-Cache-Control':result.seconds?'public, durable, max-age='+result.seconds:'no-store',
          'X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin','X-Frame-Options':'SAMEORIGIN',
          'Permissions-Policy':'geolocation=(), microphone=(), camera=()'
        }});
      }
      if(CITY_DETAIL_SLUG.test(slug)){
        if(lang!=='cs')return notFound();
        const snapshot=citySnapshot||JSON.parse(await loadAsset('catalog.json'));
        if(snapshot.version!==1||!validateCityRouteHistory(snapshot.retiredSlugs??[]).includes(slug))return notFound();
        const gone=renderCatalogGone(await loadAsset('cs.txt'));
        return new Response(request.method==='HEAD'?null:gone.html,{status:410,headers:{
          'Content-Type':'text/html; charset=utf-8','Content-Language':'cs','X-Robots-Tag':'noindex, follow',
          'Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store','X-Content-Type-Options':'nosniff'
        }});
      }
      const event = oldEvent || await readFeaturedEvent(slug, loadAsset, getStoreFn);
      if (!event) return notFound();
      if (!new URL(request.url).pathname.endsWith('/')) return Response.redirect(new URL(detailPath(event.slug, lang), request.url), 301);
      const shell = await loadAsset(lang + '.txt');
      const current = now();
      let snapshot = null;
      if (oldEvent) {
        const seed = JSON.parse(await loadAsset('seed.json'));
        snapshot = seed;
        try {
          const saved = await getStoreFn({ name: 'event-details-v1', consistency: 'strong' }).get('current', { type: 'json' });
          snapshot = mergeEventSnapshots(seed, saved, pilot.events, current);
        } catch { /* The build snapshot still renders complete HTML. */ }
      }
      let contextualLinks = null;
      try { contextualLinks = JSON.parse(await loadAsset('contextual-links.json')); }
      catch { /* Optional navigation must not cause a 503 for a valid event. */ }
      const html = renderEventPage(shell, event, snapshot, { lang, now: current, contextualLinks });
      const resolved = resolveEvent(event, snapshot, current);
      const cacheSeconds = pageCacheSeconds(resolved, current);
      return new Response(request.method === 'HEAD' ? null : html, { headers: {
        'Content-Type': 'text/html; charset=utf-8', 'Content-Language': lang,
        ...(!isEventDetailIndexable(resolved, current) ? { 'X-Robots-Tag': 'noindex, follow' } : {}),
        'Cache-Control': 'public, max-age=0, must-revalidate', 'Netlify-CDN-Cache-Control': cacheSeconds ? `public, durable, max-age=${cacheSeconds}` : 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin',
        'X-Frame-Options': 'SAMEORIGIN', 'Permissions-Policy': 'geolocation=(), microphone=(), camera=()'
      } });
    } catch { return new Response('Service temporarily unavailable', { status: 503, headers: { 'Retry-After': '300', 'Cache-Control': 'no-store' } }); }
  };
}

export default createEventDetailPage();
export const config = { path: ['/udalosti/*', '/en/udalosti/*', '/de/udalosti/*', '/sk/udalosti/*', '/pl/udalosti/*', '/hu/udalosti/*'] };
