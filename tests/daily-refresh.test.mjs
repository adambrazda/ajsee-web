import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRefreshStatus, acceptsRefresh, DAILY_HOOK_TITLE, SOURCE_KEYS } from '../shared/daily-refresh.js';
import { triggerDailyRefresh, validateHook } from '../scripts/trigger-daily-refresh.mjs';
const date='2026-12-05T04:00:00.000Z', now=new Date(date), deployId='a'.repeat(24), runId='b'.repeat(32);
const hook='https://api.netlify.com/build_hooks/'+'c'.repeat(24);
function fixture(){
  return {now,env:{CONTEXT:'production',DEPLOY_ID:deployId,INCOMING_HOOK_TITLE:DAILY_HOOK_TITLE,INCOMING_HOOK_BODY:JSON.stringify({ajseeRunId:runId})},
    sms:{events:[{}],count:1,lastSyncStatus:'ok',syncedAt:date,lastSyncAttemptAt:date},
    colosseum:{events:[{}],count:1,generatedAt:date,markets:Object.fromEntries(['CZ','SK'].map(m=>[m,{market:m,count:1,generatedAt:date,sourceUrl:'https://example.test/secret'}]))},
    home:{events:Array(6).fill({}),generatedAt:date,sources:{smsticket:{state:'ok'},colosseumticket:{state:'ok'},...Object.fromEntries(['CZ','SK','AT'].map(m=>['ticketmaster-'+m,{state:'ok',count:0,observedAt:date}]))}}};
}
test('daily evidence allows only known sources and no URLs or credentials',()=>{
  const status=makeRefreshStatus(fixture());
  assert.equal(status.complete,true);assert.equal(status.criticalComplete,true);assert.deepEqual(status.degradedSources,[]);assert.equal(status.runId,runId);
  assert.deepEqual(Object.keys(status.sources),SOURCE_KEYS);
  assert.equal(JSON.stringify(status).includes('secret'),false);
  assert.equal(acceptsRefresh(status,{deployId,runId,startedAt:+now,now:+now}),true);
  const encoded=fixture();encoded.env.INCOMING_HOOK_BODY=encodeURIComponent(encoded.env.INCOMING_HOOK_BODY);
  assert.equal(makeRefreshStatus(encoded).runId,runId);
});
test('daily build refuses retained SMS data, retained local market data, unavailable Czech Ticketmaster, invalid run ID or missing deploy ID',()=>{
  for(const mutate of [
    f=>f.sms.lastSyncStatus='fallback',
    f=>f.colosseum.markets.SK.generatedAt='2026-12-05T03:59:00.000Z',
    f=>f.colosseum.markets.CZ.sourceUrl='',
    f=>f.home.sources['ticketmaster-CZ'].state='unavailable',
    f=>f.home.events.length=5,
    f=>f.home.sources.smsticket.state='unavailable',
    f=>f.env.INCOMING_HOOK_BODY='{}',
    f=>delete f.env.DEPLOY_ID,
    f=>f.sms.syncedAt='2026-12-04T00:00:00.000Z'
  ]){const f=fixture();mutate(f);assert.throws(()=>makeRefreshStatus(f));}
});
test('normal deployment can publish degraded evidence without pretending it is a daily refresh',()=>{
  const f=fixture();delete f.env.INCOMING_HOOK_TITLE;f.sms.lastSyncStatus='fallback';
  const status=makeRefreshStatus(f);
  assert.equal(status.complete,false);assert.equal(status.runId,null);
});
test('polling rejects a different deploy, run, missing market or stale source',()=>{
  const status=makeRefreshStatus(fixture()), expected={deployId,runId,startedAt:+now,now:+now};
  for(const mutate of [
    s=>s.deployId='d'.repeat(24),s=>s.runId='d'.repeat(32),
    s=>delete s.sources['colosseumticket-SK'],
    s=>s.sources.smsticket.observedAt='2026-12-05T03:50:00.000Z',
    s=>s.complete=false
  ]){const s=structuredClone(status);mutate(s);assert.equal(acceptsRefresh(s,expected),false);}
});
test('hook validation rejects alternate hosts, suffixes and malformed input',()=>{
  assert.equal(validateHook(hook),hook);
  for(const v of ['',hook+'?x=1',hook+'/','https://other.example/'+hook,'http://api.netlify.com/build_hooks/'+ 'a'.repeat(24)])assert.throws(()=>validateHook(v));
});
test('hook accepted is not success until the matching production deploy is verified',async()=>{
  let posts=0,reads=0;
  const status=makeRefreshStatus(fixture());
  const result=await triggerDailyRefresh({hook,runId,clock:()=>+now,pause:async()=>{},attempts:2,log:{info(){}},
    readPublished:async()=>deployId,fetchFn:async(url,opts)=>{
      if(opts.method==='POST'){posts++;assert.equal(url,hook+'?trigger_branch=main');assert.equal(opts.redirect,'error');assert.deepEqual(JSON.parse(opts.body),{ajseeRunId:runId});return new Response(null,{status:200});}
      reads++;return Response.json(reads===1?{...status,runId:null}:status);
    }});
  assert.equal(result,deployId);assert.equal(posts,1);assert.equal(reads,2);
});
test('ambiguous POST failure does not retry and poll timeout cannot report success',async()=>{
  let calls=0;
  const common={hook,runId,clock:()=>+now,pause:async()=>{},attempts:2,log:{info(){}},readPublished:async()=>deployId};
  await assert.rejects(triggerDailyRefresh({...common,fetchFn:async()=>{calls++;throw Error(hook);}}),/ambiguous/);
  assert.equal(calls,1);
  await assert.rejects(triggerDailyRefresh({...common,fetchFn:async(_url,opts)=>opts.method==='POST'?new Response(null,{status:200}):Response.json({})}),/not verified/);
});
test('publication changing while reading evidence cannot pass verification',async()=>{
  let reads=0;
  const status=makeRefreshStatus(fixture());
  await assert.rejects(triggerDailyRefresh({hook,runId,clock:()=>+now,pause:async()=>{},attempts:1,log:{info(){}},
    readPublished:async()=>++reads===1?deployId:'d'.repeat(24),
    fetchFn:async(_url,opts)=>opts.method==='POST'?new Response(null,{status:200}):Response.json(status)}),/not verified/);
});

