import { registryForHistory,transitionCityRegistry } from './city-identity-registry.js';
import { validatePages } from './indexnow.js';
import { knownCityRoutes,validateCityRouteHistory } from './city-route-history.js';

export const HISTORY_STORE = 'sitemap-history-v1';
export const HISTORY_KEY = 'published';
export const HISTORY_MANIFEST = 'generated/sitemap-history/manifest.json';
export const HISTORY_BASELINE = 'generated/sitemap-history/baseline.json';
export const MAX_RETIRED = 1000;
export const RETIRED_TTL_DAYS = 90;

const publicationDayFormatter = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Prague', dateStyle: 'short' });

export function pragueDay(value) {
  const date = new Date(value);
  if (!Number.isFinite(+date)) throw Error('Invalid publication timestamp');
  return publicationDayFormatter.format(date);
}

function validateEntries(pages, day, allowEmpty = false) {
  if (!pages || typeof pages !== 'object' || Array.isArray(pages)) throw Error('Invalid history pages');
  if (allowEmpty && Object.keys(pages).length === 0) return pages;
  validatePages(Object.fromEntries(Object.entries(pages).map(([url, entry]) => {
    if (!entry || typeof entry !== 'object') throw Error('Invalid history entry');
    const date = entry.date;
    if (date !== null && (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        date > day || pragueDay(date + 'T12:00:00Z') !== date)) throw Error('Invalid history date: ' + url);
    return [url, entry.hash];
  })));
  return pages;
}

// These runtime-served details and derived HTML maps lack a reliable live
// modification timestamp. Keep their fingerprints, but do not publish dates.
export function omitAutomaticDate(url) {
  return /\/udalosti\//.test(new URL(url).pathname) ||
    /\/(?:sitemap|site-map|mapa-webu)\/?$/.test(new URL(url).pathname);
}

export function validateHistory(state) {
  if (!state || ![1,2].includes(state.version) || typeof state.deployId !== 'string' ||
      !state.deployId || typeof state.publishedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(state.publishedAt)) throw Error('Invalid stored history');
  if(state.cityDetailRoutes!==undefined)validateCityRouteHistory(state.cityDetailRoutes);
  const day = pragueDay(state.publishedAt);
  validateEntries(state.pages, day);
  if(state.cityRegistry!==undefined)registryForHistory(state,new Date(state.publishedAt));
  if (state.version === 2) {
    validateEntries(state.retired, day, true);
    for (const [url, entry] of Object.entries(state.retired)) {
      if (Object.hasOwn(state.pages,url)) throw Error('Overlapping history entries');
      if (entry.retiredAt !== undefined && (typeof entry.retiredAt !== 'string' ||
          !/^\d{4}-\d{2}-\d{2}$/.test(entry.retiredAt) || entry.retiredAt > day ||
          pragueDay(entry.retiredAt+'T12:00:00Z') !== entry.retiredAt)) throw Error('Invalid retirement date: '+url);
    }
  }
  return state;
}

// Retirement is a bounded convenience for editorial URLs, not a full archive.
function retainedEntries(entries, day) {
  const cutoff = new Date(Date.parse(day+'T00:00:00Z')-RETIRED_TTL_DAYS*86400000).toISOString().slice(0,10);
  return Object.fromEntries(Object.entries(entries)
    .filter(([url,entry])=>!omitAutomaticDate(url) && (entry.retiredAt||day)>=cutoff)
    .map(([url,entry])=>[url,{hash:entry.hash,date:entry.date,retiredAt:entry.retiredAt||day}])
    .sort(([a,x],[b,y])=>y.retiredAt.localeCompare(x.retiredAt)||a.localeCompare(b))
    .slice(0,MAX_RETIRED));
}

// A first observation preserves known registry dates and unknowns. A returning
// URL is compared with its last observed hash, not treated as a new page.
export function projectHistory(previous, current, observedAt) {
  const day = pragueDay(observedAt);
  validateEntries(current, day);
  if (previous) {
    validateHistory(previous);
    if (Date.parse(observedAt)<Date.parse(previous.publishedAt)) throw Error('History observation predates recorded publication');
  }
  const pages = {}, retired = retainedEntries(previous?.retired || {}, day);
  const counts = { initial:0, unchanged:0, changed:0, added:0, removed:0, returned:0 };
  for (const [url, entry] of Object.entries(current)) {
    const active = previous?.pages[url], old = active || retired[url];
    let date;
    if (!previous) { date=entry.date; counts.initial++; }
    else if (old?.hash === entry.hash) { date=old.date; counts.unchanged++; }
    else { date=day; counts[old?'changed':'added']++; }
    if (!active && old) counts.returned++;
    pages[url] = { hash:entry.hash, date:omitAutomaticDate(url)?null:date };
    delete retired[url];
  }
  for (const [url, entry] of Object.entries(previous?.pages || {})) {
    if (!Object.hasOwn(current,url)) {
      if (!omitAutomaticDate(url)) retired[url]={hash:entry.hash,date:entry.date,retiredAt:day};
      counts.removed++;
    }
  }
  const bounded=retainedEntries(retired,day);
  validateEntries(bounded,day,true);
  return { pages, retired:bounded, counts };
}

