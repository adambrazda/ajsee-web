import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { catalogSlug, validateReviewCohort, reconcileCatalogCohort } from '../shared/event-details/catalog-cohort.js';
const now = new Date('2026-12-14T22:00:00Z'), stamp = now.toISOString();
const registry = JSON.parse(readFileSync(new URL('../content/catalog-review-cohort.json',import.meta.url)));
const entry = { id:'smsticket-test', provider:'smsticket', title:'Koncert', city:'Brno', venue:'Sál', date:'2027-01-10', time:'19:00', category:'concert', reviewFlags:[] };
const row = { id:entry.id, partner:entry.provider, title:{cs:entry.title}, date:entry.date,time:entry.time,datetime:entry.date+'T'+entry.time+':00',
  location:{city:entry.city,country:'CZ'},venue:{name:entry.venue,city:entry.city},
  tickets:'https://www.smsticket.cz/vstupenky/1?a_box=example', categories:['Hudba'],category:'music' };
const cohort = (...entries) => ({...registry, entries});
const sms = (events, extra={}) => ({events,count:events.length,syncedAt:stamp,lastSyncAttemptAt:stamp,lastSyncStatus:'ok',...extra});
const status = (events, extra={}) => reconcileCatalogCohort(cohort(entry),{smsticket:sms(events,extra)},{now}).entries[0];

test('the frozen cohort records the 50 reviewed candidate IDs without publication approval',()=>{
  validateReviewCohort(registry);
  assert.equal(registry.entries.length,50);
  assert.equal(registry.entries.filter(e=>e.reviewFlags.length).length,9);
  assert.equal(new Set(registry.entries.map(e=>catalogSlug(e.id))).size,50);
  assert.equal(registry.entries.filter(e=>e.provider==='smsticket').length,25);
  assert.throws(()=>validateReviewCohort({...registry,publicationApproved:true}));
  assert.throws(()=>validateReviewCohort(cohort(entry,entry)));
});
test('fixed identity remains stable when a verified occurrence changes date or name',()=>{
  const before = status([row]);
  assert.equal(before.state,'unchanged');
  const after = status([{...row,title:{cs:'Koncert II'},date:'2027-01-11',datetime:'2027-01-11T19:00:00'}]);
  assert.equal(after.state,'changed');
  assert.deepEqual(after.changes,['title','date']);
  assert.equal(before.proposedPath,after.proposedPath);
  assert.equal(after.publicationApproved,false);
});
test('missing, stale, duplicate and explicit cancellation remain different outcomes',()=>{
  assert.equal(status([{...row,id:'smsticket-other'}]).state,'missing');
  assert.equal(status([row],{lastSyncStatus:'retained'}).state,'source-unverified');
  assert.equal(status([row,row]).state,'duplicate-id');
  const cancelled = status([{...row,saleStatus:'cancelled',date:null,datetime:null}]);
  assert.equal(cancelled.state,'cancelled');
  assert.equal(cancelled.current,null);
  assert.equal(cancelled.baseline.date,entry.date);
  assert.equal(status([{...row,saleStatus:'postponed'}]).state,'postponed');
  assert.equal(status([{...row,saleStatus:'offsale'}]).state,'sale-review');
  assert.equal(status([{...row,tickets:'https://example.test/'}]).state,'invalid-current-record');
});
test('a fresh merged Colosseum feed cannot certify a stale Czech market',()=>{
  const c={...entry,id:'colosseumticket-test',provider:'colosseumticket'};
  const cr={...row,id:c.id,partner:c.provider,sourceMarket:'CZ',tickets:'https://www.colosseumticket.cz/event?a_box=example',categories:['Hudba'],types:['Koncert'],genres:['Pop']};
  const feed={events:[cr],count:1,generatedAt:stamp,markets:{CZ:{market:'CZ',count:1,sourceUrl:'https://example.test/feed',generatedAt:'2026-12-13T20:00:00Z'}}};
  assert.equal(reconcileCatalogCohort(cohort(c),{colosseumticket:feed},{now}).entries[0].state,'source-unverified');
  feed.markets.CZ.generatedAt=stamp;
  const report=reconcileCatalogCohort(cohort(c),{colosseumticket:feed},{now});
  assert.equal(report.entries[0].state,'unchanged');
  assert.equal(report.publicationApproved,false);
  assert.equal(reconcileCatalogCohort(cohort(c),{colosseumticket:{...feed,events:[{...cr,sourceMarket:'SK'}]}},{now}).entries[0].state,'source-mismatch');
});
test('passing a date does not replace the registered ID; past is not cancellation',()=>{
  const later=new Date('2027-01-11T12:00:00Z'), s=later.toISOString();
  const report=reconcileCatalogCohort(cohort(entry),{smsticket:sms([row],{syncedAt:s,lastSyncAttemptAt:s})},{now:later});
  assert.equal(report.entries[0].state,'past');
  assert.equal(report.entries[0].baselinePast,true);
  assert.equal(report.count,1);
});
