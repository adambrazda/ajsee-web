import test from 'node:test';
import assert from 'node:assert/strict';
import { readMonthlyUsage, classifyMonthlyUsage, createUpstashUsageMonitor, config } from '../netlify/functions/upstash-usage-monitor.js';

const now = Date.parse('2026-12-14T20:05:00Z');
const id = 'a'.repeat(24);
const db = '00000000-0000-4000-8000-000000000001';
const warning = 'https://hc-ping.com/00000000-0000-4000-8000-000000000002';
const critical = 'https://hc-ping.com/00000000-0000-4000-8000-000000000003';
const ctx = { deploy: { context: 'production', published: true, id } };
const env = {
  AJSEE_UPSTASH_USAGE_ENABLED: 'true', AJSEE_UPSTASH_USAGE_DB_ID: db,
  AJSEE_UPSTASH_USAGE_EMAIL: 'fixture@example.test', AJSEE_UPSTASH_USAGE_API_KEY: 'fixture-only',
  AJSEE_UPSTASH_USAGE_WARNING_PING_URL: warning, AJSEE_UPSTASH_USAGE_CRITICAL_PING_URL: critical
};

test('reads the documented monthly total via exactly one management GET, not a Redis command', async () => {
  const calls = [];
  const count = await readMonthlyUsage({ env, fetchFn: async (url, init) => {
    calls.push({url, init});
    return Response.json({total_monthly_requests:3135, total_monthly_read_requests:1361,
      total_monthly_write_requests:1774, daily_net_commands:99});
  }});
  assert.equal(count,3135);
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,'https://api.upstash.com/v2/redis/stats/'+db);
  assert.equal(calls[0].init.method,'GET');
  assert.equal(calls[0].init.redirect,'error');
  assert.equal(calls[0].init.cache,'no-store');
  assert.equal(calls[0].init.body,undefined);
  assert.equal(calls[0].init.headers.authorization,'Basic '+Buffer.from('fixture@example.test:fixture-only').toString('base64'));
});

test('all monthly boundaries and reset to zero use the exact count, not rounded percentages', () => {
  for (const [n,state] of [[0,'healthy'],[99999,'healthy'],[100000,'watch'],[249999,'watch'],
    [250000,'warning'],[349999,'warning'],[350000,'elevated'],[449999,'elevated'],
    [450000,'critical'],[499999,'critical'],[500000,'exhausted'],[500001,'exhausted']]) {
    assert.equal(classifyMonthlyUsage(n),state);
  }
  for (const n of [null,undefined,'0',-1,0.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1]) {
    assert.throws(()=>classifyMonthlyUsage(n));
  }
});

test('invalid configuration never issues a management request', async () => {
  for (const bad of [{AJSEE_UPSTASH_USAGE_DB_ID:'../../other'}, {AJSEE_UPSTASH_USAGE_EMAIL:'bad:mail@example.test'},
    {AJSEE_UPSTASH_USAGE_API_KEY:''}, {AJSEE_UPSTASH_USAGE_API_KEY:'invalid key'}]) {
    let calls=0;
    await assert.rejects(readMonthlyUsage({env:{...env,...bad},fetchFn:async()=>{calls++;}}),/invalid configuration/);
    assert.equal(calls,0);
  }
});

test('HTTP, malformed, missing or secret-bearing failures are unknown, sanitized and not retried', async () => {
  for (const fn of [async()=>new Response('private fixture',{status:401}),
    async()=>new Response('private fixture',{status:429}),async()=>new Response('private fixture'),
    async()=>new Response('not json',{headers:{'content-type':'application/json'}}),
    async()=>Response.json({total_monthly_requests:null}),async()=>Response.json({total_monthly_requests:'12'}),
    async()=>Response.json({daily_net_commands:0}),async()=>Response.json({error:'fixture-only',total_monthly_requests:0}),
    async()=>{throw Error('fixture-only');}]) {
    let calls=0;
    await assert.rejects(readMonthlyUsage({env,fetchFn:async()=>{calls++;return fn();}}),
      /^Error: Upstash usage monitor: stats unavailable$/);
    assert.equal(calls,1);
  }
});

function fixture(options={}) {
  const calls=[],logs=[];
  const handler=createUpstashUsageMonitor({
    env,clock:()=>now,readDeploy:async()=>{calls.push('deploy');return id;},
    readUsage:async()=>{calls.push('stats');return 3135;},
    fetchFn:async(url,init)=>{calls.push({url,init});return new Response(null,{status:200});},
    log:{info:(...args)=>logs.push(args)},...options
  });
  return {handler,calls,logs};
}

