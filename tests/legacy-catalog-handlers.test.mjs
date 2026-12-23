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