test('optional market outages publish explicitly degraded status while critical freshness and identity remain mandatory',()=>{
  const expected={deployId,runId,startedAt:+now,now:+now};
  for(const markets of [['AT'],['SK'],['SK','AT']]){
    const f=fixture();
    for(const market of markets) f.home.sources['ticketmaster-'+market]={state:'unavailable'};
    const status=makeRefreshStatus(f);
    assert.equal(status.complete,false);assert.equal(status.criticalComplete,true);
    assert.deepEqual(status.degradedSources,markets.map(m=>'ticketmaster-'+m));
    for(const key of status.degradedSources) assert.deepEqual(status.sources[key],{count:null,observedAt:null,fresh:false});
    assert.equal(acceptsRefresh(status,expected),true);
  }
});
test('fresh empty Ticketmaster optional inventory is not an outage; stale optional observations are disclosed',()=>{
  const f=fixture(),expected={deployId,runId,startedAt:+now,now:+now};
  assert.equal(makeRefreshStatus(f).sources['ticketmaster-SK'].fresh,true);
  f.home.sources['ticketmaster-AT'].observedAt='2026-12-05T03:59:00.000Z';
  const status=makeRefreshStatus(f);
  assert.deepEqual(status.degradedSources,['ticketmaster-AT']);
  assert.equal(acceptsRefresh(status,expected),true);
});
test('partial publication evidence rejects missing fields, inconsistent flags, fake fresh timestamps and critical degradation',()=>{
  const f=fixture();f.home.sources['ticketmaster-AT']={state:'unavailable'};
  const status=makeRefreshStatus(f),expected={deployId,runId,startedAt:+now,now:+now};
  for(const mutate of [
    s=>delete s.sources['ticketmaster-AT'],
    s=>s.complete=true,
    s=>s.criticalComplete=false,
    s=>delete s.criticalComplete,
    s=>s.degradedSources=[],
    s=>s.degradedSources=['ticketmaster-CZ'],
    s=>s.sources['ticketmaster-AT'].fresh=true,
    s=>s.sources['ticketmaster-AT'].count=-1,
    s=>s.sources['ticketmaster-AT'].observedAt='2026-12-06T00:00:00Z',
    s=>s.sources['ticketmaster-CZ'].fresh=false,
    s=>s.sources['colosseumticket-SK'].observedAt='2026-12-05T03:50:00.000Z'
  ]){const copy=structuredClone(status);mutate(copy);assert.equal(acceptsRefresh(copy,expected),false);}
});
test('verified partial publication raises explicit operator alert without retrying hook or polling',async()=>{
  const f=fixture();f.home.sources['ticketmaster-AT']={state:'unavailable'};
  const status=makeRefreshStatus(f);
  let posts=0,reads=0,pauses=0;const messages=[];
  await assert.rejects(triggerDailyRefresh({hook,runId,clock:()=>+now,pause:async()=>{pauses++;},attempts:3,
    log:{info(message){messages.push(message);}},readPublished:async()=>deployId,
    fetchFn:async(_url,opts)=>{
      if(opts.method==='POST'){posts++;return new Response(null,{status:200});}
      reads++;return Response.json(status);
    }}),/published with degraded optional sources: ticketmaster-AT; do not retry/);
  assert.equal(posts,1);assert.equal(reads,1);assert.equal(pauses,1);
  assert.ok(messages.some(message=>message.includes(deployId)));
  assert.ok(!messages.some(message=>message.includes(hook)));
});
