import test from 'node:test';
import assert from 'node:assert/strict';
import {copyMigrationRecords} from '../shared/translations/catalog-translation-migration.js';
import {migrateAndVerifyRelease} from '../shared/translations/catalog-verified-publication.js';
const record={version:2,key:'a'.repeat(64),provider:'smsticket',targetLanguage:'en',recipe:'v1',sourceHash:'b'.repeat(64),status:'complete',description:'A complete translated description for the event.'};
const key='detail-'+record.key;
function fixture(mode='normal'){
 const map=new Map();let writes=0;
 const store={
  async getWithMetadata(k,opts={}){const row=map.get(k);return row?{...row,data:opts.type==='text'?JSON.stringify(row.data):structuredClone(row.data)}:null;},
  async set(k,body,opts){writes++;assert.equal(opts.onlyIfNew,true);assert.equal(opts.onlyIfMatch,undefined);
   if(mode==='before')throw Error('offline');
   if(map.has(k))return {modified:false};
   const data=JSON.parse(body);
   map.set(k,{data:mode==='corrupt'?{...data,description:'A different sufficiently long description.'}:data,metadata:opts.metadata,etag:'etag-'+writes});
   if(mode==='lost')return {modified:false};
   if(mode==='missing')return {modified:true};
   return {modified:true,etag:'etag-'+writes};
  }
 };
 return {map,store,writes:()=>writes};
}
test('migration verifies new and recovered records, repeat is read only',async()=>{
 for(const mode of ['normal','lost','missing']){
  const f=fixture(mode);
  assert.deepEqual(await migrateAndVerifyRelease({migration:[record]},f.store),{copied:1,unchanged:0,conflicts:0,verified:1});
  assert.deepEqual(await copyMigrationRecords([record],f.store),{copied:0,unchanged:1,conflicts:0});
  assert.equal(f.writes(),1);
  assert.deepEqual(f.map.get(key).data,record);
 }
});
test('migration refuses missing acknowledgement without evidence and corrupted readback',async()=>{
 for(const mode of ['before','corrupt']){
  const f=fixture(mode);
  await assert.rejects(copyMigrationRecords([record],f.store),/Uncertain migration write|Destination verification mismatch/);
  assert.equal(f.writes(),1);
 }
});
test('existing conflicting translation is never overwritten',async()=>{
 const f=fixture();const foreign={...record,description:'Another valid translation that must remain intact.'};
 f.map.set(key,{data:foreign,etag:'existing'});
 await assert.rejects(migrateAndVerifyRelease({migration:[record]},f.store),/Destination conflicts/);
 assert.equal(f.writes(),0);assert.deepEqual(f.map.get(key).data,foreign);
});
test('concurrent migration creates only one record and recognizes identical winner',async()=>{
 const f=fixture();
 const results=await Promise.all([copyMigrationRecords([record],f.store),copyMigrationRecords([record],f.store)]);
 assert.equal(results.reduce((n,r)=>n+r.copied,0),1);
 assert.equal(results.reduce((n,r)=>n+r.unchanged,0),1);
 assert.equal(f.map.size,1);
});
