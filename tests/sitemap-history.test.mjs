import test from 'node:test';
import assert from 'node:assert/strict';
import { nextHistory, pragueDay, projectHistory, omitAutomaticDate } from '../shared/sitemap-history.js';
import { createHistoryRecorder } from '../netlify/functions/register-sitemap-history.js';
import { historyFingerprint } from '../scripts/build-sitemap-history.mjs';
import { fingerprint } from '../scripts/build-indexnow.mjs';

const a = 'https://ajsee.cz/events', b = 'https://ajsee.cz/en/events/', c = 'https://ajsee.cz/blog';
const h = 'a'.repeat(64), k = 'b'.repeat(64);
const event = (id, publishedAt) => ({ id, publishedAt, context: 'production', state: 'ready' });
const first = event('one','2026-12-03T20:00:00Z'), second = event('two','2026-12-03T23:30:00Z');
const manifest = { version:2, pages:{[a]:{hash:h,date:'2026-12-02'},[b]:{hash:h,date:null}} };
const forDeploy = (m,d,observedAt=d.publishedAt) => ({...m,version:2,deployId:d.id,observedAt});

test('initial observation preserves known dates and unknowns; later changes use Prague publication date', () => {
  const initial = nextHistory(null, forDeploy(manifest,first), first);
  assert.deepEqual(initial.state.pages, manifest.pages);
  assert.equal(pragueDay(second.publishedAt),'2026-12-04');
  const candidate = { version:1, pages:{ [a]:{hash:h,date:'2026-12-03'},[b]:{hash:k,date:null},[c]:{hash:h,date:null} } };
  const result = nextHistory(initial.state,forDeploy(candidate,second),second);
  assert.deepEqual(result.state.pages,{[a]:{hash:h,date:'2026-12-02'},[b]:{hash:k,date:'2026-12-04'},[c]:{hash:h,date:'2026-12-04'}});
  assert.deepEqual(result.counts,{initial:0,unchanged:1,changed:1,added:1,removed:0,returned:0});
  assert.equal(nextHistory(result.state,forDeploy(manifest,first),first),null);
  assert.equal(nextHistory(result.state,forDeploy(candidate,second),second),null);
  const third=event('three','2026-12-05T00:00:00Z');
  const removed=nextHistory(result.state,forDeploy(manifest,third),third);
  assert.equal(removed.counts.removed,1);
  assert.equal(Object.hasOwn(removed.state.pages,c),false);
  assert.equal(removed.state.retired[c].date,'2026-12-04');
  const returned=projectHistory(removed.state,candidate,'2026-12-10T00:00:00Z');
  assert.equal(returned.pages[c].date,'2026-12-04');
  assert.equal(returned.counts.returned,1);
  assert.throws(()=>nextHistory(null,forDeploy({pages:{[a]:{hash:h,date:'2026-02-30'}}},first),first));
  assert.throws(()=>nextHistory(null,forDeploy({pages:{[a]:{hash:h,date:'2026-12-04'}}},first),first));
});

test('verification note alone is ignored, but actual price and content links are significant', () => {
  const url = 'https://ajsee.cz/udalosti/test/';
  const html = (date, price='100', href='/events') => '<html><head><title>Test</title><link rel="canonical" href="'+url+'"></head><body><main><h1>Event</h1><p class="detail-price">'+price+'</p><p class="detail-price-note">Verified '+date+'</p><a href="'+href+'">More</a></main></body></html>';
  assert.equal(historyFingerprint(html('1'),url),historyFingerprint(html('2'),url));
  assert.notEqual(fingerprint(html('1'),url),fingerprint(html('2'),url));
  assert.notEqual(historyFingerprint(html('1'),url),historyFingerprint(html('1','200'),url));
  assert.notEqual(historyFingerprint(html('1'),url),historyFingerprint(html('1','100','/blog'),url));
});

test('recorder ignores previews and unpublished deploys, is idempotent and uses compare-and-swap', async () => {
  let state=null,etag=0,loads=0,writes=0,conflict=true;
  const store = {
    async getWithMetadata(){return state?{data:structuredClone(state),etag:String(etag)}:null;},
    async setJSON(_key,data,opts){
      writes++;
      if(conflict){conflict=false;return {modified:false};}
      if(state) assert.equal(opts.onlyIfMatch,String(etag)); else assert.equal(opts.onlyIfNew,true);
      state=structuredClone(data);etag++;return {modified:true};
    }
  };
  let artifact=forDeploy(manifest,first);
  const run=createHistoryRecorder({getStoreFn:()=>store,loadManifest:async()=>{loads++;return JSON.stringify(artifact);},log:{info(){}}});
  for(const deploy of [{...first,context:'deploy-preview'},{...first,context:'branch-deploy'},{...first,publishedAt:null},{...first,state:'error'}]) assert.equal((await run({deploy})).status,'skipped-unpublished');
  assert.equal(loads,0);assert.equal(writes,0);
  assert.equal((await run({deploy:first})).status,'recorded');
  assert.equal(writes,2);
  assert.equal((await run({deploy:first})).status,'unchanged-deploy');
  assert.equal(writes,2);
  await assert.rejects(run({deploy:second}),/identity/);
  artifact=forDeploy(manifest,second);
  assert.equal((await run({deploy:second})).unchanged,2);
  artifact=forDeploy(manifest,first);
  assert.equal((await run({deploy:first})).status,'unchanged-deploy');
  assert.equal(writes,3);
});

test('v1 migration, build day across midnight and undated runtime routes',()=>{
  const legacy={version:1,deployId:first.id,publishedAt:first.publishedAt,pages:manifest.pages};
  const tip='https://ajsee.cz/udalosti/tip-test/', map='https://ajsee.cz/sitemap';
  const candidate={pages:{[a]:{hash:k,date:'2026-12-02'},[tip]:{hash:h,date:'2026-12-02'},[map]:{hash:h,date:null}}};
  const observedAt='2026-12-03T22:59:00Z';
  const next=nextHistory(legacy,forDeploy(candidate,second,observedAt),second);
  assert.equal(next.state.pages[a].date,'2026-12-03');
  for(const url of [tip,map]){assert.equal(omitAutomaticDate(url),true);assert.equal(next.state.pages[url].date,null);}
  assert.throws(()=>nextHistory(legacy,forDeploy(candidate,second,'2026-12-03T19:00:00Z'),second),/predates/);
});
