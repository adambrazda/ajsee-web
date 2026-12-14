import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fetchTicketmasterGuarded, checkTicketmasterClientRate, CLIENT_RATE_SCRIPT, CLIENT_LIMITS, QUOTA_SCRIPT, TOTAL_DAILY, PUBLIC_DAILY } from '../shared/ticketmaster-quota.js';
import events, { legacyHandler as eventLegacy, config as eventConfig } from '../netlify/functions/ticketmasterEvents.js';
import city, { legacyHandler as cityLegacy, config as cityConfig } from '../netlify/functions/ticketmasterCitySuggest.js';

const url = 'https://app.ticketmaster.com/discovery/v2/events.json?apikey=fixture-quota-key';
const env = { AJSEE_TM_QUOTA_MODE: 'enforce', AJSEE_TM_QUOTA_REDIS_URL: 'https://fixture.upstash.io',
  AJSEE_TM_QUOTA_REDIS_TOKEN: 'fixture-only-not-secret' };
const result = (allow, reason, ms=0) => Response.json({ result: [allow, reason, ms] });
const ok = () => Response.json({ page: { totalPages: 0 } });

test('native endpoints preserve routes without exceeding the two AI platform rules', async () => {
  for (const [name, handler, legacy, config, limit] of [
    ['ticketmasterEvents',events,eventLegacy,eventConfig,60], ['ticketmasterCitySuggest',city,cityLegacy,cityConfig,30]]) {
    assert.equal(typeof legacy,'function');
    assert.equal(config.path,'/.netlify/functions/'+name);
    assert.equal(config.rateLimit,undefined);
    assert.equal(CLIENT_LIMITS[name === 'ticketmasterEvents' ? 'events' : 'cities'],limit);
    const mod = await import('../netlify/functions/'+name+'.js');
    assert.equal(mod.handler,undefined);
    const source = readFileSync(new URL('../netlify/functions/'+name+'.js', import.meta.url),'utf8');
    assert.match(source,/export default async function \(request, context\)/);
    assert.match(source,/ip: context\?\.ip/);
    assert.equal((await handler(new Request('https://ajsee.cz'+config.path,{headers:{origin:'https://other.example'}}))).status,403);
    const options = await handler(new Request('https://ajsee.cz'+config.path,{method:'OPTIONS'}));
    assert.equal(options.status,204);
    assert.equal(await options.text(),'');
    assert.equal((await handler(new Request('https://ajsee.cz'+config.path+'?keyword=a&keyword=b'))).status,400);
  }
});

test('one atomic script and the same credential key cover public, maintenance and different instances', async () => {
  const commands = [];
  const quotaFetch = async (target,init) => {
    assert.equal(target,'https://fixture.upstash.io');
    assert.equal(init.redirect,'error');
    const cmd = JSON.parse(init.body);
    assert.equal(cmd[0],'EVAL'); assert.equal(cmd[1],QUOTA_SCRIPT); assert.equal(cmd[2],1);
    assert.ok(!init.body.includes('fixture-quota-key'));
    assert.ok(!init.body.includes('fixture-only-not-secret'));
    commands.push(cmd);
    return result(1,'granted');
  };
  for (const lane of ['public','maintenance','public']) await fetchTicketmasterGuarded(url,{}, {env,quotaFetch,fetchImpl:ok,lane});
  assert.equal(new Set(commands.map(c=>c[3])).size,1);
  assert.deepEqual(commands.map(c=>c[4]),['public','maintenance','public']);
  assert.deepEqual(commands[0].slice(5),[String(TOTAL_DAILY),String(PUBLIC_DAILY)]);
  await fetchTicketmasterGuarded(url.replace('fixture-quota-key','different-key'),{}, {env,quotaFetch,fetchImpl:ok});
  assert.notEqual(commands[0][3],commands.at(-1)[3]);
});

test('daily, reserved maintenance quota, shared cooldown and pace denials do not call upstream', async () => {
  for (const reason of ['daily','reserve','cooldown','pace']) {
    await assert.rejects(fetchTicketmasterGuarded(url,{}, {env,maxWaitMs:0,
      quotaFetch:async()=>result(0,reason,1000),fetchImpl:()=>assert.fail('unexpected upstream')}),
      error=>error.code==='TM_QUOTA_DENIED' && error.reason===reason);
  }
});

