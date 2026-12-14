import test from 'node:test';
import assert from 'node:assert/strict';
import events, {config} from '../netlify/functions/ticketmasterEvents.js';
import {sharedEventCacheKey,validSharedEventBody,SHARED_CACHE_MAX_BYTES} from '../shared/ticketmaster-shared-cache.js';
import {CLIENT_RATE_SCRIPT,CLIENT_RATE_CACHE_SCRIPT,QUOTA_SCRIPT,writeTicketmasterSharedCache} from '../shared/ticketmaster-quota.js';

const env = {AJSEE_TM_QUOTA_MODE:'enforce',AJSEE_TM_QUOTA_REDIS_URL:'https://fixture.upstash.io',
  AJSEE_TM_QUOTA_REDIS_TOKEN:'fixture-token-not-secret',TM_API_KEY:'fixture-discovery-key'};
const deploy = {context:'deploy-preview',id:'0123456789abcdef01234567'};
const base = 'https://deploy-preview-362--ajsee-demo.netlify.app'+config.path;
const query = {city:'London',countryCode:'GB',countryStrategy:'both',locale:'en',segmentName:'Music',size:'12',page:'0',sort:'date,asc'};
const path = base+'?'+new URLSearchParams(query);
const cacheKey = (q=query,d=deploy,url=base,settings=env) => sharedEventCacheKey(new URL(url),q,d,settings);
const body = JSON.stringify({_embedded:{events:[{id:'live-fixture',name:'Concert',_embedded:{venues:[{country:{countryCode:'GB'},city:{name:'London'}}]}}]},page:{number:0,totalElements:1,totalPages:1,size:12}});

test('shared catalogue allowlist is finite, scoped to preview deploy/credential and excludes private or unrecognized queries',()=>{
  const key=cacheKey();
  assert.match(key,/^ajsee:tm:catalogue:v1:[a-f0-9]{64}$/);
  assert.equal(cacheKey(Object.fromEntries(Object.entries(query).reverse())),key);
  for(const other of [{keyword:'artist'},{latlong:'48,16'},{radius:'50'},{dateFrom:'2099-12-01'},{page:'1'},{debug:'1'},{unknown:'x'},{city:'Private address'},{countryCode:'GB,DE'},{locale:'en-us'},{size:'200'},{sort:'date,desc'},{classificationName:'Family'}])
    assert.equal(cacheKey({...query,...other}),'',JSON.stringify(other));
  assert.equal(cacheKey(query,{...deploy,context:'production'}),'');
  assert.equal(cacheKey(query,undefined,'https://ajsee.cz'+config.path),'');
  assert.equal(cacheKey(query,{}),'');
  assert.equal(cacheKey(query,deploy,base,{...env,AJSEE_TM_QUOTA_MODE:'off'}),'');
  assert.notEqual(cacheKey(query,{...deploy,id:'abcdef0123456789abcdef01'}),key);
  assert.notEqual(cacheKey(query,deploy,base,{...env,TM_API_KEY:'other-credential'}),key);
  assert.notEqual(cacheKey({...query,segmentName:'Sports'}),key);
  assert.notEqual(cacheKey({...query,paginationMode:'cursor'}),key);
  assert.notEqual(cacheKey({...query,size:'50'}),key);
  const {city,countryStrategy,...country}=query;
  assert.ok(cacheKey(country));
  assert.notEqual(cacheKey(country),key);
  assert.ok(cacheKey({...query,city:'Paris',countryCode:'FR',locale:'*'}));
  assert.equal(cacheKey({...query,city:'Paris',countryCode:'FR',locale:'fr-fr'}),'');
});
test('only bounded nonempty validated provider catalogue can enter shared cache',()=>{
  assert.equal(validSharedEventBody(body,'GB',env),true);
  for(const b of ['not-json',JSON.stringify({_embedded:{events:[]},page:{number:0,totalElements:0,totalPages:0}}),
    body.replace('GB','DE'),body.replace('Concert',env.TM_API_KEY),body.replace('Concert','a'.repeat(SHARED_CACHE_MAX_BYTES)),
    body.replace('{"_embedded"','{"_ajseeProxy":{},"_embedded"'),body.replace('{"_embedded"','{"_ajseePageInfo":{},"_embedded"')])
    assert.equal(validSharedEventBody(b,'GB',env),false);
});
test('native shared cache preserves admission, no-store, exact keys, and provider gate; storage failure stays bounded',async t=>{
  const old=globalThis.fetch, saved=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  const map=globalThis.__ajsee_tm_events_response_cache;map.clear();Object.assign(process.env,env);
  Object.assign(globalThis.__ajsee_tm_events_rate_limit_state,{until:0,reason:'',rateLimit:{}});
  t.after(()=>{globalThis.fetch=old;for(const [k,v] of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}map.clear();});
  const stored=new Map(),commands=[];let upstream=0, deny=false, outage=false, writeFailure=false, providerBody=body;
  globalThis.fetch=async (input,init)=>{
    if(String(input)!==env.AJSEE_TM_QUOTA_REDIS_URL){upstream++;return new Response(providerBody,{status:200});}
    const cmd=JSON.parse(init.body);commands.push(cmd);
    if(outage)return new Response('',{status:503});
    if(cmd[0]==='SET'){
      assert.deepEqual(cmd.slice(3),['EX',120,'NX']);
      if(writeFailure)return new Response('',{status:503});
      if(stored.has(cmd[1]))return Response.json({result:null});
      stored.set(cmd[1],cmd[2]);return Response.json({result:'OK'});
    }
    if(cmd[1]===CLIENT_RATE_CACHE_SCRIPT){
      assert.equal(cmd[2],2);
      assert.equal(cmd[4],cacheKey());
      return Response.json({result:deny?[0,'client',30000]:[1,'granted',60000,stored.get(cmd[4])||'']});
    }
    assert.ok([CLIENT_RATE_SCRIPT,QUOTA_SCRIPT].includes(cmd[1]));
    return Response.json({result:[1,'granted',60000]});
  };
  const ctx={ip:'192.0.2.201',deploy};
  const get=(url=path,context=ctx,headers={})=>events(new Request(url,{headers}),context);
  let r=await get();
  assert.equal(r.headers.get('x-ajsee-cache'),'miss');assert.equal(upstream,1);
  assert.equal(commands.length,3);assert.equal(stored.size,1);
  // Warm instance: the preview pilot serves a validated Redis hit before L1.
  const warmBefore=commands.length;
  r=await get();
  assert.equal(r.headers.get('x-ajsee-cache'),'shared-fresh');
  assert.equal(r.headers.get('cache-control'),'no-store');
  assert.equal(await r.text(),body);assert.equal(upstream,1);
  assert.equal(commands.length,warmBefore+1);
  // Missing or invalid shared data retains the exact local fallback.
  const original=stored.get(cacheKey());
  for(const entry of ['',body.replace('GB','DE')]){
    stored.set(cacheKey(),entry);
    const beforeFallback=commands.length;
    r=await get();
    assert.equal(r.headers.get('x-ajsee-cache'),'fresh');
    assert.equal(await r.text(),body);assert.equal(upstream,1);
    assert.equal(commands.length,beforeFallback+1);
  }
  stored.set(cacheKey(),original);
  map.clear(); // emulate a fresh function instance; only Redis data survives
  const before=commands.length;
  r=await get(path,{...ctx,ip:'192.0.2.202'});
  assert.equal(r.headers.get('x-ajsee-cache'),'shared-fresh');assert.equal(r.headers.get('cache-control'),'no-store');
  assert.equal(await r.text(),body);assert.equal(upstream,1);assert.equal(commands.length,before+1);
  deny=true;
  assert.equal((await get(path,{...ctx,ip:'192.0.2.203'})).status,429);
  deny=false;const beforeInvalid=commands.length;
  assert.equal((await get(path,ctx,{origin:'https://other.example'})).status,403);
  assert.equal((await get(path+'&city=London')).status,400);
  assert.equal(commands.length,beforeInvalid);
  outage=true;assert.equal((await get()).status,503);assert.equal(upstream,1);outage=false;
  // Personal query must use ordinary admission and cannot be shared.
  const prev=commands.length;
  r=await get(path+'&keyword=private-search');
  assert.equal(r.headers.get('x-ajsee-cache'),'miss');assert.equal(upstream,2);
  assert.deepEqual(commands.slice(prev).map(c=>c[1]),[CLIENT_RATE_SCRIPT,QUOTA_SCRIPT]);
  // Simulated TTL expiry: provider gate remains mandatory and failed write
  // never converts a successful upstream response to a failure.
  stored.clear();map.clear();writeFailure=true;
  r=await get();assert.equal(r.status,200);assert.equal(upstream,3);assert.equal(stored.size,0);
  map.clear();writeFailure=false;
  providerBody=JSON.stringify({_embedded:{events:[]},page:{number:0,totalElements:0,totalPages:0}});
  const start=commands.length;
  r=await get();assert.equal(r.status,200);assert.equal(stored.size,0);
  assert.equal(commands.length-start,2);
  assert.ok(commands.every(c=>!JSON.stringify(c).includes('192.0.2.')&&!JSON.stringify(c).includes('private-search')));
});

