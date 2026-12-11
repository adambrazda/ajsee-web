import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fetchTicketmasterGuarded, QUOTA_SCRIPT, TOTAL_DAILY, PUBLIC_DAILY } from '../shared/ticketmaster-quota.js';
import events, { legacyHandler as eventLegacy, config as eventConfig } from '../netlify/functions/ticketmasterEvents.js';
import city, { legacyHandler as cityLegacy, config as cityConfig } from '../netlify/functions/ticketmasterCitySuggest.js';

const url = 'https://app.ticketmaster.com/discovery/v2/events.json?apikey=fixture-quota-key';
const env = { AJSEE_TM_QUOTA_MODE: 'enforce', AJSEE_TM_QUOTA_REDIS_URL: 'https://fixture.upstash.io',
  AJSEE_TM_QUOTA_REDIS_TOKEN: 'fixture-only-not-secret' };
const result = (allow, reason, ms=0) => Response.json({ result: [allow, reason, ms] });
const ok = () => Response.json({ page: { totalPages: 0 } });

test('native endpoints expose literal rate config, not an exported Lambda handler', async () => {
  for (const [name, handler, legacy, config, limit] of [
    ['ticketmasterEvents',events,eventLegacy,eventConfig,60], ['ticketmasterCitySuggest',city,cityLegacy,cityConfig,30]]) {
    assert.equal(typeof legacy,'function');
    assert.equal(config.path,'/.netlify/functions/'+name);
    assert.deepEqual(config.rateLimit,{action:'rate_limit',windowLimit:limit,windowSize:60,aggregateBy:['ip','domain']});
    const mod = await import('../netlify/functions/'+name+'.js');
    assert.equal(mod.handler,undefined);
    const source = readFileSync(new URL('../netlify/functions/'+name+'.js', import.meta.url),'utf8');
    assert.match(source,/export default async function \(request\)/);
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
  let calls=0;
  globalThis.fetch=async input=>{assert.equal(String(input),'https://fixture.upstash.io');calls++;return result(0,'reserve',30000);};
  const r=await events(new Request('https://ajsee.cz'+eventConfig.path+'?keyword=quota-fixture'));
  assert.equal(r.status,503);assert.equal(r.headers.get('x-ajsee-cache'),'quota-denied');
  const unknown=await city(new Request('https://ajsee.cz'+cityConfig.path+'?keyword=QuotaFixtureville'));
  assert.equal(unknown.headers.get('x-ajsee-city-status'),'partial');
  const known=await city(new Request('https://ajsee.cz'+cityConfig.path+'?keyword=London'));
  assert.ok((await known.json()).items.length);assert.equal(calls,2);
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
