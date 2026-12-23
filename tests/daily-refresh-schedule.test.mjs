import test from 'node:test';
import assert from 'node:assert/strict';
import { DAILY_SCHEDULE,CARRYOVER_MS,dailySlot,classifyPublication,readDailyPublication } from '../shared/daily-refresh-schedule.js';
import { SOURCE_KEYS } from '../shared/daily-refresh.js';
import { createDailyScheduler,config } from '../netlify/functions/daily-production-refresh.js';
import { checkDailyRefresh } from '../scripts/check-daily-refresh.mjs';
const now=Date.parse('2026-12-07T04:30:00Z'), deployId='a'.repeat(24), runId='b'.repeat(32);
const hook='https://api.netlify.com/build_hooks/'+'c'.repeat(24);
const ctx={deploy:{context:'production',published:true,id:deployId}};
function publication(built='2026-12-07T03:40:00.000Z',correlation=null){
  return {deployId,status:{version:1,deployId,runId:correlation,generatedAt:built,complete:true,criticalComplete:true,degradedSources:[],
    sources:Object.fromEntries(SOURCE_KEYS.map(key=>[key,{count:key.startsWith('ticketmaster')?0:1,observedAt:built,fresh:true}]))}};
}
function fixture(p=publication('2026-12-06T14:00:00.000Z')){
  let entry=null,posts=0,writes=0,reads=0,fail=false,fault='',ids=0;
  const logs=[];
  const store={getWithMetadata:async(_key,opts)=>entry?{...entry,data:opts?.type==='text'?JSON.stringify(entry.data):entry.data}:null,set:async(_key,body,opts)=>{
    const data=JSON.parse(body);
    if(fault==='before')throw Error('offline');
    if(entry?opts.onlyIfMatch!==entry.etag:opts.onlyIfNew!==true)return {modified:false};
    entry={data,metadata:opts.metadata,etag:String(++writes)};if(fault==='lost')return {modified:false};if(fault==='missing')return {modified:true};return {modified:true,etag:entry.etag};
  }};
  const run=createDailyScheduler({enabled:()=>true,getHook:()=>hook,getStoreFn:()=>store,clock:()=>now,newRunId:()=>ids++===0?runId:ids.toString(16).padStart(32,'0'),
    readPublication:async()=>{reads++;return p;},log:{info(...args){logs.push(args);}},
    fetchFn:async(url,opts)=>{posts++;assert.equal(url,hook+'?trigger_branch=main');assert.equal(opts.redirect,'error');
      assert.equal(JSON.parse(opts.body).ajseeRunId,entry.data.runId);if(fail)throw Error(hook);return new Response(null,{status:200});}});
  return {run,logs,fault:mode=>{fault=mode;},fail:()=>{fail=true;},counts:()=>({posts,writes,reads})};
}
test('UTC daily slot rolls at 03:37 including year and DST boundaries',()=>{
  assert.equal(config.schedule,DAILY_SCHEDULE);
  assert.equal(config.schedule,'37 3 * * *');
  for(const [input,expected] of [['2027-01-01T03:36:59Z','2026-12-31T03:37:00.000Z'],['2026-12-07T03:37:00Z','2026-12-07T03:37:00.000Z'],['2027-03-28T04:00:00Z','2027-03-28T03:37:00.000Z']])
    assert.equal(new Date(dailySlot(Date.parse(input))).toISOString(),expected);
});
test('daily evidence distinguishes ordinary and correlated complete publications even hours after build',()=>{
  for(const id of [null,runId]){
    const p=publication(undefined,id),r=classifyPublication(p.status,p.deployId,Date.parse('2026-12-07T22:00:00Z'));
    assert.equal(r.state,'complete');assert.equal(r.kind,id?'hook':'ordinary');
  }
  const p=publication('2026-12-06T14:00:00.000Z');
  assert.equal(classifyPublication(p.status,p.deployId,now).state,'stale');
});
test('daily evidence rejects missing fields, stale observations, mismatched deploy, future time',()=>{
  for(const mutate of [s=>delete s.criticalComplete,s=>delete s.sources['ticketmaster-CZ'],s=>s.deployId='d'.repeat(24),s=>s.generatedAt='2026-12-08T03:40:00Z',s=>s.runId='bad']){
    const p=publication();mutate(p.status);assert.equal(classifyPublication(p.status,p.deployId,now).state,'invalid');
  }
  const p=publication();p.status.sources.smsticket.observedAt='2026-12-06T21:00:00.000Z';
  assert.equal(classifyPublication(p.status,p.deployId,now).state,'incomplete');
});
test('disabled and preview schedulers never read production or use secrets',async()=>{
  const fail=()=>{throw Error('unexpected operation');};
  await createDailyScheduler({enabled:()=>false,readPublication:fail,getHook:fail,getStoreFn:fail,log:{info(){}}})(null,ctx);
  await createDailyScheduler({enabled:fail,readPublication:fail,log:{info(){}}})(null,{deploy:{...ctx.deploy,context:'deploy-preview'}});
});
test('fresh normal or degraded publication skips hook and lock',async()=>{
  for(const partial of [false,true]){
    const p=publication();if(partial){p.status.complete=false;p.status.degradedSources=['ticketmaster-AT'];p.status.sources['ticketmaster-AT']={count:null,observedAt:null,fresh:false};}
    const f=fixture(p);await f.run(null,ctx);assert.deepEqual(f.counts(),{posts:0,writes:0,reads:1});
  }
});
test('stale data claims one daily slot across concurrent and repeated runs',async()=>{
  const f=fixture();await Promise.all([f.run(null,ctx),f.run(null,ctx)]);await f.run(null,ctx);
  assert.deepEqual(f.counts(),{posts:1,writes:1,reads:3});
  assert.ok(f.logs.some(([label,data])=>label.includes('publication not yet verified')&&data.runId===runId));
  assert.ok(!JSON.stringify(f.logs).includes(hook));
});
test('ambiguous hook failure leaves claim and does not retry or leak secret',async()=>{
  const f=fixture();f.fail();
  await assert.rejects(f.run(null,ctx),error=>/ambiguous/.test(error.message)&&!error.message.includes(hook));
  await f.run(null,ctx);assert.equal(f.counts().posts,1);
});
test('invalid or superseded production and failed Blob claim prevent hook',async()=>{
  const p=publication();p.deployId='d'.repeat(24);
  const f=fixture(p);await assert.rejects(f.run(null,ctx),/superseded/);assert.equal(f.counts().posts,0);
  const broken=publication();delete broken.status.complete;
  const g=fixture(broken);await assert.rejects(g.run(null,ctx),/invalid/);assert.equal(g.counts().posts,0);
  const run=createDailyScheduler({enabled:()=>true,getHook:()=>hook,clock:()=>now,
    readPublication:async()=>publication('2026-12-06T14:00:00.000Z'),getStoreFn:()=>({getWithMetadata:async()=>null,set:async()=>{throw Error('storage failed');}}),fetchFn:()=>{throw Error('unexpected POST');}});
  await run(null,ctx);
});
test('canonical production evidence must be stable before and after reading marker',async()=>{
  const p=publication();let reads=0;
  await assert.rejects(readDailyPublication({readPublished:async()=>++reads===1?deployId:'d'.repeat(24),fetchFn:async()=>Response.json(p.status)}),/changed/);
  const r=await readDailyPublication({readPublished:async()=>deployId,fetchFn:async()=>Response.json(p.status)});assert.deepEqual(r,p);
});
test('read-only monitor alerts on missing critical refresh and optional degradation after grace',async()=>{
  const p=publication(),log={info(){}},check=(data,t=now)=>checkDailyRefresh({clock:()=>t,readPublication:async()=>data,log});
  assert.equal((await check(p)).state,'complete');
  const stale=publication('2026-12-06T14:00:00.000Z');
  await assert.rejects(check(stale),/stale/);
  assert.equal((await check(stale,Date.parse('2026-12-07T03:45:00Z'))).state,'pending');
  p.status.complete=false;p.status.degradedSources=['ticketmaster-AT'];p.status.sources['ticketmaster-AT']={count:null,observedAt:null,fresh:false};
  await assert.rejects(check(p),/Optional sources degraded/);
  p.status.criticalComplete=false;await assert.rejects(check(p),/incomplete/);
});

