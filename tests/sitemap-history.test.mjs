import test from 'node:test';
import assert from 'node:assert/strict';
import { nextHistory, pragueDay, projectHistory, omitAutomaticDate, projectWithFallback, MAX_RETIRED } from '../shared/sitemap-history.js';
import { createHistoryRecorder, summarizePublishedDelta } from '../netlify/functions/register-sitemap-history.js';
import { historyFingerprint } from '../scripts/build-sitemap-history.mjs';
import { fingerprint } from '../scripts/build-indexnow.mjs';
import { readBaseline } from '../plugins/sitemap-history-reader/read-baseline.js';
import * as historyPlugin from '../plugins/sitemap-history-reader/index.js';
import { HISTORY_BASELINE } from '../shared/sitemap-history.js';
import publishedDeploy from '../netlify/functions/published-deploy.js';
import { readPublishedDeploy, PUBLISHED_DEPLOY_URL } from '../shared/published-deploy.js';

const a = 'https://ajsee.cz/events', b = 'https://ajsee.cz/en/events/', c = 'https://ajsee.cz/blog';
const h = 'a'.repeat(64), k = 'b'.repeat(64);
const event = (id, publishedAt) => ({ id, publishedAt, context: 'production', state: 'ready' });
const first = event('one','2026-12-03T20:00:00Z'), second = event('two','2026-12-03T23:30:00Z');
const manifest = { version:2, pages:{[a]:{hash:h,date:'2026-12-02'},[b]:{hash:h,date:null}} };
const forDeploy = (m,d,observedAt=d.publishedAt) => ({...m,version:2,deployId:d.id,observedAt});

test('initial observation preserves known dates and unknowns; later changes use Prague observation date', () => {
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
  const returned=projectHistory(removed.state,candidate.pages,'2026-12-10T00:00:00Z');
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
  const infos=[];
  const store = {
    async getWithMetadata(){return state?{data:structuredClone(state),etag:String(etag)}:null;},
    async set(_key,body,opts){
      const data=JSON.parse(body);
      writes++;
      if(conflict){conflict=false;return {modified:false};}
      if(state) assert.equal(opts.onlyIfMatch,String(etag)); else assert.equal(opts.onlyIfNew,true);
      state=structuredClone(data);etag++;return {modified:true,etag:String(etag)};
    }
  };
  let artifact=forDeploy(manifest,first);
  const run=createHistoryRecorder({getStoreFn:()=>store,loadManifest:async()=>{loads++;return JSON.stringify(artifact);},log:{info(...args){infos.push(args);}}});
  for(const deploy of [{...first,context:'deploy-preview'},{...first,context:'branch-deploy'},{...first,publishedAt:null},{...first,state:'error'}]) assert.equal((await run({deploy})).status,'skipped-unpublished');
  assert.equal(loads,0);assert.equal(writes,0);
  await assert.rejects(run({deploy:first}),/uncertain write/);
  assert.equal(writes,1);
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
  const deltas=infos.filter(([label])=>label==='[sitemap-history] published delta');
  assert.equal(deltas.length,2); // one per successful CAS, none for skips or conflicts
  assert.deepEqual(deltas[0][1],{deploy:first.id,initial:true,total:2});
  assert.equal(deltas[1][1].changedContent.count,0);
});

