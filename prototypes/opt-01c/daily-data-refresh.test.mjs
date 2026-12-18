import test from 'node:test';
import assert from 'node:assert/strict';
import {createDailyDataRefresh} from './daily-data-refresh.mjs';
const now=Date.parse('2026-12-18T04:00:00Z'),run='a'.repeat(32);
function fixture(){
 let p={id:'a',revision:1},files={'refresh-status.json':'{"version":1}'},staged,attempts=0;
 const publication={pointer:async()=>({...p}),read:async()=>({id:p.id,files}),stage:async(f,parent)=>{assert.equal(parent,p.id);staged=f;return 'b';},activate:async(id,expected)=>{attempts++;if(expected.revision!==p.revision)return false;p={id,revision:p.revision+1};files=staged;return true;}};
 const opts={publication,prepare:async()=>({'catalog.json':'{}'}),validate:async()=>true,clock:()=>now,codeDeployId:'b'.repeat(24)};
 return {opts,publication,attempts:()=>attempts};
}
test('daily coordinator binds slot and revision and skips covered slot',async()=>{
 const f=fixture(),refresh=createDailyDataRefresh(f.opts);
 assert.equal((await refresh(run)).status,'activated');
 assert.equal((await refresh(run)).status,'already-covered');
 assert.equal(f.attempts(),1);
});
test('rejected candidate never activates',async()=>{
 const f=fixture();await assert.rejects(createDailyDataRefresh({...f.opts,validate:async()=>false})(run),/rejected/);assert.equal(f.attempts(),0);
});
test('ambiguous activation is not retried',async()=>{
 const f=fixture();let calls=0;f.publication.activate=async()=>{calls++;throw Error('ambiguous');};
 await assert.rejects(createDailyDataRefresh(f.opts)(run),/ambiguous/);assert.equal(calls,1);
});

test('invalid deployment and run identities fail closed',async()=>{
 const f=fixture();
 assert.throws(()=>createDailyDataRefresh({...f.opts,codeDeployId:'abcdefghijkl'}),/Explicit isolated dependencies required/);
 await assert.rejects(createDailyDataRefresh(f.opts)('invalid'),/Invalid run identity/);
 assert.equal(f.attempts(),0);
});
