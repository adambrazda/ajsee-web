import test from 'node:test';
import assert from 'node:assert/strict';
import {createDailyScheduler} from '../netlify/functions/daily-production-refresh.js';
import {createHistoryRecorder} from '../netlify/functions/register-sitemap-history.js';
import {SOURCE_KEYS} from '../shared/daily-refresh.js';
test('two daily handler cycles under protected HOLD',async t=>{
 const keys=['AJSEE_LEGACY_CATALOG_MODE','AJSEE_PROTECTED_WRITE_MODE'];
 const old=keys.map(k=>process.env[k]);
 t.after(()=>keys.forEach((k,i)=>old[i]===undefined?delete process.env[k]:process.env[k]=old[i]));
 process.env[keys[0]]='active';process.env[keys[1]]='hold';
 const entries=new Map();let seq=0,hooks=0;
 const getStoreFn=({name,consistency})=>{
 assert.equal(consistency,'strong');
 assert.ok(['daily-production-refresh-v1','sitemap-history-v1'].includes(name));
 return {async getWithMetadata(key,{type}){const e=entries.get(name+key);return e?{...e,data:type==='json'?JSON.parse(e.data):e.data}:null;},
 async set(key,data,opts){const k=name+key,e=entries.get(k);if(e?opts.onlyIfMatch!==e.etag:!opts.onlyIfNew)return {modified:false};const etag=String(++seq);entries.set(k,{data,etag,metadata:opts.metadata});return {modified:true,etag};}};
 };
 const log={info(){},warn(){},error(){}};
 for(let i=0;i<2;i++){
 const day=23+i,now=Date.parse('2026-12-'+day+'T03:38:00Z'),id=String(i+1).repeat(24);
 const deploy={context:'production',published:true,state:'ready',id,publishedAt:new Date(now+60000).toISOString()};
 const status={version:1,deployId:id,generatedAt:new Date(now-86400000).toISOString(),runId:'a'.repeat(32),criticalComplete:true,complete:true,degradedSources:[],sources:Object.fromEntries(SOURCE_KEYS.map(k=>[k,{fresh:true}]))};
 const scheduler=createDailyScheduler({enabled:()=>true,getHook:()=> 'https://api.netlify.com/build_hooks/'+'a'.repeat(24),getStoreFn,clock:()=>now,newRunId:()=>String(i+1).repeat(32),readPublication:async()=>({deployId:id,status}),fetchFn:async(url,opts)=>{assert.equal(opts.method,'POST');hooks++;return {ok:true};},log});
 await scheduler(null,{deploy});await scheduler(null,{deploy});assert.equal(hooks,i+1);
 const manifest={version:2,deployId:id,observedAt:new Date(now).toISOString(),pages:{'https://ajsee.cz/':{hash:'a'.repeat(64),date:'2026-12-22'}}};
 const record=createHistoryRecorder({getStoreFn,loadManifest:async()=>JSON.stringify(manifest),log});
 assert.equal((await record({deploy})).status,'recorded');
 assert.equal((await record({deploy})).status,'unchanged-deploy');
 }
 assert.equal(entries.size,2);
});

