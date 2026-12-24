import { getStore } from '@netlify/blobs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import pilot from '../../content/event-detail-pilot.json' with { type: 'json' };
import contentPolicy from '../../content/city-partner-content-policy.json' with {type:'json'};
import { effectiveCatalogManifest } from '../../shared/city-automatic-manifest.js';
import catalogManifest from '../../content/catalog-publication.json' with { type: 'json' };
import { catalogCurrent,catalogApprovalMap,catalogApprovalForSlug, renderCatalogRecord,renderCatalogGone } from '../../shared/event-details/catalog-publication.js';
import { renderEventPage, isEventDetailIndexable } from '../../shared/event-details/page.js';
import { LANGUAGES, detailPath, resolveEvent, pageCacheSeconds, mergeEventSnapshots } from '../../shared/event-details/state.js';
import { titleRouteOf,TITLE_ROUTES_ASSET } from '../../shared/title-routes.js';
import { validateCityRouteHistory } from '../../shared/city-route-history.js';
import { CITY_DETAIL_SLUG } from '../../shared/event-details/city-detail-publication.js';
import { FEATURED_EVENT_SLUG, FEATURED_EVENT_STORE } from '../../shared/event-details/featured.js';

import { renderPublicCatalogVariant } from '../../shared/translations/catalog-public-renderer.js';
import { cityDeadline } from '../../shared/event-details/city-detail-publication.js';
import { catalogPreviewContext,catalogPreviewReadContext } from '../../shared/translations/catalog-preview-context.js';
import translationPolicy from '../../content/city-translation-policy.json' with {type:'json'};
import { createBundledLocalizedSelector,productionLocalizedContext } from '../../shared/translations/catalog-runtime-release.js';
import { productionDemandContext } from '../../shared/translations/catalog-v2-demand.js';
import { sixLanguageProductionContext,sixLanguagePreviewContext,renderCatalogLanguageFallback,installSixLanguageHeader } from '../../shared/translations/catalog-six-language-ui.js';
import { readV2Demand } from '../../shared/translations/catalog-v2-demand.js';
import { TRANSLATION_V2_STORE } from '../../shared/translations/catalog-translation-migration.js';
import { TEST_TRANSLATION_V2_STORE } from '../../shared/translations/catalog-verified-publication.js';
import { appendPublicDemandControls } from '../../shared/translations/catalog-public-demand-client.js';
import { catalogPreviewSample,createCatalogTranslationPreview } from '../../shared/translations/catalog-translation-preview.js';
const assets = new Map();
async function readAsset(name) {
  if (!assets.has(name)) assets.set(name, readFile(path.join(process.cwd(), 'dist/event-detail-assets', name), 'utf8').catch(error => { assets.delete(name); throw error; }));
  return assets.get(name);
}

