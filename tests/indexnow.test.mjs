import test from 'node:test';
import assert from 'node:assert/strict';
import { createIndexNow } from '../netlify/functions/indexnow-sync.js';
import { fingerprint } from '../scripts/build-indexnow.mjs';
import { ORIGIN, KEY, KEY_URL, ENDPOINT, changedUrls, validatePages } from '../shared/indexnow.js';

const a=ORIGIN+'/events', b=ORIGIN+'/en/events/', c=ORIGIN+'/blog';
const h='a'.repeat(64), k='b'.repeat(64);
const ctx={deploy:{context:'production',published:true,id:'prod'}};
const html=(text='Hello',script='a',href='/events') => '<html><head><title>Test</title><link rel="canonical" href="'+a+'"></head><body><main><h1>'+text+'</h1><a href="'+href+'">More</a><script>'+script+'</script></main></body></html>';
test('fingerprint ignores runtime scripts but tracks content and link changes',()=>{
  assert.equal(fingerprint(html(),a),fingerprint(html('Hello','b'),a));
  assert.notEqual(fingerprint(html(),a),fingerprint(html('Changed'),a));
  assert.notEqual(fingerprint(html(),a),fingerprint(html('Hello','a','/blog'),a));
  assert.throws(()=>fingerprint(html(),b));
  assert.throws(()=>fingerprint(html().replace('</head>','<meta name="robots" content="noindex"></head>'),a));
});
test('delta includes additions changes removals, not unchanged',()=>{
  assert.deepEqual(changedUrls({[a]:h,[b]:h},{[a]:k,[c]:h}),[c,b,a].sort());
  assert.deepEqual(changedUrls({[a]:h},{[a]:h}),[]);
  for(const url of ['https://evil.example/','https://ajsee.cz/events?q=x','https://ajsee.cz/previews/foo/','https://ajsee.cz/admin/']) assert.throws(()=>validatePages({[url]:h}));
  assert.throws(()=>validatePages({}));
});
function fixture(initialState=null) {
  let state=initialState,etag=0,clock=1000000,pages={[a]:h,[b]:h},status=200;
  const calls=[], checks=[], warnings=[], infos=[], errors=[];
  let keyStatus=200,keyBody=KEY,keyType='text/plain; charset=utf-8',metadata,writeCount=0,faultAt=0,faultMode='',transportFault=false;
  const store={
    async getWithMetadata(_key,opts){return state?{data:opts?.type==='text'?JSON.stringify(state):structuredClone(state),etag:String(etag),metadata}:null;},
    async set(_key,body,opts){
      const data=JSON.parse(body);writeCount++;
      if(writeCount===faultAt&&faultMode==='before')throw Error('offline');
      if ((opts.onlyIfNew&&state)||(opts.onlyIfMatch&&opts.onlyIfMatch!==String(etag))) return {modified:false};
      state=structuredClone(data);metadata=opts.metadata;etag++;
      if(writeCount===faultAt&&faultMode==='lost')return {modified:false};
      return {modified:true,etag:String(etag)};
    }
  };
  const run=createIndexNow({getStoreFn:()=>store,loadManifest:async()=>JSON.stringify({version:1,pages}),now:()=>clock,log:{info(...args){infos.push(args)},warn(...args){warnings.push(args)},error(...args){errors.push(args)}},
    fetchFn:async(url,options)=>{
      if(url===KEY_URL){checks.push(url);assert.equal(options.redirect,'manual');return new Response(keyBody,{status:keyStatus,headers:{'Content-Type':keyType}});}
      assert.equal(url,ENDPOINT);const body=JSON.parse(options.body);assert.equal(body.key,KEY);assert.equal(body.keyLocation,KEY_URL);assert.equal(body.host,'ajsee.cz');calls.push(body.urlList);if(transportFault)throw Error('lost response');return new Response(status===403?'SiteVerificationNotCompleted':'',{status});}});
  return {run,calls,checks,warnings,infos,errors,writes:()=>writeCount,fault:(n,mode)=>{faultAt=n;faultMode=mode;},transportFault:(on=true)=>{transportFault=on;},now:()=>clock,setKey:(s,b,t='text/plain')=>{keyStatus=s;keyBody=b;keyType=t;},setPages:v=>pages=v,setStatus:v=>status=v,advance:ms=>clock+=ms,state:()=>state};
}
test('only published production; initial submission, unchanged, delta, 202',async()=>{
  const f=fixture();
  for(const deploy of [{context:'deploy-preview',published:false},{context:'production',published:false},{context:'branch-deploy',published:true},{}])
    assert.equal((await f.run(null,{deploy})).status,'skipped-non-production');
  assert.equal(f.calls.length,0);
  assert.equal((await f.run(null,ctx)).status,'accepted');
  assert.equal((await f.run(null,ctx)).status,'unchanged');
  f.setPages({[a]:k,[c]:h});f.setStatus(202);
  assert.equal((await f.run(null,ctx)).http,202);
  assert.deepEqual(f.calls,[[b,a].sort(),[a,b,c].sort()]);
  assert.equal((await f.run(null,ctx)).status,'unchanged');
});
test('failed submission does not advance state; bounded retry',async()=>{
  const f=fixture();await f.run(null,ctx);
  f.setPages({[a]:k});f.setStatus(429);
  assert.equal((await f.run(null,ctx)).status,'retry');
  assert.equal(f.state().pages[a],h);
  assert.equal((await f.run(null,ctx)).status,'deferred');
  f.advance(3600001);f.setStatus(200);
  assert.equal((await f.run(null,ctx)).status,'accepted');
  assert.deepEqual(f.state().pages,{[a]:k});
});
test('concurrent invocations submit only once',async()=>{
  const f=fixture();
  await Promise.all([f.run(null,ctx),f.run(null,ctx)]);
  assert.equal(f.calls.length,1);
});