test('scheduler is opt-in and limited to published production and the hourly window', async () => {
  assert.equal(config.schedule,'5 * * * *');
  for (const context of [{deploy:{...ctx.deploy,context:'deploy-preview'}},
    {deploy:{...ctx.deploy,context:'branch-deploy'}},{deploy:{...ctx.deploy,published:false}},{},
    {deploy:{...ctx.deploy,id:'bad'}}]) {
    const f=fixture();await f.handler(null,context);assert.equal(f.calls.length,0);
  }
  for (const opts of [{env:{...env,AJSEE_UPSTASH_USAGE_ENABLED:'false'}},{clock:()=>now-1},{clock:()=>now+600000}]) {
    const f=fixture(opts);await f.handler(null,ctx);assert.equal(f.calls.length,0);
  }
});

test('healthy and watch levels send empty independent success pings after publication verification', async () => {
  for (const n of [0,3135,100000,249999]) {
    const f=fixture({readUsage:async()=>n});
    await f.handler(null,ctx);
    assert.deepEqual(f.calls.slice(0,2),['deploy','deploy']);
    const pings=f.calls.filter(x=>typeof x==='object');
    assert.deepEqual(pings.map(x=>x.url),[warning,critical]);
    for (const {init} of pings) {
      assert.equal(init.method,'POST');assert.equal(init.body,undefined);
      assert.equal(init.redirect,'error');assert.equal(init.headers,undefined);
    }
    const logs=JSON.stringify(f.logs);
    for(const secret of [db,warning,critical,env.AJSEE_UPSTASH_USAGE_EMAIL,'fixture-only']) assert.ok(!logs.includes(secret));
  }
});

test('50 and 70 percent withhold warning heartbeat but keep critical heartbeat alive', async () => {
  for (const n of [250000,350000,449999]) {
    const f=fixture({readUsage:async()=>n});
    await assert.rejects(f.handler(null,ctx),/monitor: (warning|elevated)$/);
    assert.deepEqual(f.calls.filter(x=>typeof x==='object').map(x=>x.url),[critical]);
  }
});

test('90 percent and exhaustion withhold both success heartbeats', async () => {
  for (const n of [450000,500000,600000]) {
    const f=fixture({readUsage:async()=>n});
    await assert.rejects(f.handler(null,ctx),/monitor: (critical|exhausted)$/);
    assert.equal(f.calls.filter(x=>typeof x==='object').length,0);
  }
});

test('invalid or reused check URLs stop before accessing stats or the network', async () => {
  for (const bad of [{AJSEE_UPSTASH_USAGE_WARNING_PING_URL:critical},
    {AJSEE_UPSTASH_USAGE_CRITICAL_PING_URL:critical+'/fail'},
    {AJSEE_UPSTASH_USAGE_WARNING_PING_URL:'https://hc-ping.com.evil.test/invalid'},
    {AJSEE_HEALTHCHECKS_PING_URL:warning},{AJSEE_TM_MONITOR_PING_URL:critical}]) {
    const f=fixture({env:{...env,...bad}});
    await assert.rejects(f.handler(null,ctx),/heartbeat URL/);assert.equal(f.calls.length,0);
  }
});

test('superseded, unknown or late publication cannot access stats or send pings', async () => {
  let stats=0;
  const before=fixture({readDeploy:async()=> 'b'.repeat(24),readUsage:async()=>{stats++;return 0;}});
  await assert.rejects(before.handler(null,ctx),/publication unverified/);assert.equal(stats,0);
  let reads=0;
  const after=fixture({readDeploy:async()=>++reads===1?id:'b'.repeat(24)});
  await assert.rejects(after.handler(null,ctx),/superseded/);assert.equal(after.calls.filter(x=>typeof x==='object').length,0);
  let time=now;
  const late=fixture({clock:()=>time,readUsage:async()=>{time+=600000;return 0;}});
  await assert.rejects(late.handler(null,ctx),/late invocation/);assert.equal(late.calls.filter(x=>typeof x==='object').length,0);
});

test('unknown monthly usage does not become zero healthy usage', async () => {
  for (const readUsage of [async()=>{throw Error('fixture-only');},async()=>null,async()=>-1]) {
    const f=fixture({readUsage});
    await assert.rejects(f.handler(null,ctx),/^Error: Upstash usage monitor: stats unavailable$/);
    assert.equal(f.calls.filter(x=>typeof x==='object').length,0);
  }
});

test('one failed heartbeat does not suppress the other; neither retries or exposes its secret', async () => {
  const pings=[];
  const f=fixture({fetchFn:async url=>{pings.push(url);if(url===warning)throw Error(warning);return new Response(null,{status:200});}});
  await assert.rejects(f.handler(null,ctx),/^Error: Upstash usage monitor: heartbeat failed; no retry$/);
  assert.deepEqual(pings,[warning,critical]);
});