test('homepage handlers deny HOLD and preview before provider or storage access',async t=>{
 const {createHomeFeaturedRefresh}=await import('../netlify/functions/home-featured-refresh.js');
 const {default:registration}=await import('../netlify/functions/register-home-featured-details.js');
 const keys=['AJSEE_LEGACY_CATALOG_MODE','AJSEE_PROTECTED_WRITE_MODE'];
 const old=keys.map(k=>process.env[k]);
 t.after(()=>keys.forEach((k,i)=>old[i]===undefined?delete process.env[k]:process.env[k]=old[i]));
 process.env[keys[1]]='hold';
 const forbidden=()=>{throw Error('unexpected I/O');};
 const refresh=createHomeFeaturedRefresh({getStoreFn:forbidden,collectSources:forbidden});
 const deploy={context:'production',published:true,state:'ready',id:'a'.repeat(24),publishedAt:'2026-12-23T04:00:00Z'};
 process.env[keys[0]]='hold';
 await refresh(null,{deploy});
 await registration.deploySucceeded({deploy});
 process.env[keys[0]]='active';
 await refresh(null,{deploy:{...deploy,context:'deploy-preview'}});
 await registration.deploySucceeded({deploy:{...deploy,context:'deploy-preview'}});
});
test('homepage source outage retains existing snapshot without opening storage',async t=>{
 const {createHomeFeaturedRefresh}=await import('../netlify/functions/home-featured-refresh.js');
 const keys=['AJSEE_LEGACY_CATALOG_MODE','AJSEE_PROTECTED_WRITE_MODE'];
 const old=keys.map(k=>process.env[k]);
 t.after(()=>keys.forEach((k,i)=>old[i]===undefined?delete process.env[k]:process.env[k]=old[i]));
 process.env[keys[0]]='active';process.env[keys[1]]='hold';
 let calls=0;
 const refresh=createHomeFeaturedRefresh({getStoreFn:()=>{throw Error('unexpected storage');},collectSources:async()=>{calls++;return {events:[],sources:{smsticket:{state:'unavailable'}}};}});
 await refresh(null,{deploy:{context:'production',published:true,id:'a'.repeat(24)}});
 assert.equal(calls,1);
});

test('homepage publishes six real selection candidates through restricted writers under HOLD',async t=>{
 const {createHomeFeaturedRefresh}=await import('../netlify/functions/home-featured-refresh.js');
 const keys=['AJSEE_LEGACY_CATALOG_MODE','AJSEE_PROTECTED_WRITE_MODE'];
 const old=keys.map(k=>process.env[k]);
 t.after(()=>keys.forEach((k,i)=>old[i]===undefined?delete process.env[k]:process.env[k]=old[i]));
 process.env[keys[0]]='active';process.env[keys[1]]='hold';
 const entries=new Map();let seq=0;
 const getStoreFn=({name,consistency})=>{
  assert.equal(consistency,'strong');
  assert.ok(['home-featured-v1','home-featured-details-v1'].includes(name));
  return {async getWithMetadata(key,{type}){const e=entries.get(name+'/'+key);return e?{...e,data:type==='json'?JSON.parse(e.data):e.data}:null;},
   async set(key,data,opts){assert.ok(name==='home-featured-v1'?key==='current':/^tip-[0-9a-f]{20}$/.test(key));const k=name+'/'+key,e=entries.get(k);if(e?opts.onlyIfMatch!==e.etag:!opts.onlyIfNew)return {modified:false};const etag=String(++seq);entries.set(k,{data,etag,metadata:opts.metadata});return {modified:true,etag};}};
 };
 let now=new Date('2026-12-23T04:00:00Z');
 const events=Array.from({length:6},(_,i)=>({id:'smsticket-fixture-'+i,partner:'smsticket',title:'Fixture concert '+i,date:'2027-01-15',datetime:'2027-01-15T19:00:00+01:00',time:'19:00',location:{city:'Brno',country:'CZ'},venue:{name:'Fixture hall'},image:'https://ajsee.cz/images/test.jpg',tickets:'https://www.smsticket.cz/vstupenky/123?a_box=test',taxonomy:{version:1,domains:['music'],eventTypes:['concert'],genres:['rock'],audiences:[]}}));
 const refresh=createHomeFeaturedRefresh({getStoreFn,now:()=>now,collectSources:async()=>({events,sources:Object.fromEntries(['smsticket','colosseumticket','ticketmaster-CZ','ticketmaster-SK','ticketmaster-AT'].map(k=>[k,{state:'ok',observedAt:now.toISOString()}]))})});
 const context={deploy:{context:'production',published:true,id:'a'.repeat(24)}};
 await refresh(null,context);
 const first=JSON.parse(entries.get('home-featured-v1/current').data);
 assert.equal(first.recommendedIds.length,6);
 assert.equal(Object.keys(first.detailSlugs).length,6);
 assert.equal(entries.size,7);
 assert.equal(seq,7);
 await refresh(null,context);
 assert.equal(seq,7);
 now=new Date(+now+21600000);
 await refresh(null,context);
 assert.equal(seq,14);
 assert.equal(JSON.parse(entries.get('home-featured-v1/current').data).generatedAt,now.toISOString());
});