test('invalid public key blocks submission and keeps the accepted snapshot',async()=>{
  for(const [status,body,type] of [[404,'missing','text/plain'],[301,'redirect','text/plain'],[200,'wrong','text/plain'],[200,KEY,'text/html']]){
    const f=fixture();f.setKey(status,body,type);
    assert.equal((await f.run(null,ctx)).status,'retry');
    assert.equal(f.calls.length,0);
    assert.equal(f.state().pages,undefined);
    assert.equal(f.warnings[0][1].stage,'key-verification');
  }
});
test('403 response details are logged and retries retain the previous state',async()=>{
  const f=fixture();f.setStatus(403);
  assert.equal((await f.run(null,ctx)).http,403);
  assert.equal(f.warnings[0][1].stage,'submission');
  assert.equal(f.warnings[0][1].detail,'SiteVerificationNotCompleted');
  assert.equal(f.state().pages,undefined);
  assert.equal((await f.run(null,ctx)).status,'deferred');
  f.advance(3600001);f.setStatus(200);
  assert.equal((await f.run(null,ctx)).status,'accepted');
  assert.equal((await f.run(null,ctx)).status,'unchanged');
  assert.equal(f.checks.length,2);
});

test('backoff increases to 24h, logs deferrals, escalates at third failure, resets on success',async()=>{
  const f=fixture();await f.run(null,ctx);
  f.setPages({[a]:k,[b]:h});f.setStatus(403);
  const oldTime=f.state().acceptedAt;
  for(const [index,hours] of [1,2,4,8,16,24,24].entries()){
    assert.equal((await f.run(null,ctx)).status,'retry');
    const state=f.state();
    assert.equal(state.failureCount,index+1);
    assert.equal(state.retryAfter-f.now(),hours*3600000);
    assert.equal(state.pages[a],h);
    assert.equal(state.acceptedAt,oldTime);
    assert.equal(state.http,200);
    const logs=index>=2?f.errors:f.warnings;
    assert.equal(logs.at(-1)[1].retryHours,hours);
    const calls=f.calls.length;
    f.advance(hours*3600000-1);
    assert.equal((await f.run(null,ctx)).status,'deferred');
    assert.equal(f.calls.length,calls);
    assert.equal(f.infos.at(-1)[1].reason,'retry');
    assert.equal(f.infos.at(-1)[1].nextEligibleAt,new Date(state.retryAfter).toISOString());
    f.advance(1);
  }
  f.setStatus(200);
  assert.equal((await f.run(null,ctx)).status,'accepted');
  assert.equal(f.state().failureCount,0);
  assert.equal(f.state().retryAfter,0);
  assert.equal(f.state().lastFailure,undefined);
  assert.equal(f.state().pages[a],k);
  f.setPages({[a]:h,[b]:h});f.setStatus(429);
  assert.equal((await f.run(null,ctx)).status,'retry');
  assert.equal(f.state().retryAfter-f.now(),3600000);
});
test('HTTP 202 remains acknowledged but pending validation; unchanged does not resubmit',async()=>{
  const f=fixture();f.setStatus(202);
  assert.equal((await f.run(null,ctx)).status,'accepted');
  assert.equal(f.state().verification,'pending');
  assert.equal(f.warnings.at(-1)[0],'[indexnow] key validation pending');
  assert.equal((await f.run(null,ctx)).status,'unchanged');
  assert.equal(f.infos.at(-1)[1].http,202);
  assert.equal(f.infos.at(-1)[1].verification,'pending');
  assert.equal(f.calls.length,1);
  f.setPages({[a]:k,[b]:h});f.setStatus(200);
  assert.equal((await f.run(null,ctx)).status,'accepted');
  assert.deepEqual(f.calls.at(-1),[a]);
  assert.equal(f.state().verification,'confirmed');
});
test('legacy accepted states preserve hashes and expose acceptance status without a write or request',async()=>{
  for(const http of [200,202]){
    const initial={pages:{[a]:h,[b]:h},acceptedAt:'2026-12-02T10:00:00Z',http};
    const f=fixture(initial);
    assert.equal((await f.run(null,ctx)).status,'unchanged');
    assert.equal(f.calls.length,0);assert.equal(f.checks.length,0);
    assert.deepEqual(f.state(),initial);
    assert.equal(f.infos.at(-1)[1].acceptedAt,initial.acceptedAt);
    assert.equal(f.infos.at(-1)[1].http,http);
    assert.equal(f.infos.at(-1)[1].acceptedCount,2);
    assert.equal(f.infos.at(-1)[1].verification,http===200?'confirmed':'pending');
  }
});
test('legacy cooldown is honored and next failure advances backoff',async()=>{
  const f=fixture({retryAfter:1000001,leaseUntil:0});f.setStatus(403);
  assert.equal((await f.run(null,ctx)).status,'deferred');assert.equal(f.calls.length,0);
  f.advance(1);
  assert.equal((await f.run(null,ctx)).status,'retry');
  assert.equal(f.state().failureCount,2);
  assert.equal(f.state().retryAfter-f.now(),7200000);
});
test('active lease is logged without submission',async()=>{
  const f=fixture({leaseUntil:1000001});
  assert.equal((await f.run(null,ctx)).status,'deferred');
  assert.equal(f.calls.length,0);
  assert.equal(f.infos.at(-1)[1].reason,'lease');
});