test('explicit short pacing wait can retry; ambiguous or malformed Redis replies cannot', async () => {
  let calls=0, waited=0;
  await fetchTicketmasterGuarded(url,{}, {env,now:()=>waited,sleep:async ms=>{waited+=ms;},
    quotaFetch:async()=>++calls===1?result(0,'pace',200):result(1,'granted'),fetchImpl:ok});
  assert.equal(calls,2); assert.equal(waited,210);
  for (const reply of [()=>{throw new Error('secret');},()=>Response.json({error:'secret'}),
    ()=>result(1,'unknown'),()=>new Response('',{status:503})]) {
    let count=0;
    await assert.rejects(fetchTicketmasterGuarded(url,{}, {env,quotaFetch:async()=>{count++;return reply();},
      fetchImpl:()=>assert.fail('unexpected upstream')}),{code:'TM_QUOTA_DENIED',message:'Ticketmaster quota unavailable'});
    assert.equal(count,1);
  }
});

test('a provider 429 writes shared cooldown, never retries provider, and respects Retry-After', async () => {
  const cmds=[];let calls=0;
  const response = await fetchTicketmasterGuarded(url,{}, {env,quotaFetch:async(_u,i)=>{
    const cmd=JSON.parse(i.body);cmds.push(cmd);return result(1,cmd[4]==='cooldown'?'recorded':'granted');
  },fetchImpl:async()=>{calls++;return new Response('',{status:429,headers:{'retry-after':'60'}});}});
  assert.equal(response.status,429);assert.equal(calls,1);
  assert.deepEqual(cmds[1].slice(4),['cooldown','65000']);assert.equal(cmds[0][3],cmds[1][3]);
});

test('enforcement fails closed for missing/unsafe configuration or non-Discovery destinations', async () => {
  for(const broken of [{...env,AJSEE_TM_QUOTA_REDIS_TOKEN:''},{...env,AJSEE_TM_QUOTA_REDIS_URL:'https://evil.example'},
    {...env,AJSEE_TM_QUOTA_MODE:'typo'}]){
    await assert.rejects(fetchTicketmasterGuarded(url,{}, {env:broken,fetchImpl:()=>assert.fail(),quotaFetch:()=>assert.fail()}),{code:'TM_QUOTA_DENIED'});
  }
  await assert.rejects(fetchTicketmasterGuarded('https://other.example/?apikey=fixture',{}, {env,fetchImpl:()=>assert.fail(),quotaFetch:()=>assert.fail()}),{code:'TM_QUOTA_DENIED'});
  assert.equal((await fetchTicketmasterGuarded(url,{}, {env:{AJSEE_TM_QUOTA_MODE:'off'},fetchImpl:ok,quotaFetch:()=>assert.fail()})).status,200);
});

test('aborted callers cannot start a late provider request after a reservation', async () => {
  const controller = new AbortController();
  await assert.rejects(fetchTicketmasterGuarded(url,{signal:controller.signal}, {env,
    quotaFetch:async()=>{controller.abort();return result(1,'granted');},fetchImpl:()=>assert.fail('late call')}),{code:'TM_QUOTA_DENIED'});
});

test('actual proxy quota denial is partial and local cities still work; no upstream request', async t => {
  const old=globalThis.fetch;
  const names=['TM_API_KEY','TICKETMASTER_API_KEY',...Object.keys(env)];
  const saved=names.map(n=>process.env[n]);
  Object.assign(process.env,env,{TM_API_KEY:'fixture-quota-key',TICKETMASTER_API_KEY:'fixture-quota-key'});
  globalThis.__tm_city_cache.clear(); globalThis.__ajsee_tm_events_response_cache.clear();
  Object.assign(globalThis.__ajsee_tm_events_rate_limit_state,{until:0,reason:'',rateLimit:{}});
  t.after(()=>{globalThis.fetch=old;names.forEach((n,i)=>saved[i]===undefined?delete process.env[n]:process.env[n]=saved[i]);
    globalThis.__tm_city_cache.clear();globalThis.__ajsee_tm_events_response_cache.clear();});
  let calls=0, clientCalls=0;
  globalThis.fetch=async (input,init)=>{
    assert.equal(String(input),'https://fixture.upstash.io');
    const cmd=JSON.parse(init.body);
    if(cmd[1]===CLIENT_RATE_SCRIPT){clientCalls++;return result(1,'granted',60000);}
    calls++;return result(0,'reserve',30000);
  };
  const context={ip:'192.0.2.10'};
  const r=await events(new Request('https://ajsee.cz'+eventConfig.path+'?keyword=quota-fixture'),context);
  assert.equal(r.status,503);assert.equal(r.headers.get('x-ajsee-cache'),'quota-denied');
  const unknown=await city(new Request('https://ajsee.cz'+cityConfig.path+'?keyword=QuotaFixtureville'),context);
  assert.equal(unknown.headers.get('x-ajsee-city-status'),'partial');
  const known=await city(new Request('https://ajsee.cz'+cityConfig.path+'?keyword=London'),context);
  assert.ok((await known.json()).items.length);assert.equal(calls,2);assert.equal(clientCalls,3);
});

