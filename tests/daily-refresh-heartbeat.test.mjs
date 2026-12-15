import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SOURCE_KEYS } from '../shared/daily-refresh.js';
import { createRefreshHeartbeat, config, HEARTBEAT_SCHEDULE } from '../netlify/functions/daily-refresh-heartbeat.js';

const now = Date.parse('2026-12-10T04:27:00Z');
const id = 'a'.repeat(24);
const url = 'https://hc-ping.com/00000000-0000-4000-8000-000000000001';
const ctx = {deploy:{context:'production',published:true,id}};
const quiet = {info(){}};
function publication(generatedAt='2026-12-10T03:40:00.000Z',runId=null) {
  return {deployId:id,status:{version:1,deployId:id,generatedAt,runId,complete:true,criticalComplete:true,degradedSources:[],
    sources:Object.fromEntries(SOURCE_KEYS.map(key=>[key,{count:key.startsWith('ticketmaster')?0:1,observedAt:generatedAt,fresh:true}]))}};
}
function fixture(overrides={}) {
  const calls=[],logs=[];
  const handler=createRefreshHeartbeat({
    enabled:()=>true,getPing:()=>url,clock:()=>now,
    readPublication:async()=>publication(),log:{info(...args){logs.push(args);}},
    fetchFn:async(...args)=>{calls.push(args);return new Response(null,{status:200});},...overrides
  });
  return {handler,calls,logs};
}
test('heartbeat schedule is declared as a literal in the exported Netlify config',()=>{
  const source = readFileSync(new URL('../netlify/functions/daily-refresh-heartbeat.js', import.meta.url), 'utf8');
  assert.match(source, /export\s+const\s+config\s*=\s*\{\s*schedule\s*:\s*['"]27 4 \* \* \*['"]\s*\}\s*;/);
  assert.equal(HEARTBEAT_SCHEDULE, config.schedule);
});
test('heartbeat schedule is fixed UTC; complete hook, ordinary and qualifying evening releases send one empty ping',async()=>{
  assert.equal(config.schedule,'27 4 * * *');
  for(const [p,coverage] of [[publication(undefined,'b'.repeat(32)),'daily-slot'],[publication(),'daily-slot'],[publication('2026-12-09T17:00:00.000Z'),'previous-release']]){
    const f=fixture({readPublication:async()=>p});
    await f.handler(null,ctx);
    assert.equal(f.calls.length,1);
    const [target,options]=f.calls[0];
    assert.equal(target,url);
    assert.equal(options.method,'POST');
    assert.equal(options.redirect,'error');
    assert.equal(options.body,undefined);
    assert.equal(f.logs.at(-1)[1].coverage,coverage);
    assert.ok(!JSON.stringify(f.logs).includes(url));
  }
});
test('preview, unpublished, disabled and off-window invocations never read secret or send ping',async()=>{
  const unexpected=()=>{throw Error('unexpected operation');};
  const common={getPing:unexpected,readPublication:unexpected,fetchFn:unexpected,log:quiet};
  for(const deploy of [{...ctx.deploy,context:'deploy-preview'},{...ctx.deploy,published:false},{...ctx.deploy,id:'bad'}]){
    await createRefreshHeartbeat({...common,enabled:unexpected})(null,{deploy});
  }
  await createRefreshHeartbeat({...common,enabled:()=>false})(null,ctx);
  for(const time of ['2026-12-10T04:26:59Z','2026-12-10T04:57:00Z','2026-12-10T18:00:00Z']){
    await createRefreshHeartbeat({...common,enabled:()=>true,clock:()=>Date.parse(time)})(null,ctx);
  }
});
test('stale, invalid, degraded, superseded and missing evidence never ping',async()=>{
  const degraded=publication();
  degraded.status.complete=false;
  degraded.status.degradedSources=['ticketmaster-AT'];
  degraded.status.sources['ticketmaster-AT']={count:null,observedAt:null,fresh:false};
  const invalid=publication();delete invalid.status.sources.smsticket;
  const incomplete=publication();incomplete.status.criticalComplete=false;incomplete.status.complete=false;
  const tooOld=publication('2026-12-09T14:00:00.000Z');
  const previousHook=publication('2026-12-09T17:00:00.000Z','b'.repeat(32));
  const superseded={...publication(),deployId:'d'.repeat(24)};
  for(const p of [degraded,invalid,incomplete,tooOld,previousHook,superseded,null]){
    const f=fixture({readPublication:async()=>p});
    await assert.rejects(f.handler(null,ctx),/no ping/);
    assert.equal(f.calls.length,0);
  }
  const f=fixture({readPublication:async()=>{throw Error(url);}});
  await assert.rejects(f.handler(null,ctx),e=>/no ping/.test(e.message)&&!e.message.includes(url));
  assert.equal(f.calls.length,0);
});
test('only exact HTTPS UUID Healthchecks URLs are accepted; no redirects, query strings or user info',async()=>{
  for(const bad of [undefined,'http://hc-ping.com/'+url.split('/').at(-1),url+'/fail',url+'?x=1',url+'#x',url.replace('hc-ping.com','hc-ping.com.evil.example'),url.replace('https://','https://user@')]){
    const f=fixture({getPing:()=>bad});
    await assert.rejects(f.handler(null,ctx),/missing or invalid/);
    assert.equal(f.calls.length,0);
  }
});
test('failed or ambiguous ping never retries and does not expose secret',async()=>{
  for(const fail of [async()=>{throw Error(url);},async()=>new Response(null,{status:503})]){
    let count=0;
    const f=fixture({fetchFn:async()=>{count++;return fail();}});
    await assert.rejects(f.handler(null,ctx),e=>/no retry/.test(e.message)&&!e.message.includes(url));
    assert.equal(count,1);
    assert.ok(!JSON.stringify(f.logs).includes(url));
  }
});
test('a verification that runs out of its grace window sends no late success',async()=>{
  let calls=0;
  const f=fixture({clock:()=>++calls===1?now:Date.parse('2026-12-10T04:56:59Z')});
  await assert.rejects(f.handler(null,ctx),/exceeded its window/);
  assert.equal(f.calls.length,0);
});

test('automatic city publication requires matching persisted registry before a success ping',async()=>{
  const p=publication();p.status.cityCatalog={version:1,enabled:true,registered:0,current:0};
  const history={version:2,deployId:id,publishedAt:p.status.generatedAt,pages:{'https://ajsee.cz/events':{hash:'a'.repeat(64),date:null}},retired:{},cityRegistry:{version:1,entries:[]}};
  for(const [saved,ok] of [[history,true],[{...history,deployId:'d'.repeat(24)},false],[null,false],[{...history,cityRegistry:undefined},false]]){
    const f=fixture({readPublication:async()=>p,getStoreFn:()=>({get:async()=>saved})});
    if(ok){await f.handler(null,ctx);assert.equal(f.calls.length,1);}
    else{await assert.rejects(f.handler(null,ctx),/registry not recorded/);assert.equal(f.calls.length,0);}
  }
});