test('accepted log distinguishes submitted additions, changed hashes and removals from manifest size',async()=>{
  const f=fixture();
  await f.run(null,ctx);
  let log=f.infos.find(([label])=>label==='[indexnow] accepted')[1];
  assert.deepEqual([log.count,log.addedCount,log.changedCount,log.removedCount,log.acceptedCount],[2,2,0,0,2]);
  f.setPages({[a]:k,[c]:h});await f.run(null,ctx);
  log=f.infos.filter(([label])=>label==='[indexnow] accepted').at(-1)[1];
  assert.deepEqual([log.count,log.addedCount,log.changedCount,log.removedCount,log.acceptedCount],[3,1,1,1,2]);
  assert.deepEqual(f.calls.at(-1),[a,b,c].sort());
  assert.equal((await f.run(null,ctx)).status,'unchanged');
  assert.equal(f.calls.length,2);
});

 test('uncertain IndexNow writes wait for the lease, then resume without an operator',async()=>{
 for(const [phase,mode] of [[1,'before'],[1,'lost'],[2,'before'],[2,'lost']]){
  const f=fixture();f.fault(phase,mode);const outcome=await f.run(null,ctx);
  assert.equal(f.writes(),phase===1&&mode==='before'?1:2);
  assert.equal(f.calls.length,phase===1&&mode==='before'?0:1);
  if(mode==='lost'){assert.equal(outcome.status,'accepted');assert.equal((await f.run(null,ctx)).status,'unchanged');}
  if(phase===2&&mode==='before'){assert.equal(outcome.status,'error');assert.equal((await f.run(null,ctx)).status,'deferred');assert.equal(f.calls.length,1);f.advance(120001);assert.equal((await f.run(null,ctx)).status,'accepted');assert.equal(f.calls.length,2);assert.equal(f.state().pendingSubmission,undefined);assert.equal((await f.run(null,ctx)).status,'unchanged');}
 }
 for(const mode of ['before','lost']){
  const f=fixture();f.setStatus(403);f.fault(2,mode);const outcome=await f.run(null,ctx);assert.equal(f.writes(),2);assert.equal(outcome.status,mode==='lost'?'retry':'error');f.advance(120001);assert.equal((await f.run(null,ctx)).status,mode==='lost'?'deferred':'retry');assert.equal(f.calls.length,mode==='lost'?1:2);
 }
 for(const transport of [true,false]){const f=fixture();if(transport)f.transportFault();else f.setStatus(500);assert.equal((await f.run(null,ctx)).status,'retry');assert.equal(f.state().pendingSubmission,undefined);f.advance(3599999);assert.equal((await f.run(null,ctx)).status,'deferred');assert.equal(f.calls.length,1);f.advance(1);f.transportFault(false);f.setStatus(200);assert.equal((await f.run(null,ctx)).status,'accepted');assert.equal(f.calls.length,2);assert.equal(f.state().failureCount,0);}
});