test('all audited direct Discovery paths use the shared gate and preview builds cannot claim maintenance reserve', () => {
  for (const path of ['../netlify/functions/ticketmasterEvents.js','../netlify/functions/ticketmasterCitySuggest.js',
    '../shared/home-featured-source.js','../shared/event-details/sources.js','../src/ticketmaster-test.js']) {
    const source=readFileSync(new URL(path,import.meta.url),'utf8');
    assert.match(source,/await fetchTicketmasterGuarded\(/,path);
  }
  for(const path of ['../scripts/build-home-featured.mjs','../scripts/build-event-details.mjs']){
    assert.match(readFileSync(new URL(path,import.meta.url),'utf8'),/quotaLane: process\.env\.CONTEXT === 'production' \? 'maintenance' : 'public'/);
  }
});

test('application client rate shares endpoint counters, hashes trusted IPs, and separates clients', async () => {
  const commands=[];
  const quotaFetch=async(_u,init)=>{
    const cmd=JSON.parse(init.body);commands.push(cmd);
    assert.equal(cmd[1],CLIENT_RATE_SCRIPT);
    assert.ok(!init.body.includes('192.0.2.'));
    return result(1,'granted',60000);
  };
  for (const [endpoint,ip] of [['events','192.0.2.10'],['events','192.0.2.10'],['cities','192.0.2.10'],['events','192.0.2.11']])
    assert.equal((await checkTicketmasterClientRate({endpoint,ip},{env,quotaFetch})).allowed,true);
  assert.equal(commands[0][3],commands[1][3]);
  assert.equal(new Set(commands.map(c=>c[3])).size,3);
  assert.deepEqual(commands.map(c=>c[4]),['60','60','30','60']);
  assert.deepEqual(await checkTicketmasterClientRate({endpoint:'events',ip:'192.0.2.10'},
    {env,quotaFetch:async()=>result(0,'client',1234)}),{allowed:false,retryMs:1234});
  await assert.rejects(checkTicketmasterClientRate({endpoint:'events',ip:'spoofed'},{env,quotaFetch:()=>assert.fail()}),{code:'TM_QUOTA_DENIED'});
});

test('native admission uses only trusted context and denies before provider or cache handler', async t => {
  const old=globalThis.fetch, names=Object.keys(env), saved=names.map(n=>process.env[n]);
  Object.assign(process.env,env);
  t.after(()=>{globalThis.fetch=old;names.forEach((n,i)=>saved[i]===undefined?delete process.env[n]:process.env[n]=saved[i]);});
  const commands=[];
  globalThis.fetch=async(input,init)=>{
    assert.equal(String(input),'https://fixture.upstash.io');
    const cmd=JSON.parse(init.body);commands.push(cmd);
    assert.equal(cmd[1],CLIENT_RATE_SCRIPT);
    return result(0,'client',12500);
  };
  const path='https://ajsee.cz'+eventConfig.path+'?keyword=fixture';
  const context={ip:'192.0.2.77'};
  for(const forwarded of ['192.0.2.11','192.0.2.12']){
    const r=await events(new Request(path,{headers:{'x-forwarded-for':forwarded}}),context);
    assert.equal(r.status,429);assert.ok(Number(r.headers.get('retry-after')) >= 12 && Number(r.headers.get('retry-after')) <= 13);
  }
  assert.equal(commands.length,1, 'confirmed denial is reused locally, even with spoofed forwarding headers');
  assert.equal((await events(new Request(path,{headers:{'x-forwarded-for':'192.0.2.10'}}))).status,503);
  assert.equal((await events(new Request(path,{headers:{origin:'https://other.example'}}),context)).status,403);
  assert.equal((await events(new Request(path+'&size=999'),context)).status,400);
  assert.equal(commands.length,1);
});

test('storage outage serves only exact fresh or bounded stale event cache, never calls upstream', async t => {
  const old = globalThis.fetch;
  const names = ['TM_API_KEY','TICKETMASTER_API_KEY',...Object.keys(env)];
  const saved = names.map(n=>process.env[n]);
  Object.assign(process.env,env,{TM_API_KEY:'fixture-quota-key',TICKETMASTER_API_KEY:'fixture-quota-key'});
  const map = globalThis.__ajsee_tm_events_response_cache;
  map.clear(); globalThis.__tm_city_cache.clear();
  Object.assign(globalThis.__ajsee_tm_events_rate_limit_state,{until:0,reason:'',rateLimit:{}});
  t.after(()=>{globalThis.fetch=old;names.forEach((n,i)=>saved[i]===undefined?delete process.env[n]:process.env[n]=saved[i]);map.clear();globalThis.__tm_city_cache.clear();});
  const path='https://ajsee.cz'+eventConfig.path+'?keyword=cache-resilience&countryCode=AT';
  const context={ip:'192.0.2.81'};
  let upstream=0;
  globalThis.fetch=async (input,init)=>{
    if(String(input)===env.AJSEE_TM_QUOTA_REDIS_URL) return result(1,'granted',0);
    upstream++;return Response.json({_embedded:{events:[{id:'cached-fixture'}]},page:{totalPages:1}});
  };
  assert.equal((await events(new Request(path),context)).status,200);
  assert.equal(upstream,1);
  globalThis.fetch=async input=>{
    assert.equal(String(input),env.AJSEE_TM_QUOTA_REDIS_URL);
    return new Response('',{status:503});
  };
  const fresh=await events(new Request(path),context);
  assert.equal(fresh.status,200);assert.equal(fresh.headers.get('x-ajsee-cache'),'fresh-if-quota-unavailable');
  assert.equal(fresh.headers.get('cache-control'),'no-store');
  assert.equal((await fresh.json())._embedded.events[0].id,'cached-fixture');
  for(const hit of map.values())hit.ts-=6*60000;
  const stale=await events(new Request(path),context);
  assert.equal(stale.status,200);assert.equal(stale.headers.get('x-ajsee-cache'),'stale-if-quota-unavailable');
  assert.ok(Number(stale.headers.get('x-ajsee-data-age-seconds'))>=360);
  for(const changed of [path.replace('AT','GB'),path+'&page=1',path+'&dateFrom=2099-12-01',path+'&latlong=48,16&radius=50']){
    assert.equal((await events(new Request(changed),context)).status,503);
  }
  assert.equal((await events(new Request(path,{headers:{origin:'https://other.example'}}),context)).status,403);
  assert.equal((await events(new Request(path))).status,503);
  assert.equal((await events(new Request(path+'&keyword=duplicate'),context)).status,400);
  const local=await city(new Request('https://ajsee.cz'+cityConfig.path+'?keyword=London'),context);
  assert.equal(local.status,200);assert.ok((await local.json()).items.length);
  const unknown=await city(new Request('https://ajsee.cz'+cityConfig.path+'?keyword=UnknownFixtureville'),context);
  assert.equal(unknown.status,503);
  for(const hit of map.values())hit.ts-=46*60000;
  assert.equal((await events(new Request(path),context)).status,503);
  assert.equal(upstream,1);
});

test('confirmed client denial never uses available fallback data; repeat denial spends no Redis command', async t=>{
  const old=globalThis.fetch;
  const names=['TM_API_KEY','TICKETMASTER_API_KEY',...Object.keys(env)];
  const saved=names.map(n=>process.env[n]);
  Object.assign(process.env,env,{TM_API_KEY:'fixture-quota-key',TICKETMASTER_API_KEY:'fixture-quota-key'});
  const map=globalThis.__ajsee_tm_events_response_cache;map.clear();
  t.after(()=>{globalThis.fetch=old;names.forEach((n,i)=>saved[i]===undefined?delete process.env[n]:process.env[n]=saved[i]);map.clear();});
  const path='https://ajsee.cz'+eventConfig.path+'?keyword=denial-cache-fixture';
  const context={ip:'192.0.2.82'};
  globalThis.fetch=async input=>String(input)===env.AJSEE_TM_QUOTA_REDIS_URL?result(1,'granted'):ok();
  assert.equal((await events(new Request(path),context)).status,200);
  let calls=0;
  globalThis.fetch=async input=>{assert.equal(String(input),env.AJSEE_TM_QUOTA_REDIS_URL);calls++;return result(0,'client',30000);};
  for(let i=0;i<5;i++)assert.equal((await events(new Request(path),context)).status,429);
  assert.equal(calls,1);
});

test('Redis timing logs contain only fixed labels, outcome and duration', async t=>{
  const old=console.info,logs=[];
  console.info=(...args)=>logs.push(args);
  t.after(()=>{console.info=old;});
  await checkTicketmasterClientRate({endpoint:'events',ip:'192.0.2.83'},{env,quotaFetch:async()=>result(1,'granted')});
  await assert.rejects(fetchTicketmasterGuarded(url,{}, {env,quotaFetch:async()=>{throw Error('private details')},fetchImpl:()=>assert.fail()}),{code:'TM_QUOTA_DENIED'});
  assert.equal(logs.length,2);
  assert.deepEqual(logs.map(x=>[x[0],x[1].operation,x[1].outcome]),[
    ['[ticketmaster-quota] redis timing','client','granted'],
    ['[ticketmaster-quota] redis timing','provider','unavailable']
  ]);
  assert.ok(logs.every(x=>Number.isFinite(x[1].durationMs)&&Object.keys(x[1]).length===3));
  assert.doesNotMatch(JSON.stringify(logs),/192\.0\.2\.|fixture|private details|upstash\.io/);
});