test('shared write diagnostics distinguish bounded failures without leaking Redis or catalogue contents',async()=>{
  const original=console.info,logs=[];
  console.info=(...args)=>logs.push(args);
  const secret='private-response-never-log';
  const cases=[
    [async()=>Response.json({result:'OK'}),'stored','none'],
    [async()=>Response.json({result:null}),'already-present','none'],
    [async()=>new Response(secret,{status:503}),'unavailable','http'],
    [async()=>Response.json({error:secret}),'unavailable','redis-error'],
    [async()=>new Response(secret),'unavailable','invalid-json'],
    [async()=>Response.json({result:secret}),'unavailable','invalid-response'],
    [async()=>{throw Error(secret)},'unavailable','transport'],
    [async()=>new Promise(()=>{}),'unavailable','timeout']
  ];
  try {
    for(const [quotaFetch,outcome,reason] of cases){
      let calls=0;
      await writeTicketmasterSharedCache(cacheKey(),body,{env,quotaFetch:async(...args)=>{calls++;return quotaFetch(...args);}});
      const [label,details]=logs.at(-1);
      assert.equal(label,'[ticketmaster-shared-cache] write');
      assert.equal(details.outcome,outcome);
      assert.equal(details.reason,reason);
      assert.ok(Number.isFinite(details.durationMs)&&details.durationMs>=0);
      assert.equal(details.bytes,Buffer.byteLength(body,'utf8'));
      assert.equal(details.httpStatus,reason==='http'?503:undefined);
      assert.equal(calls,1);
    }
    const serialized=JSON.stringify(logs);
    for(const value of [secret,env.AJSEE_TM_QUOTA_REDIS_TOKEN,env.TM_API_KEY,cacheKey(),body]) assert.ok(!serialized.includes(value));
  } finally {console.info=original;}
});
