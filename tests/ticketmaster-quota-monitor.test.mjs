import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readQuotaSnapshot, classifyQuota, createQuotaMonitor, config } from '../netlify/functions/ticketmaster-quota-monitor.js';

const now = Date.parse('2026-12-13T20:15:00Z');
const day = Math.floor(now / 86400000);
const id = 'a'.repeat(24);
const ctx = { deploy: { context: 'production', published: true, id } };
const ping = 'https://hc-ping.com/00000000-0000-4000-8000-000000000001';
const env = {
  AJSEE_TM_QUOTA_MODE: 'enforce', AJSEE_TM_QUOTA_REDIS_URL: 'https://fixture.upstash.io',
  AJSEE_TM_QUOTA_REDIS_TOKEN: 'fixture-secret', TM_API_KEY: 'fixture-key',
  AJSEE_TM_MONITOR_ENABLED: 'true', AJSEE_TM_MONITOR_PING_URL: ping
};
const healthy = { total: 120, publicCount: 100, cooldownActive: false, previousDay: false };

test('read uses only the existing credential counter and one HMGET; no provider call or mutation', async () => {
  const calls = [];
  const snapshot = await readQuotaSnapshot({ env, clock: () => now, fetchFn: async (url, init) => {
    calls.push({url, init});
    return Response.json({result: [String(day), '120', '100', '0']});
  }});
  assert.deepEqual(snapshot, healthy);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://fixture.upstash.io');
  assert.equal(calls[0].init.redirect, 'error');
  assert.equal(calls[0].init.headers.authorization, 'Bearer fixture-secret');
  assert.deepEqual(JSON.parse(calls[0].init.body), ['HMGET',
    'ajsee:tm:quota:v1:' + createHash('sha256').update('fixture-key').digest('hex'),
    'day', 'total', 'public', 'cooldown']);
});

test('previous day does not count against today; active cooldown survives midnight', async () => {
  const snapshot = await readQuotaSnapshot({env, clock: () => now, fetchFn: async () =>
    Response.json({result: [day - 1, 4200, 3500, now + 60000]})});
  assert.deepEqual(snapshot, {total:0, publicCount:0, cooldownActive:true, previousDay:true});
  assert.equal(classifyQuota(snapshot), 'cooldown');
});

test('missing, future, malformed or inconsistent counters never report healthy', async () => {
  for (const result of [[null,null,null,null], [day+1, 0, 0, 0], [day, 1, 2, 0],
    [day, '1.2', 0, 0], [day, -1, 0, 0], [day, 1, 0, now+172800000], [day, '', 0, 0]]) {
    await assert.rejects(readQuotaSnapshot({env, clock: () => now, fetchFn: async () =>
      Response.json({result})}), /^Error: Ticketmaster quota monitor: snapshot unavailable$/);
  }
  for (const bad of [{...env, AJSEE_TM_QUOTA_MODE:'off'}, {...env, AJSEE_TM_QUOTA_REDIS_URL:'https://fixture.upstash.io.evil.test'},
    {...env, TM_API_KEY:''}]) {
    let calls=0;
    await assert.rejects(readQuotaSnapshot({env:bad, fetchFn:async()=>{calls++;}}));
    assert.equal(calls,0);
  }
});

test('Redis HTTP, protocol and transport failures are sanitized and never retried', async () => {
  for (const fn of [async()=>new Response('private fixture', {status:503}),
    async()=>Response.json({error:'fixture-secret'}), async()=>{throw Error('fixture-secret');}]) {
    let calls=0;
    await assert.rejects(readQuotaSnapshot({env, fetchFn:async()=>{calls++;return fn();}}),
      /^Error: Ticketmaster quota monitor: snapshot unavailable$/);
    assert.equal(calls,1);
  }
});

test('alert thresholds use both lanes and prioritize active cooldown', () => {
  assert.equal(classifyQuota({...healthy,total:3359,publicCount:2799}), 'healthy');
  assert.equal(classifyQuota({...healthy,total:3360}), 'high-usage');
  assert.equal(classifyQuota({...healthy,publicCount:2800}), 'high-usage');
  assert.equal(classifyQuota({...healthy,publicCount:3500}), 'exhausted');
  assert.equal(classifyQuota({...healthy,total:4200}), 'exhausted');
  assert.equal(classifyQuota({...healthy,total:4200,cooldownActive:true}), 'cooldown');
});

function fixture(options={}) {
  const calls = [];
  const logs = [];
  const handler = createQuotaMonitor({
    env, clock:()=>now, readSnapshot:async()=>{calls.push('read');return healthy;},
    readDeploy:async()=>{calls.push('deploy');return id;},
    fetchFn:async(url, init)=>{calls.push({url,init});return new Response(null,{status:200});},
    log:{info:(...args)=>logs.push(args)}, ...options
  });
  return {handler,calls,logs};
}

test('scheduler is opt-in, published production-only and restricted to its hourly window', async () => {
  assert.equal(config.schedule,'15 * * * *');
  for (const context of [{deploy:{...ctx.deploy,context:'deploy-preview'}},
    {deploy:{...ctx.deploy,published:false}}, {}, {deploy:{...ctx.deploy,id:'bad'}}]) {
    const f=fixture(); await f.handler(null,context); assert.equal(f.calls.length,0);
  }
  for (const options of [{env:{...env,AJSEE_TM_MONITOR_ENABLED:'false'}},
    {clock:()=>now-1}, {clock:()=>now+600000}]) {
    const f=fixture(options); await f.handler(null,ctx); assert.equal(f.calls.length,0);
  }
});

test('healthy verified production sends a single empty success ping without leaking data', async () => {
  const f=fixture(); await f.handler(null,ctx);
  assert.equal(f.calls.length,3);
  assert.deepEqual(f.calls.slice(0,2), ['read','deploy']);
  assert.equal(f.calls[2].url,ping);
  assert.equal(f.calls[2].init.method,'POST');
  assert.equal(f.calls[2].init.body,undefined);
  assert.equal(f.calls[2].init.redirect,'error');
  assert.ok(!JSON.stringify(f.logs).includes('fixture-secret'));
  assert.ok(!JSON.stringify(f.logs).includes(ping));
});

test('unsafe/reused URL, unhealthy snapshot, missing Redis and superseded deployment send no ping', async () => {
  for (const options of [
    {env:{...env,AJSEE_TM_MONITOR_PING_URL:ping+'/fail'}},
    {env:{...env,AJSEE_HEALTHCHECKS_PING_URL:ping}},
    {readSnapshot:async()=>({...healthy,total:3360})},
    {readSnapshot:async()=>({...healthy,cooldownActive:true})},
    {readSnapshot:async()=>{throw Error('unavailable');}},
    {readDeploy:async()=> 'b'.repeat(24)}
  ]) {
    const f=fixture(options);
    await assert.rejects(f.handler(null,ctx));
    assert.equal(f.calls.filter(x=>typeof x==='object').length,0);
  }
});

test('ambiguous ping never retries and does not expose the secret URL', async () => {
  let n=0;
  const f=fixture({fetchFn:async()=>{n++;throw Error(ping);}});
  await assert.rejects(f.handler(null,ctx), /^Error: Ticketmaster quota monitor: heartbeat failed; no retry$/);
  assert.equal(n,1);
});