test('complete ordinary previous release covers just one slot with a strict twelve-hour source cutoff',()=>{
  const slot=dailySlot(now), cutoff=slot-CARRYOVER_MS;
  const p=publication(new Date(cutoff).toISOString());
  const r=classifyPublication(p.status,p.deployId,now);
  assert.equal(r.state,'complete');assert.equal(r.coverage,'previous-release');
  assert.equal(r.coverageSlot,new Date(slot).toISOString());
  assert.equal(r.oldestObservedAt,new Date(cutoff).toISOString());
  assert.equal(classifyPublication(p.status,p.deployId,slot+23*3600000).coverage,'previous-release');
  assert.equal(classifyPublication(p.status,p.deployId,slot+24*3600000).state,'stale');
  const older=publication(new Date(cutoff-1).toISOString());
  assert.equal(classifyPublication(older.status,older.deployId,now).state,'stale');
  const mixed=publication(new Date(cutoff+60000).toISOString());
  mixed.status.sources.smsticket.observedAt=new Date(cutoff-1).toISOString();
  assert.equal(classifyPublication(mixed.status,mixed.deployId,now).state,'stale');
});
test('previous release requires every source, valid source timestamps and complete ordinary evidence',()=>{
  const previous='2026-12-06T21:00:00.000Z';
  for(const mutate of [
    s=>s.runId=runId,
    s=>{s.complete=false;s.degradedSources=['ticketmaster-AT'];s.sources['ticketmaster-AT']={count:null,observedAt:null,fresh:false};},
    s=>{s.criticalComplete=false;s.complete=false;},
    s=>s.sources.smsticket.count=0,
    s=>s.sources['ticketmaster-SK'].fresh=false,
    s=>s.sources['ticketmaster-AT'].observedAt='2026-12-06T22:00:00.000Z',
    s=>s.sources.smsticket.observedAt='2026-12-06T18:59:59.000Z',
    s=>s.sources.smsticket.observedAt=null,
    s=>s.degradedSources=['ticketmaster-AT']
  ]){
    const p=publication(previous);mutate(p.status);
    assert.ok(!['complete','degraded'].includes(classifyPublication(p.status,p.deployId,now).state));
  }
  const p=publication(previous);
  assert.equal(classifyPublication(p.status,p.deployId,now).state,'complete');
});
test('complete evening publication skips hook and lock; monitor agrees and logs the reason',async()=>{
  const p=publication('2026-12-06T21:00:00.000Z'),f=fixture(p);
  await f.run(null,ctx);assert.deepEqual(f.counts(),{posts:0,writes:0,reads:1});
  assert.ok(f.logs.some(([label,data])=>label.includes('no hook submitted')&&data.coverage==='previous-release'));
  const logs=[];
  const r=await checkDailyRefresh({clock:()=>Date.parse('2026-12-07T06:17:00Z'),readPublication:async()=>p,log:{info(...args){logs.push(args);}}});
  assert.equal(r.coverage,'previous-release');
  assert.ok(logs.some(([label])=>label.includes('scheduled trigger not proven')));
});
test('degraded or hook-correlated evening publication still triggers exactly one daily build',async()=>{
  for(const p of [publication('2026-12-06T21:00:00.000Z',runId),publication('2026-12-06T21:00:00.000Z')]){
    if(p.status.runId===null){p.status.complete=false;p.status.degradedSources=['ticketmaster-AT'];p.status.sources['ticketmaster-AT']={count:null,observedAt:null,fresh:false};}
    const f=fixture(p);await Promise.all([f.run(null,ctx),f.run(null,ctx)]);
    assert.equal(f.counts().posts,1);assert.equal(f.counts().writes,1);
  }
});