async function readLocalizedAsset(name) {
  return readFile(path.join(process.cwd(),'generated/ate-full-source',name),'utf8');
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

export function createEventDetailPage({ getStoreFn = getStore, loadAsset = readAsset, now = () => new Date(), publication = catalogManifest, policy = contentPolicy, previewOptions = {}, localizedCandidate = null, loadLocalizedAsset = readLocalizedAsset, runtimeEnv = process.env } = {}) {
  let cachedCityRaw,cachedCitySnapshot,cachedCityApprovals,cachedCityManifest;
  const bundledCandidate=createBundledLocalizedSelector({loadAsset:loadLocalizedAsset,translationPolicy,makeSample:catalogPreviewSample});
  const rehearsalCandidate=createBundledLocalizedSelector({loadAsset:loadLocalizedAsset,translationPolicy,makeSample:catalogPreviewSample,mode:'rehearsal'});
  const preview=createCatalogTranslationPreview({...previewOptions,getStoreFn,clock:now});
  return async (request,context) => {
    const url=new URL(request.url);
    const match = url.pathname.match(/^\/(?:(en|de|sk|pl|hu)\/)?udalosti\/([a-z0-9-]+)\/?$/);
    const slug = match?.[2], lang = match?.[1] || 'cs';
    const oldEvent = pilot.events.find(item => item.slug === slug);
    const translationPreview=CITY_DETAIL_SLUG.test(slug)&&catalogPreviewReadContext(url,context);
    if (!['GET', 'HEAD'].includes(request.method)&&!(translationPreview&&request.method==='POST'&&catalogPreviewContext(url,context))) return new Response(null,{status:405,headers:{Allow:'GET, HEAD'}});
    const notFound = () => new Response(request.method==='HEAD'?null:'Not found', { status: 404, headers: { 'X-Robots-Tag': 'noindex', 'Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store' } });
    if ((!oldEvent && !FEATURED_EVENT_SLUG.test(slug) && !CITY_DETAIL_SLUG.test(slug)) || !LANGUAGES.includes(lang)) return notFound();
    const seoRehearsal=url.searchParams.has('ate-seo');
    if(seoRehearsal&&!translationPreview)return notFound();
    try {
      const cityRoute=CITY_DETAIL_SLUG.test(slug);
      // One-date pages moved to the permanent page of their title.
      if(cityRoute&&!seoRehearsal&&request.method!=='POST'){
        const target=titleRouteOf(await loadAsset(TITLE_ROUTES_ASSET).catch(()=>''),slug,lang);
        if(target)return new Response(null,{status:301,headers:{Location:target,'Cache-Control':'public, max-age=0, must-revalidate','Netlify-CDN-Cache-Control':'public, max-age=300'}});
      }
      // Only trusted production context and an explicit flag can select a
      // production-marked immutable release. The rehearsal marker is rejected.
      const uiPreview=cityRoute&&!seoRehearsal&&sixLanguagePreviewContext(url,context);
      const sixUi=uiPreview||(cityRoute&&!seoRehearsal&&sixLanguageProductionContext(url,context,runtimeEnv));
      const selector=localizedCandidate||(uiPreview?rehearsalCandidate:productionLocalizedContext(url,context,runtimeEnv)?bundledCandidate:null);
      const candidateRoute=cityRoute&&!translationPreview&&!seoRehearsal&&(url.origin==='https://ajsee.cz'||uiPreview)&&typeof selector==='function';
      if(cityRoute&&lang!=='cs'&&!translationPreview&&!candidateRoute)return notFound();
      let citySnapshot=null;
      if(cityRoute){
        const raw=await loadAsset('catalog.json');
        if(raw!==cachedCityRaw){
          const parsed=JSON.parse(raw),effective=effectiveCatalogManifest(publication,parsed,policy,now());
          const approvals=catalogApprovalMap(effective);
          cachedCityRaw=raw;cachedCitySnapshot=parsed;cachedCityApprovals=approvals;cachedCityManifest=effective;
        }
        citySnapshot=cachedCitySnapshot;
      }
      const approval = !oldEvent && (lang === 'cs'||translationPreview||candidateRoute) ? (cityRoute?cachedCityApprovals.get(slug):catalogApprovalForSlug(publication,slug)) : null;
      if (approval) {
        const snapshot=citySnapshot||JSON.parse(await loadAsset('catalog.json'));
        const record=snapshot.version===1 && snapshot.records.find(row=>row.id===approval.id && row.slug===slug);
        if (!record) throw Error('Missing approved catalogue asset');
        if(translationPreview&&catalogCurrent(record,approval,now())){
          if(request.method!=='POST'&&!url.pathname.endsWith('/'))return Response.redirect(new URL(detailPath(slug,lang),request.url),301);
          return await preview({request,context,record,approval,manifest:cachedCityManifest,snapshot,lang,loadShell:l=>loadAsset(l+'.txt')});
        }
        const uiVerified=async current=>(uiPreview?rehearsalCandidate:bundledCandidate).getVerified({snapshot,manifest:cachedCityManifest,now:current,deployId:context.deploy.id});
        const withDemand=async(html,current,{fallback=false}={})=>{
          if(!cityRoute||(!uiPreview&&!productionDemandContext(url,context,runtimeEnv))||request.method==='HEAD')return html;
          const verified=await uiVerified(current);
          const source=verified.fullSourcesById.get(record.id);
          if(!source)return html;
          const languages=LANGUAGES.filter(l=>{
            if(sixUi ? (!fallback||l!==lang) : l===lang)return false;
            const sample=catalogPreviewSample({record,approval,source,lang:l,translationPolicy,now:current});
            return sample&&(sixUi?sample.demandPilot:(sample.source.partner[l]||sample.demandPilot));
          });
          return appendPublicDemandControls(html,{slug,lang,deployId:context.deploy.id,languages});
        };
        if(candidateRoute&&catalogCurrent(record,approval,now())){
          const current=now();
          const selection=await selector({record,approval,snapshot,manifest:cachedCityManifest,lang,now:current,deployId:context?.deploy?.id});
          if(selection){
            const {cluster,titleSources}=selection;
            if(cluster.record.id!==record.id||cluster.record.slug!==slug||
              !cluster.variants.has(lang)||!cluster.languages.includes(lang))throw Error('Invalid localized route candidate');
            if(!url.pathname.endsWith('/'))return Response.redirect(new URL(detailPath(slug,lang),request.url),301);
            const html=await withDemand(renderPublicCatalogVariant(await loadAsset(lang+'.txt'),cluster,lang,current,{titleSources,allUiLanguages:sixUi}),current);
            const seconds=Math.max(0,Math.min(pageCacheSeconds(record.event,current),
              Math.floor((cityDeadline(record.baseline)-+current)/1000),
              Math.floor((Date.parse(record.observedAt)+86400000-+current)/1000)));
            return new Response(request.method==='HEAD'?null:html,{status:200,headers:{
              'Content-Type':'text/html; charset=utf-8','Content-Language':lang,
              ...(uiPreview?{'X-Robots-Tag':'noindex, nofollow'}:{}),
              'Cache-Control':uiPreview?'no-store':'public, max-age=0, must-revalidate','Netlify-CDN-Cache-Control':uiPreview?'no-store':seconds?'public, durable, max-age='+seconds:'no-store',
              'X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin','X-Frame-Options':'SAMEORIGIN',
              'Permissions-Policy':'geolocation=(), microphone=(), camera=()'
            }});
          }
        }
        // Current, approved UI-only languages use a localized shell with the
        // original description or an exact completed V2 record. GET/HEAD
        // never claim a translation or call Azure. No sitemap/hreflang changes.
        if(sixUi&&candidateRoute&&lang!=='cs'&&catalogCurrent(record,approval,now())){
          if(!url.pathname.endsWith('/'))return Response.redirect(new URL(detailPath(slug,lang),request.url),301);
          const current=now(),verified=await uiVerified(current);
          const sample=catalogPreviewSample({record,approval,source:verified.fullSourcesById.get(record.id),lang,translationPolicy,now:current});
          if(!sample)return notFound();
          let translated=null;
          if(request.method==='GET'&&sample.demandPilot&&sample.key){
            try{
              const store=getStoreFn({name:uiPreview?TEST_TRANSLATION_V2_STORE:TRANSLATION_V2_STORE,consistency:'strong'});
              translated=(await readV2Demand({sample,store}))?.description||null;
            }catch{/* Preserve the original on unavailable or invalid cache. */}
          }
          let html=renderCatalogLanguageFallback(await loadAsset(lang+'.txt'),sample,lang,current,{translated,titleSources:verified.titleSources});
          if(!translated&&!sample.source.partner[lang])html=await withDemand(html,current,{fallback:true});
          return new Response(request.method==='HEAD'?null:html,{status:200,headers:{
            'Content-Type':'text/html; charset=utf-8','Content-Language':lang,'X-Robots-Tag':'noindex, nofollow',
            'Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
            'Referrer-Policy':'strict-origin-when-cross-origin','X-Frame-Options':'SAMEORIGIN',
            'Permissions-Policy':'geolocation=(), microphone=(), camera=()'
          }});
        }
        if(seoRehearsal||request.method==='POST'||lang!=='cs')return notFound();
        if (!url.pathname.endsWith('/')) return Response.redirect(new URL(detailPath(slug),request.url),301);
        const result=renderCatalogRecord(await loadAsset('cs.txt'),record,approval,now());
        const baselineHtml=result.indexable&&sixUi?installSixLanguageHeader(result.html,record,'cs'):result.html;
        return new Response(request.method==='HEAD'?null:result.indexable?await withDemand(baselineHtml,now(),{fallback:sixUi}):baselineHtml,{status:result.status||200,headers:{
          'Content-Type':'text/html; charset=utf-8','Content-Language':'cs',
          ...(!result.indexable||uiPreview?{'X-Robots-Tag':uiPreview?'noindex, nofollow':'noindex, follow'}:{}),
          'Cache-Control':uiPreview?'no-store':'public, max-age=0, must-revalidate','Netlify-CDN-Cache-Control':uiPreview?'no-store':result.seconds?'public, durable, max-age='+result.seconds:'no-store',
          'X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin','X-Frame-Options':'SAMEORIGIN',
          'Permissions-Policy':'geolocation=(), microphone=(), camera=()'
        }});
      }
      if(CITY_DETAIL_SLUG.test(slug)){
        if(seoRehearsal||lang!=='cs'||request.method==='POST')return notFound();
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