// Only a defective baseline may fall back. Invalid current manifests must
// still fail the build; the public registry dates remain untouched in shadow mode.
export function projectWithFallback(previous,current,observedAt) {
  validateEntries(current,pragueDay(observedAt));
  try {
    return { proposal:projectHistory(previous,current,observedAt), baseline:previous, fallback:false };
  } catch (error) {
    if (!previous) throw error;
    return { proposal:projectHistory(null,current,observedAt),baseline:null,fallback:true };
  }
}

export function nextHistory(previous, manifest, { id, publishedAt }) {
  if (typeof id !== 'string' || !id || typeof publishedAt !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T/.test(publishedAt)) throw Error('Missing published deploy identity');
  if (manifest.version !== 2 || manifest.deployId !== id ||
      typeof manifest.observedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(manifest.observedAt) ||
      !Number.isFinite(Date.parse(manifest.observedAt)) ||
      Date.parse(manifest.observedAt) > Date.parse(publishedAt)) throw Error('History manifest deploy identity or timestamp mismatch');
  pragueDay(publishedAt);
  if (previous) {
    validateHistory(previous);
    if (previous.deployId === id || Date.parse(previous.publishedAt) >= Date.parse(publishedAt)) return null;
    // A build older than the stored publication is unsafe to project against.
    if (Date.parse(manifest.observedAt) < Date.parse(previous.publishedAt)) throw Error('History build predates latest recorded publication');
  }
  const { pages, retired, counts } = projectHistory(previous, manifest.pages, manifest.observedAt);
  const cityDetailRoutes=knownCityRoutes(previous,pages);
  const cityRegistry=transitionCityRegistry(previous,manifest.cityRegistry,pages,new Date(manifest.observedAt));
  const routeHistory={...(cityDetailRoutes.length?{cityDetailRoutes}:{}),...(cityRegistry?{cityRegistry}:{})};
  if(manifest.activation){
    // Persist the dates actually shipped in the immutable public file, not
    // a later recomputation against a potentially different Blob baseline.
    const mode=manifest.activation.mode;
    if(!['history','live-floor','emergency'].includes(mode)||
       (mode==='emergency'?(manifest.activation.floorDeployId!==null||!manifest.activation.storedFloorDeployId):!manifest.activation.floorDeployId)||
       (mode==='history'&&manifest.baselineDeployId!==manifest.activation.floorDeployId)||
       (mode!=='history'&&manifest.baselineDeployId)) throw Error('Invalid sitemap activation metadata');
    if(manifest.activation.storedFloorDeployId && manifest.activation.storedFloorDeployId!==previous?.deployId)
      throw Error('Stored date floor changed before publication');
    validateEntries(manifest.proposed,pragueDay(manifest.observedAt));
    if(Object.keys(manifest.proposed).length!==Object.keys(pages).length) throw Error('Published sitemap coverage mismatch');
    for(const [url,entry] of Object.entries(pages)){
      const actual=manifest.proposed[url];
      if(!Object.hasOwn(manifest.proposed,url)||actual.hash!==entry.hash||
         (omitAutomaticDate(url)&&actual.date!==null)||
         (!omitAutomaticDate(url)&&[previous?.pages[url]?.date,previous?.retired?.[url]?.date,manifest.pages[url].date].some(date=>date&&(!actual.date||actual.date<date)))) throw Error('Published sitemap date or fingerprint mismatch: '+url);
      if(mode==='history'&&manifest.baselineDeployId===previous?.deployId&&entry.date&&(!actual.date||actual.date<entry.date)) throw Error('Published sitemap predates verified projection: '+url);
    }
    return {state:{version:2,deployId:id,publishedAt,pages:manifest.proposed,retired,...routeHistory,activation:{mode,baselineMatched:manifest.baselineDeployId===(previous?.deployId||null)}},counts};
  }
  return { state: { version:2, deployId:id, publishedAt, pages, retired, ...routeHistory }, counts };
}