test('automatic catalog cannot skip the daily slot after an evening release',async()=>{
  const p=publication('2026-12-06T22:00:00.000Z');
  p.status.cityCatalog={version:1,enabled:true,registered:200,current:198};
  assert.equal(classifyPublication(p.status,p.deployId,now).state,'stale');
  const f=fixture(p);await f.run(null,ctx);assert.equal(f.counts().posts,1);
  const same=publication();same.status.cityCatalog=p.status.cityCatalog;
  assert.equal(classifyPublication(same.status,same.deployId,now).state,'complete');
  same.status.cityCatalog.current=201;
  assert.equal(classifyPublication(same.status,same.deployId,now).state,'invalid');
});

test('protected daily claim recovers only its own write and never submits after an uncertain failure',async()=>{
 for(const mode of ['before','lost','missing']){
  const f=fixture();f.fault(mode);await Promise.all([f.run(null,ctx),f.run(null,ctx)]);await f.run(null,ctx);
  assert.equal(f.counts().posts,mode==='before'?0:1,mode);
  assert.equal(f.counts().writes,mode==='before'?0:1,mode);
 }
});

test('HOLD after daily claim prevents hook and same slot replay',async(t)=>{
 const previous=process.env.AJSEE_PROTECTED_WRITE_MODE;
 t.after(()=>{if(previous===undefined)delete process.env.AJSEE_PROTECTED_WRITE_MODE;else process.env.AJSEE_PROTECTED_WRITE_MODE=previous;});
 process.env.AJSEE_PROTECTED_WRITE_MODE='active';
 let entry=null,writes=0,posts=0;
 const store={getWithMetadata:async()=>entry,set:async(_key,body,opts)=>{writes++;entry={data:JSON.parse(body),etag:'1',metadata:opts.metadata};process.env.AJSEE_PROTECTED_WRITE_MODE='hold';return {modified:true,etag:'1'};}};
 const run=createDailyScheduler({enabled:()=>true,getHook:()=>hook,getStoreFn:()=>store,clock:()=>now,newRunId:()=>runId,readPublication:async()=>publication('2026-12-06T14:00:00.000Z'),fetchFn:async()=>{posts++;throw Error('unexpected hook');},log:{info(){}}});
 await run(null,ctx);assert.equal(writes,1);assert.equal(posts,0);
 const before=structuredClone(entry);process.env.AJSEE_PROTECTED_WRITE_MODE='active';
 await run(null,ctx);assert.equal(writes,1);assert.equal(posts,0);assert.deepEqual(entry,before);
});
