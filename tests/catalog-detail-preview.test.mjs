import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { previewSeed, renderCatalogPreview, reviewFlags, PREVIEW_ROOT, fixedPreviewEntry } from '../scripts/build-catalog-detail-preview.mjs';
import { HEAD_TOKEN, BODY_TOKEN } from '../shared/event-details/page.js';

const now = new Date('2026-12-14T20:00:00Z');
const candidate = { id: 'smsticket-1', provider: 'smsticket', title: 'Koncert <script>alert(1)</script>', city: 'Brno', venue: 'Sál', date: '2027-01-10', time: '19:00', category: 'concert' };
const row = { id: candidate.id, partner: candidate.provider, title: {cs: candidate.title}, description: {cs:'NEPUBLIKOVAT'}, image:'https://example.test/partner.jpg', date:candidate.date, time:candidate.time, location:{city:'Brno',country:'CZ'}, venue:{name:'Sál',city:'Brno'}, tickets:'https://www.smsticket.cz/vstupenky/1?a_box=preserved', category:'music', categories:['Hudba'] };
const shell = '<!doctype html><html lang="cs"><head>' + HEAD_TOKEN + '</head><body><header></header>' + BODY_TOKEN + '</body></html>';

test('preview renders factual Czech HTML, safe affiliate CTA and schema without promoting unapproved assets or alternate routes', () => {
  const seed = previewSeed(candidate, row, now.toISOString(), now);
  const doc = new JSDOM(renderCatalogPreview(shell, seed, [], now)).window.document;
  assert.equal(doc.querySelector('meta[name=robots]').content, 'noindex, nofollow');
  assert.equal(doc.querySelector('link[rel=canonical]'), null);
  assert.equal(doc.querySelector('link[hreflang]'), null);
  assert.equal(doc.querySelector('.detail-languages'), null);
  assert.equal(doc.querySelector('h1').textContent.replace(/\s+/g,' '), candidate.title);
  assert.equal(doc.querySelector('.detail-cta').getAttribute('href'), row.tickets);
  assert.equal(doc.querySelector('time').dateTime, '2027-01-10T19:00:00+01:00');
  assert.ok(doc.querySelector('a[href="' + PREVIEW_ROOT + '"]'));
  assert.ok(!doc.documentElement.outerHTML.includes('NEPUBLIKOVAT'));
  assert.ok(!doc.documentElement.outerHTML.includes('example.test/partner.jpg'));
  const schema = JSON.parse(doc.querySelector('script[type="application/ld+json"]').textContent)['@graph'][0];
  assert.equal(schema.startDate, seed.startDate);
  assert.equal(schema.url, undefined);
  assert.equal(schema.image, undefined);
  assert.equal(schema.offers, undefined);
  doc.defaultView.close();
});

test('rejects invalid seller, mismatched id and stale observation; flags questionable categories', () => {
  assert.throws(() => previewSeed(candidate, {...row, tickets:'https://example.test'}, now.toISOString(), now), /Invalid candidate source/);
  assert.throws(() => previewSeed(candidate, {...row, id:'other'}, now.toISOString(), now), /Invalid candidate source/);
  assert.throws(() => previewSeed(candidate, row, '2026-12-10T00:00:00Z', now), /Invalid candidate source/);
  assert.ok(reviewFlags({...candidate, title:'Wired Up – výroba bonsaje z drátů'}).length);
  assert.ok(reviewFlags({...candidate, title:'Prague International Chess Festival 2027 – Round 1', category:'festival'}).length);
  assert.ok(!reviewFlags(candidate).length);
});

test('fixed preview retains the registered route but suppresses unverified or changed ticket offers',()=>{
  const seed = previewSeed(candidate,row,now.toISOString(),now);
  const entry={id:candidate.id,provider:candidate.provider,slug:seed.slug,baseline:candidate,current:candidate,observedAt:now.toISOString(),state:'unchanged'};
  const ok=fixedPreviewEntry(shell,entry,row,now);
  assert.equal(ok.detail,true);
  assert.ok(ok.html.includes(row.tickets));
  for (const state of ['missing','source-unverified','changed','cancelled','postponed','sale-review','past','duplicate-id']) {
    const result=fixedPreviewEntry(shell,{...entry,state},undefined,now);
    const doc=new JSDOM(result.html).window.document;
    assert.equal(result.detail,false);
    assert.equal(result.state,state);
    assert.equal(doc.querySelector('meta[name=robots]').content,'noindex, nofollow');
    assert.equal(doc.querySelectorAll('a').length,1);
    assert.equal(doc.querySelector('a').getAttribute('href'),PREVIEW_ROOT);
    assert.equal(doc.querySelector('script[type="application/ld+json"]'),null);
    assert.ok(!result.html.includes(row.tickets));
    assert.equal(doc.querySelector('h1').textContent,candidate.title);
    doc.defaultView.close();
  }
  const past=fixedPreviewEntry(shell,entry,row,new Date('2027-01-10T18:01:00Z'));
  assert.equal(past.state,'started');
  assert.equal(past.detail,false);
});