test('pending batch identifies exact delta, manifest, baseline and deployment',async()=>{
 const {createHash}=await import('node:crypto');
 const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
 const f=fixture({pages:{[a]:h},http:200});
 f.setPages({[b]:k,[a]:k});f.fault(2,'before');
 assert.equal((await f.run(null,ctx)).status,'error');
 const pending=f.state().pendingSubmission;
 assert.equal(pending.version,1);assert.equal(pending.deployId,'prod');
 assert.match(pending.operationId,/^[0-9a-f-]{36}$/);
 assert.equal(pending.count,2);
 assert.equal(pending.batchHash,hash([a,b].sort()));
 assert.equal(pending.manifestHash,hash([[a,k],[b,k]].sort(([x],[y])=>x<y?-1:1)));
 assert.equal(pending.baselineHash,hash([[a,h]]));
 assert.deepEqual(f.state().pages,{[a]:h});
 f.advance(120001);assert.equal((await f.run(null,ctx)).status,'accepted');
 assert.deepEqual(f.calls,[[a,b].sort(),[a,b].sort()]);
 assert.ok(f.warnings.some(([label])=>label==='[indexnow] resuming after interrupted submission'));
});
test('every unexpected IndexNow response backs off and never advances the snapshot',async()=>{
 for(const status of [400,403,422,429,201,203,301,401,404,408,409,418,500,503]){
  const f=fixture();f.setStatus(status);
  assert.equal((await f.run(null,ctx)).status,'retry',String(status));
  assert.equal(f.state().pendingSubmission,undefined);
  assert.equal(f.state().lastFailure.http,status);
  assert.equal(f.state().pages,undefined);
  f.advance(120001);
  assert.equal((await f.run(null,ctx)).status,'deferred');
  assert.equal(f.calls.length,1);
 }
});
test('uncertain reservation is not reported as proven concurrency',async()=>{
 const f=fixture();f.fault(1,'before');
 assert.equal((await f.run(null,ctx)).status,'reservation-uncertain');
 assert.equal(f.calls.length,0);assert.equal(f.checks.length,0);
});

test('successful scheduled submission preserves recovery audit history',async()=>{
 const lastRecovery={authorizationId:'auth'};
 const f=fixture({pages:{[a]:h},lastRecovery,recoveryHistory:[lastRecovery]});
 assert.equal((await f.run(null,ctx)).status,'accepted');
 assert.deepEqual(f.state().lastRecovery,lastRecovery);
 assert.deepEqual(f.state().recoveryHistory,[lastRecovery]);
});
test('malformed pending marker cannot bypass hold',async()=>{
 for(const pendingSubmission of [null,false,{},'bad']){
  const f=fixture({pendingSubmission});
  assert.equal((await f.run(null,ctx)).status,'reconciliation-required');
  assert.equal(f.calls.length,0);assert.equal(f.writes(),0);
 }
});

test('HOLD after key verification sends nothing; the batch resumes once writes are active',async(t)=>{
 const previous=process.env.AJSEE_PROTECTED_WRITE_MODE;
 t.after(()=>{if(previous===undefined)delete process.env.AJSEE_PROTECTED_WRITE_MODE;else process.env.AJSEE_PROTECTED_WRITE_MODE=previous;});
 process.env.AJSEE_PROTECTED_WRITE_MODE='active';
 const f=fixture();
 // Switch during the awaited key verification, before submission.
 const original=Response.prototype.text;
 Response.prototype.text=async function(){const value=await original.call(this);process.env.AJSEE_PROTECTED_WRITE_MODE='hold';return value;};
 try{assert.equal((await f.run(null,ctx)).status,'skipped-hold');}finally{Response.prototype.text=original;}
 assert.equal(f.calls.length,0);assert.equal(f.checks.length,1);assert.equal(f.writes(),1);
 assert.ok(f.state().pendingSubmission);
 process.env.AJSEE_PROTECTED_WRITE_MODE='active';f.advance(120001);
 assert.equal((await f.run(null,ctx)).status,'accepted');
 assert.equal(f.calls.length,1);assert.equal(f.state().pendingSubmission,undefined);
});
