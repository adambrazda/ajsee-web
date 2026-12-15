// Production-capable contract, default disabled. No approval inferred from a feed,
// preview, or the absence of warnings. Build and HTTP share the same eligibility.
import { cityBackLink,CITY_DETAIL_CSS,installCityBack } from './city-visuals.js';
import { createHash } from 'node:crypto';
import { ORIGIN, detailPath, freshTimestamp, localDateTime, pageCacheSeconds } from './state.js';
import { HEAD_TOKEN, BODY_TOKEN, renderEventPage } from './page.js';
import { skipLinkMarkup } from '../page-accessibility.js';
import { escapeHtml as e } from '../../scripts/event-detail-pilot.mjs';
import { isHomeFeaturedTicketUrl } from '../../src/home-featured-selection.js';

import { cityDetailSlug,cityApprovalValid,cityDetailCurrent,cityDeadline,cityLifecycle } from './city-detail-publication.js';

const TTL = 24 * 60 * 60 * 1000;
const slugFor = id => 'tip-' + createHash('sha256').update(id).digest('hex').slice(0,20);
const text = s => typeof s === 'string' && s.trim() === s && !!s && !/[<>]/.test(s);
export function validateCatalogApprovals(manifest) {
  if (![1,2].includes(manifest?.version) || typeof manifest.enabled !== 'boolean' || !Array.isArray(manifest.entries) || manifest.entries.length > (manifest.version===2?5000:50) ||
      (!manifest.enabled && manifest.entries.length)) throw Error('Invalid catalogue publication manifest');
  const ids = new Set();
  for (const a of manifest.entries) {
    if (!text(a?.id) || !(manifest.version===2?/^(smsticket|colosseumticket|ticketmaster)-[a-zA-Z0-9_-]+$/:/^(smsticket|colosseumticket)-[a-zA-Z0-9_-]+$/).test(a.id) || ids.has(a.id) ||
        !text(a.description) || a.description.length < (manifest.version===2&&(a.partnerContent||a.automatic===true)?80:200) || a.description.length > 2000 ||
        !text(a.rightsRef) || a.rightsRef.length > 160 || !Number.isFinite(Date.parse(a.approvedAt)) ||
        (a.automatic===true ? (manifest.version!==2||a.editorialApproved!==false||a.identityReviewed!==false) : (a.editorialApproved!==true||a.identityReviewed!==true)) || a.rightsConfirmed !== true || (manifest.version===1&&(a.baseline!==undefined||a.partnerContent!==undefined)) || (manifest.version===2&&(!cityApprovalValid(a)||a.description===a.baseline.title||a.description.includes('Testovací náhled')))) throw Error('Invalid catalogue approval');
    ids.add(a.id);
  }
  return manifest;
}
export function catalogApprovalMap(manifest){
  validateCatalogApprovals(manifest);
  return new Map(manifest.enabled?manifest.entries.map(a=>[manifest.version===2?cityDetailSlug(a.id):slugFor(a.id),a]):[]);
}
export function catalogApprovalForSlug(manifest, slug) {
  validateCatalogApprovals(manifest);
  return manifest.enabled ? manifest.entries.find(a => (manifest.version===2?cityDetailSlug(a.id):slugFor(a.id)) === slug) : undefined;
}

export function buildCatalogRecords(manifest, cohort, report, plan, seeds, now = new Date()) {
  validateCatalogApprovals(manifest);
  if (!manifest.enabled) return {version:1,records:[]};
  if(manifest.version!==1)throw Error('City details use the city publication builder');
  const known = new Map(cohort.entries.map(x=>[x.id,x]));
  const checked = new Map(report.entries.map(x=>[x.id,x]));
  const eligible = new Set(plan.candidates.map(x=>x.id));
  const records = manifest.entries.map(approval=>{
    const original = known.get(approval.id), entry = checked.get(approval.id);
    if (!original || !entry || original.reviewFlags.length || entry.slug !== slugFor(approval.id) ||
        +new Date(approval.approvedAt) > +now) throw Error('Approval not eligible for this review cohort');
    const baseline = entry.baseline;
    if (approval.description === baseline.title || approval.description.includes('Testovací náhled')) throw Error('Missing original editorial content');
    const seed = eligible.has(approval.id) ? seeds.get(approval.id) : null;
    const record = {id:approval.id,slug:entry.slug,baseline,observedAt:entry.observedAt,approvedAt:approval.approvedAt,
      state:seed ? 'current' : 'held',event:seed ? {...seed,descriptions:{cs:approval.description}} : null};
    if (seed && !catalogCurrent(record, approval, now)) throw Error('Invalid current catalogue record');
    return record;
  });
  return {version:1,records};
}

