import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readDailyCheckpoint,writeDailyCheckpoint,isolatedRssUpperBound} from './daily-isolation.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const ids=n=>['praha','brno','ostrava','plzen','zlin','bratislava'].map(c=>'smsticket-e18-'+c+'-'+n);
function fixture(){const block=Buffer.from('content'),manifest='{"version":3}';const id=sha(manifest);return {nextDay:1,pointer:{id,revision:2},cas:2,evidenceBuilds:3,replacementIds:new Set(ids(1)),driftIds:new Set(ids(2)),values:new Map([['block/'+sha(block),block.toString('base64')],['manifest/'+id,manifest]])};}
test('isolated checkpoint preserves every immutable object, pointer and fixture identities',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'opt-isolation-test-')),path=join(dir,'state.json');
 try{const state=fixture();await writeDailyCheckpoint(path,state);const restored=await readDailyCheckpoint(path,1);assert.deepEqual(restored.values,state.values);assert.deepEqual(restored.pointer,state.pointer);assert.deepEqual(restored.replacementIds,[...state.replacementIds]);assert.equal(restored.evidenceBuilds,3);await assert.rejects(readDailyCheckpoint(path,2),/Invalid isolated day/);}
 finally{await rm(dir,{recursive:true,force:true});}
});
test('corrupt objects and missing manifest fail closed',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'opt-isolation-test-')),path=join(dir,'state.json');
 try{await writeDailyCheckpoint(path,fixture());let stored=JSON.parse(await readFile(path,'utf8'));stored.objects[0][1]=Buffer.from('tampered').toString('base64');await writeFile(path,JSON.stringify(stored));await assert.rejects(readDailyCheckpoint(path,1),/integrity/);const state=fixture();state.values.delete('manifest/'+state.pointer.id);await assert.rejects(writeDailyCheckpoint(path,state),/manifest missing/);}
 finally{await rm(dir,{recursive:true,force:true});}
});
test('RSS upper bound includes coordinator and largest sequential worker',()=>{assert.equal(isolatedRssUpperBound(50,[800,850,825,830]),900);assert.throws(()=>isolatedRssUpperBound(50,[]),/Invalid/);assert.throws(()=>isolatedRssUpperBound(0,[800]),/Invalid/);});