test('recorder retries after a concurrent deployment moved the history',async()=>{
  const initial=nextHistory(null,forDeploy(manifest,first),first).state;
  let entry=null,etag=0,writes=0;
  const store={
    async getWithMetadata(_key,opts){return entry?{...entry,data:opts?.type==='text'?JSON.stringify(entry.data):structuredClone(entry.data)}:null;},
    async set(_key,body,opts){
      if(++writes===1){entry={data:initial,etag:String(++etag)};return {modified:false};}
      assert.equal(opts.onlyIfMatch,entry.etag);entry={data:JSON.parse(body),metadata:opts.metadata,etag:String(++etag)};return {modified:true,etag:entry.etag};
    }
  };
  const run=createHistoryRecorder({getStoreFn:()=>store,loadManifest:async()=>JSON.stringify(forDeploy(manifest,second)),log:{info(){}}});
  assert.equal((await run({deploy:second})).status,'recorded');
  assert.equal(writes,2);assert.equal(entry.data.deployId,second.id);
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

test('build reader clears stale files, only reads allowed contexts and falls back on failure',async()=>{
  const legacy={version:1,deployId:first.id,publishedAt:first.publishedAt,pages:manifest.pages};
  let file='stale',reads=0,broken=false;
  const io={async rm(p){assert.equal(p,HISTORY_BASELINE);file=null;},async mkdir(){},async writeFile(p,value){assert.equal(p,HISTORY_BASELINE);file=value;}};
  const getStoreFn=opts=>{assert.equal(opts.consistency,'strong');return {async get(key,options){reads++;assert.equal(key,'published');assert.equal(options.type,'json');if(broken) throw Error('unavailable');return legacy;}};};
  const log={info(){},warn(){}};
  const readPublished=async()=>first.id;
  for(const context of ['branch-deploy','dev']){
    file='stale';await readBaseline({env:{CONTEXT:context,DEPLOY_ID:'next'},io,getStoreFn,log,readPublished});assert.equal(file,null);
  }
  assert.equal(reads,0);
  for(const context of ['production','deploy-preview']){
    await readBaseline({env:{CONTEXT:context,DEPLOY_ID:'next'},io,getStoreFn,log,readPublished});assert.deepEqual(JSON.parse(file),{deployId:'next',publishedDeployId:first.id,history:legacy});
  }
  broken=true;
  await readBaseline({env:{CONTEXT:'production',DEPLOY_ID:'next'},io,getStoreFn,log,readPublished});assert.equal(file,null);
});

test('Netlify plugin entry exports only supported lifecycle events',()=>{
  // The build plugin is read-only; authenticated runtime performs migration.
  assert.deepEqual(Object.keys(historyPlugin).sort(),['onEnd','onPreBuild']);
  for(const hook of Object.values(historyPlugin)) assert.equal(typeof hook,'function');
});

test('retirement is bounded before validation of projected state; runtime entries are not retained',()=>{
  const retired={};
  for(let i=0;i<9999;i++) retired['https://ajsee.cz/old-'+String(i).padStart(5,'0')]={hash:h,date:'2026-12-01'};
  const tip='https://ajsee.cz/udalosti/tip-test/';
  const map='https://ajsee.cz/en/sitemap/';
  const prior={version:2,deployId:'old',publishedAt:'2026-12-03T00:00:00Z',
    pages:{[a]:{hash:h,date:'2026-12-02'},[b]:{hash:h,date:null},[c]:{hash:h,date:'2026-12-01'},[tip]:{hash:h,date:null},[map]:{hash:h,date:null}},
    retired};
  const result=projectHistory(prior,{[a]:prior.pages[a]},'2026-12-04T10:00:00Z');
  assert.equal(Object.keys(result.retired).length,MAX_RETIRED);
  assert.equal(result.counts.removed,4);
  assert.equal(Object.hasOwn(result.retired,tip),false);
  assert.equal(Object.hasOwn(result.retired,map),false);
  assert.equal(result.retired[c].retiredAt,'2026-12-04');
  assert.equal(result.pages[a].date,'2026-12-02');
});

test('expired retired entries are pruned and a recent editorial URL retains its date on return',()=>{
  const prior={version:2,deployId:'old',publishedAt:'2026-12-03T00:00:00Z',pages:{[a]:{hash:h,date:'2026-12-02'}},
    retired:{[b]:{hash:h,date:'2026-08-01',retiredAt:'2026-08-02'},[c]:{hash:h,date:'2026-11-15',retiredAt:'2026-11-20'}}};
  const current={...prior.pages,[c]:{hash:h,date:null}};
  const result=projectHistory(prior,current,'2026-12-04T10:00:00Z');
  assert.equal(result.pages[c].date,'2026-11-15');
  assert.equal(result.counts.returned,1);
  assert.deepEqual(result.retired,{});
});

test('projection failure falls back without inventing dates or swallowing invalid current entries',()=>{
  const stale={version:2,deployId:'newer',publishedAt:'2026-12-04T11:00:00Z',pages:manifest.pages,retired:{}};
  const result=projectWithFallback(stale,manifest.pages,'2026-12-04T10:00:00Z');
  assert.equal(result.fallback,true);
  assert.equal(result.baseline,null);
  assert.deepEqual(result.proposal.pages,manifest.pages);
  assert.throws(()=>projectWithFallback(stale,{[a]:{hash:'bad',date:null}},'2026-12-04T10:00:00Z'));
});

test('published identity endpoint exposes only the currently published production deploy',async()=>{
  const id='6b1288cafe5ee3c17bd4b565';
  const get=new Request(PUBLISHED_DEPLOY_URL);
  const response=publishedDeploy(get,{deploy:{id,context:'production',published:true}});
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{published:true,deployId:id});
  assert.match(response.headers.get('cache-control'),/no-store/);
  assert.equal(response.headers.get('netlify-cdn-cache-control'),'no-store');
  assert.match(response.headers.get('x-robots-tag'),/noindex/);
  for(const deploy of [{id,context:'production',published:false},{id,context:'deploy-preview',published:true},{id,context:'branch-deploy',published:true},{id:'invalid',context:'production',published:true},undefined]){
    const rejected=publishedDeploy(get,{deploy});
    assert.equal(rejected.status,409);
    assert.deepEqual(await rejected.json(),{published:false});
  }
  const head=publishedDeploy(new Request(PUBLISHED_DEPLOY_URL,{method:'HEAD'}),{deploy:{id,context:'production',published:true}});
  assert.equal(head.status,200);assert.equal(await head.text(),'');
  assert.equal(publishedDeploy(new Request(PUBLISHED_DEPLOY_URL,{method:'POST'}),{}).status,405);
});

test('published deploy reader rejects missing or malformed identity and does not follow redirects',async()=>{
  const id='6b1288cafe5ee3c17bd4b565';
  assert.equal(await readPublishedDeploy({fetchFn:async(url,options)=>{
    assert.equal(url,PUBLISHED_DEPLOY_URL);assert.equal(options.redirect,'error');assert.equal(options.cache,'no-store');
    return Response.json({published:true,deployId:id});
  }}),id);
  for(const response of [new Response('not found',{status:404}),new Response('<html>fallback</html>'),Response.json({published:false,deployId:id}),Response.json({published:true,deployId:'bad'})]){
    await assert.rejects(readPublishedDeploy({fetchFn:async()=>response}));
  }
});

test('build reader retains validated date floor but rejects unverified fingerprints during rollback or outage',async()=>{
  const prior={version:2,deployId:first.id,publishedAt:first.publishedAt,pages:manifest.pages,retired:{}};
  let file=null, warnings=0;
  const io={async rm(){file=null;},async mkdir(){},async writeFile(_p,value){file=value;}};
  const getStoreFn=()=>({async get(){return prior;}});
  const env={CONTEXT:'production',DEPLOY_ID:'next'};
  const log={info(){},warn(){warnings++;}};
  for(const sequence of [[second.id,second.id],[first.id,second.id],[second.id,first.id]]){
    let i=0;
    await readBaseline({env,io,getStoreFn,log,readPublished:async()=>sequence[i++]});
    assert.deepEqual(JSON.parse(file),{deployId:'next',publishedDeployId:null,history:prior});
  }
  await readBaseline({env,io,getStoreFn,log,readPublished:async()=>{throw Error('offline');}});
  assert.deepEqual(JSON.parse(file),{deployId:'next',publishedDeployId:null,history:prior});
  assert.equal(warnings,4);
});

test('candidate XML preserves URL order and non-date fields, removes unknown dates and rejects coverage mismatch', async()=>{
  const {renderCandidateXml}=await import('../scripts/build-sitemap-history.mjs');
  const {JSDOM}=await import('jsdom');
  const xml='<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>'+a+'</loc><lastmod>2026-12-01</lastmod><priority>0.9</priority></url><url><loc>'+b+'</loc><lastmod>2026-12-02</lastmod><changefreq>daily</changefreq></url></urlset>';
  const dates={[a]:{date:'2026-12-04'},[b]:{date:null}};
  const out=renderCandidateXml(xml,dates);
  const dom=new JSDOM(out,{contentType:'application/xml'});
  try {
    const nodes=[...dom.window.document.querySelectorAll('url')];
    assert.deepEqual(nodes.map(n=>n.querySelector('loc').textContent),[a,b]);
    assert.equal(nodes[0].querySelector('lastmod').textContent,'2026-12-04');
    assert.equal(nodes[0].querySelector('priority').textContent,'0.9');
    assert.equal(nodes[1].querySelector('lastmod'),null);
    assert.equal(nodes[1].querySelector('changefreq').textContent,'daily');
  } finally {dom.window.close();}
  assert.throws(()=>renderCandidateXml(xml,{[a]:dates[a]}),/mismatch/);
});

test('candidate requires exact deploy, complete URL set, fingerprint and date agreement',async()=>{
  const {candidateMatches}=await import('../shared/sitemap-candidate.js');
  const prior=nextHistory(null,forDeploy(manifest,first),first).state;
  const next=nextHistory(prior,forDeploy(manifest,second),second).state;
  const candidate={...forDeploy(manifest,second),baselineDeployId:first.id,proposed:next.pages};
  assert.equal(candidateMatches(candidate,next,second.id),true);
  assert.equal(candidateMatches(candidate,prior,second.id),false);
  assert.equal(candidateMatches({...candidate,baselineDeployId:null},next,second.id),false);
  for(const mutate of [s=>delete s.pages[a],s=>s.pages[a].hash=k,s=>s.pages[a].date='2026-12-03',s=>s.pages[c]={hash:h,date:null}]){
    const altered=structuredClone(next);mutate(altered);
    assert.equal(candidateMatches(candidate,altered,second.id),false);
  }
  assert.equal(candidateMatches(candidate,null,second.id),false);
});

test('diagnostic sitemap is read-only, preview-isolated, and fails back to registry for unconfirmed production',async()=>{
  const {createCandidateHandler}=await import('../netlify/functions/sitemap-candidate.js');
  const {CANDIDATE_XML}=await import('../shared/sitemap-candidate.js');
  const {HISTORY_MANIFEST}=await import('../shared/sitemap-history.js');
  const prior=nextHistory(null,forDeploy(manifest,first),first).state;
  const next=nextHistory(prior,forDeploy(manifest,second),second).state;
  let candidate={...forDeploy(manifest,second),baselineDeployId:first.id,proposed:next.pages};
  let stored=next,reads=0,offline=false;
  const handler=createCandidateHandler({
    read:async p=>p===HISTORY_MANIFEST?JSON.stringify(candidate):p===CANDIDATE_XML?'candidate':'registry',
    getStoreFn:()=>({get:async()=>{reads++;if(offline)throw Error('offline');return stored;}}),
    log:{warn(){}},rateLimiter:async()=>({allowed:true,retryAfter:60})
  });
  const call=(deploy,method='GET')=>handler(new Request('https://ajsee.cz/.netlify/functions/sitemap-candidate',{method}),{deploy});
  const preview=await call({id:second.id,context:'deploy-preview',published:false});
  assert.equal(await preview.text(),'candidate');assert.equal(reads,0);
  assert.equal(preview.headers.get('x-ajsee-sitemap-mode'),'preview-candidate');
  const prod={id:second.id,context:'production',published:true};
  const verified=await call(prod);
  assert.equal(await verified.text(),'candidate');
  assert.equal(verified.headers.get('x-ajsee-sitemap-mode'),'verified-candidate');
  assert.equal(verified.headers.get('netlify-cdn-cache-control'),'public, max-age=60, durable');
  assert.match(verified.headers.get('x-robots-tag'),/noindex/);
  assert.equal(await (await call({...prod,published:false})).text(),'registry');
  assert.equal(await (await call({...prod,id:first.id})).text(),'registry');
  stored=prior;
  assert.equal(await (await call(prod)).text(),'registry');
  offline=true;
  assert.equal(await (await call(prod)).text(),'registry');
  assert.equal(await (await call(prod,'HEAD')).text(),'');
  assert.equal((await call(prod,'POST')).status,405);
  candidate={...candidate,baselineDeployId:null};
  assert.equal(await (await call(prod)).text(),'registry');
});

test('static publication preserves the latest known dates, URL set and explicit runtime omissions',async()=>{
  const {selectPublicPages,parseDateFloor}=await import('../scripts/sitemap-publication.mjs');
  const runtime='https://ajsee.cz/udalosti/test/';
  const map='https://ajsee.cz/sitemap/';
  const current={...manifest.pages,[runtime]:{hash:h,date:'2026-12-02'},[map]:{hash:h,date:'2026-12-02'}};
  const proposed={...current,[a]:{hash:h,date:'2026-12-03'}};
  const xml='<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>'+a+'</loc><lastmod>2026-12-04</lastmod></url><url><loc>'+c+'</loc><lastmod>2026-12-04</lastmod></url></urlset>';
  const floor=parseDateFloor(xml,second.publishedAt);
  const chosen=selectPublicPages(current,proposed,floor);
  assert.deepEqual(Object.keys(chosen),Object.keys(current));
  assert.equal(chosen[a].date,'2026-12-04');
  assert.equal(chosen[b].date,null);
  assert.equal(chosen[runtime].date,null);
  assert.equal(chosen[map].date,null);
  assert.throws(()=>parseDateFloor(xml.replace('2026-12-04','2026-12-05'),second.publishedAt));
  assert.throws(()=>parseDateFloor(xml.replace(c,a),second.publishedAt));
  assert.throws(()=>parseDateFloor('<html/>',second.publishedAt));
  assert.throws(()=>parseDateFloor(xml.replace(a,'https://evil.example/'),second.publishedAt));
  assert.throws(()=>parseDateFloor(xml.replace('2026-12-04','2026-02-30'),second.publishedAt));
});

test('live floor rejects a publication race or unavailable sitemap and final guard rejects stale build',async()=>{
  const {readLiveFloor,verifyPublicationIdentity}=await import('../scripts/sitemap-publication.mjs');
  const xml='<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>'+a+'</loc><lastmod>2026-12-04</lastmod></url></urlset>';
  const fetchFn=async(url,options)=>{
    assert.match(url,/ajseeDeploy=one$/);assert.equal(options.redirect,'error');
    return new Response(xml,{headers:{'content-type':'application/xml'}});
  };
  assert.deepEqual(await readLiveFloor(second.publishedAt,{fetchFn,readPublished:async()=>first.id}),{deployId:first.id,floor:{[a]:'2026-12-04'}});
  let calls=0;
  await assert.rejects(readLiveFloor(second.publishedAt,{fetchFn,readPublished:async()=>++calls===1?first.id:second.id}),/changed/);
  await assert.rejects(readLiveFloor(second.publishedAt,{fetchFn:async()=>new Response('failed',{status:503}),readPublished:async()=>first.id}));
  const activated={deployId:second.id,activation:{floorDeployId:first.id}};
  const env={CONTEXT:'production',DEPLOY_ID:second.id};
  await verifyPublicationIdentity(activated,{env,readPublished:async()=>first.id});
  await assert.rejects(verifyPublicationIdentity(activated,{env,readPublished:async()=>second.id}),/changed/);
});

test('recorder preserves exactly the shipped dates and rejects invalid activation or regression',()=>{
  const prior=nextHistory(null,forDeploy(manifest,first),first).state;
  const activated={...forDeploy(manifest,second),baselineDeployId:first.id,
    activation:{mode:'history',floorDeployId:first.id},proposed:{...manifest.pages,[a]:{hash:h,date:'2026-12-04'}}};
  assert.deepEqual(nextHistory(prior,activated,second).state.pages,activated.proposed);
  const fallback={...activated,baselineDeployId:null,activation:{mode:'live-floor',floorDeployId:first.id}};
  assert.deepEqual(nextHistory(prior,fallback,second).state.pages,activated.proposed);
  for(const proposed of [{[a]:activated.proposed[a]},{...manifest.pages,[a]:{hash:k,date:'2026-12-04'}},{...manifest.pages,[a]:{hash:h,date:'2026-12-01'}}]){
    assert.throws(()=>nextHistory(prior,{...activated,proposed},second));
  }
});

test('rollback preserves the stored date floor without trusting its fingerprints and recorder can recover',async()=>{
  const {resolvePublication,selectPublicPages}=await import('../scripts/sitemap-publication.mjs');
  const prior={version:2,deployId:first.id,publishedAt:first.publishedAt,pages:{...manifest.pages,[a]:{hash:h,date:'2026-12-03'}},retired:{[c]:{hash:k,date:'2026-12-02',retiredAt:'2026-12-03'}}};
  const current={...manifest.pages,[c]:{hash:k,date:null}};
  const observedAt=second.publishedAt;
  const {baseline,live,storedFloor,activation}=await resolvePublication({history:prior,verifiedId:null,observedAt,env:{CONTEXT:'production'},readLive:async()=>({deployId:'rollback',floor:{[a]:'2026-12-01'}})});
  assert.equal(baseline,null);
  assert.equal(activation.mode,'live-floor');
  const proposed=selectPublicPages(current,projectHistory(null,current,observedAt).pages,live.floor,storedFloor);
  assert.equal(proposed[a].date,'2026-12-03');
  assert.equal(proposed[c].date,'2026-12-02');
  const artifact={...forDeploy({pages:current},second),baselineDeployId:null,proposed,activation};
  assert.deepEqual(nextHistory(prior,artifact,second).state.pages,proposed);
  assert.throws(()=>nextHistory({...prior,deployId:'different'},artifact,second),/floor changed/);
  const next=nextHistory(prior,artifact,second).state;
  const third=await resolvePublication({history:next,verifiedId:second.id,observedAt:'2026-12-05T00:00:00Z',env:{CONTEXT:'production'},readLive:async()=>({deployId:second.id,floor:{}})});
  assert.equal(third.activation.mode,'history');
});

test('emergency mode is explicit, production only, requires valid stored history and cannot bypass a detected race',async()=>{
  const {resolvePublication,verifyPublicationIdentity,selectPublicPages}=await import('../scripts/sitemap-publication.mjs');
  const prior=nextHistory(null,forDeploy(manifest,first),first).state;
  const options={history:prior,verifiedId:null,observedAt:second.publishedAt,readLive:async()=>{throw Error('offline');},log:{warn(){}}};
  await assert.rejects(resolvePublication({...options,env:{CONTEXT:'production'}}),/offline/);
  await assert.rejects(resolvePublication({...options,env:{CONTEXT:'deploy-preview',AJSEE_SITEMAP_EMERGENCY:'1'}}),/offline/);
  const env={CONTEXT:'production',AJSEE_SITEMAP_EMERGENCY:'1',DEPLOY_ID:second.id};
  await assert.rejects(resolvePublication({...options,history:null,env}),/offline/);
  await assert.rejects(resolvePublication({...options,env,readLive:async()=>{throw Error('Published deploy changed while reading sitemap');}}),/changed/);
  const {activation,storedFloor,baseline}=await resolvePublication({...options,env});
  assert.equal(activation.mode,'emergency');assert.equal(baseline,null);
  const proposed=selectPublicPages(manifest.pages,projectHistory(null,manifest.pages,second.publishedAt).pages,{},storedFloor);
  const artifact={...forDeploy(manifest,second),baselineDeployId:null,activation,proposed};
  await verifyPublicationIdentity(artifact,{env,readPublished:async()=>{throw Error('offline');}});
  await assert.rejects(verifyPublicationIdentity(artifact,{env:{...env,AJSEE_SITEMAP_EMERGENCY:'0'}}),/not authorized/);
  assert.deepEqual(nextHistory(prior,artifact,second).state.pages,proposed);
});

test('published sitemap delta identifies changed URLs, date-only changes and bounded additions/removals',()=>{
  const before={pages:{[a]:{hash:h,date:'2026-12-01'},[b]:{hash:h,date:null},[c]:{hash:h,date:null}}};
  const added=Object.fromEntries(Array.from({length:25},(_,i)=>['https://ajsee.cz/test-'+String(i).padStart(2,'0'),{hash:h,date:null}]));
  const after={pages:{[a]:{hash:k,date:'2026-12-02'},[b]:{hash:h,date:'2026-12-02'},...added}};
  const result=summarizePublishedDelta(before,after);
  assert.deepEqual(result.changedContent,{count:1,urls:[a],omitted:0});
  assert.deepEqual(result.changedDateOnly,{count:1,urls:[b],omitted:0});
  assert.deepEqual(result.removedFromSitemap,{count:1,urls:[c],omitted:0});
  assert.equal(result.addedToSitemap.count,25);assert.equal(result.addedToSitemap.omitted,5);
  assert.deepEqual(result.addedToSitemap.urls,Object.keys(added).sort().slice(0,20));
  assert.equal(JSON.stringify(result).includes(h),false);
  assert.deepEqual(summarizePublishedDelta(null,after),{initial:true,total:27});
});


test('diagnostic sitemap denies before files or history when application admission is denied or unavailable',async()=>{
 const {createCandidateHandler}=await import('../netlify/functions/sitemap-candidate.js');
 const context={ip:'192.0.2.10'},url='https://ajsee.cz/.netlify/functions/sitemap-candidate';
 for(const [admission,status] of [[{allowed:false,retryAfter:17},429],[null,503]]){
  let calls=0;
  const handler=createCandidateHandler({read:()=>assert.fail('file'),getStoreFn:()=>assert.fail('history'),rateLimiter:async args=>{calls++;assert.deepEqual(args,{scope:'sitemapCandidate',ip:context.ip,origin:'https://ajsee.cz'});if(!admission)throw Error('offline');return admission;}});
  for(const method of ['GET','HEAD']){const res=await handler(new Request(url,{method}),context);assert.equal(res.status,status);assert.equal(res.headers.get('cache-control'),'no-store');assert.equal(await res.text(),'');if(status===429)assert.equal(res.headers.get('retry-after'),'17');}
  assert.equal((await handler(new Request(url,{method:'POST'}),context)).status,405);assert.equal(calls,2);
 }
});

 test('recorder recovers lost acknowledgement without a second write', async()=>{
  let entry=null,writes=0;
  const store={async getWithMetadata(_key,opts){return entry?{...entry,data:opts.type==='text'?entry.data:JSON.parse(entry.data)}:null;},async set(_key,body,opts){writes++;assert.equal(opts.onlyIfNew,true);entry={data:body,metadata:opts.metadata,etag:'revision-1'};return {modified:false};}};
  const run=createHistoryRecorder({getStoreFn:()=>store,loadManifest:async()=>JSON.stringify(forDeploy(manifest,first)),log:{info(){}}});
  assert.equal((await run({deploy:first})).status,'recorded');
  assert.equal(writes,1);
  assert.equal((await run({deploy:first})).status,'unchanged-deploy');
  assert.equal(writes,1);
});