export function catalogCurrent(record, approval, now = new Date()) {
  if(approval?.baseline)return (!approval.automatic||!!approval.partnerContent)&&cityDetailCurrent(record,approval,now);
  const event = record?.event, b = record?.baseline;
  return !!(approval && record?.id === approval.id && record.slug === slugFor(approval.id) &&
    record.approvedAt === approval.approvedAt && Date.parse(approval.approvedAt) <= +now &&
    record.state === 'current' && event?.featured === true && event.id === record.id && event.slug === record.slug &&
    event.partner === approval.id.split('-')[0] && event.status === 'scheduled' && b &&
    event.title === b.title && event.category === b.category && event.venue?.country === 'CZ' &&
    event.venue.name === b.venue && event.venue.city === b.city &&
    localDateTime(b.date+'T'+b.time+':00') === event.startDate && Date.parse(event.startDate) > +now &&
    freshTimestamp(record.observedAt,now,TTL) && event.lastVerifiedAt === record.observedAt &&
    event.descriptions?.cs === approval.description && event.image?.url === ORIGIN+'/images/fallbacks/concert0.jpg' &&
    isHomeFeaturedTicketUrl(event));
}
// Deliberately generic for withdrawn rights or long-expired routes. No event
// content or commercial data survives in a tombstone response.
export function renderCatalogGone(shell){
  if(!shell.includes(HEAD_TOKEN)||!shell.includes(BODY_TOKEN))throw Error('Incomplete catalogue shell');
  const head='<title>Událost již není v nabídce | AJSEE</title><meta name="robots" content="noindex, follow">';
  const body='<main id="main" class="detail-main" tabindex="-1" data-ajsee-main><div class="detail-container"><h1>Událost již není v nabídce</h1><p>Tento detail již není dostupný. Prohlédněte si aktuální nabídku událostí.</p><p><a href="/events">Aktuální události</a></p></div></main>';
  return {html:shell.replace(HEAD_TOKEN,()=>head).replace(BODY_TOKEN,()=>body).replace(/<body\b[^>]*>/i,tag=>tag+skipLinkMarkup('cs')),indexable:false,seconds:0,status:410};
}
export function renderCatalogRecord(shell, record, approval, now = new Date()) {
  if (!approval || record?.id !== approval.id || record.slug !== (approval.baseline?cityDetailSlug(approval.id):slugFor(approval.id)) ||
      !record.baseline || !shell.includes(HEAD_TOKEN) || !shell.includes(BODY_TOKEN)) throw Error('Invalid catalogue route');
  const lifecycle=approval.baseline?cityLifecycle(record,approval,now):null;
  if(lifecycle==='gone')return renderCatalogGone(shell);
  const indexable = catalogCurrent(record,approval,now);
  if (indexable) {
    const event=record.event;
    const html=renderEventPage(shell,event,null,{lang:'cs',now,catalog:true,citySlug:approval.baseline?.citySlug});
    const seconds=Math.max(0,Math.min(pageCacheSeconds(event,now),Math.floor(((approval.baseline?cityDeadline(approval.baseline):Date.parse(event.startDate))-+now)/1000),
      Math.floor((Date.parse(record.observedAt)+TTL-+now)/1000)));
    return {html,indexable,seconds,status:200};
  }
  const b=record.baseline;
  const back=cityBackLink(b.citySlug);
  const head='<title>'+e(b.title)+' | AJSEE</title><meta name="robots" content="noindex, follow"><link rel="canonical" href="'+ORIGIN+detailPath(record.slug)+'">'+(back?CITY_DETAIL_CSS:'');
  const body='<main id="main" class="detail-main" tabindex="-1" data-ajsee-main><div class="detail-container">'+back+'<h1 class="detail-title">'+e(b.title)+'</h1><p class="detail-status" role="status">'+(lifecycle==='archived'?'Původně plánovaný termín již uplynul. Konání akce tím nepotvrzujeme.':'Aktuální termín a prodej vstupenek nyní nejsou potvrzeny.')+'</p><p>Původní záznam: '+e(b.venue)+', '+e(b.city)+' · '+e(b.date)+' '+e(b.time)+(b.endDate?' – '+e(b.endDate):'')+'.</p><p><a class="detail-text-link" href="/events">Prozkoumat aktuální nabídku událostí</a></p></div></main>'+(back?'<script>('+installCityBack.toString()+')(document);</script>':'');
  return {html:shell.replace(HEAD_TOKEN,()=>head).replace(BODY_TOKEN,()=>body).replace(/<body\b[^>]*>/i,tag=>tag+skipLinkMarkup('cs')),indexable:false,seconds:0,status:200};
}
