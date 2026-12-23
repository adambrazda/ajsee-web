import test from 'node:test';
import assert from 'node:assert/strict';
import {runSteps,runStepsSync} from './ordered-work.mjs';
function* work(values,closed){
 try{for(let i=0;i<17;i++){values.push(i);yield i<9?'render':'validate';}return 'done';}
 finally{closed();}
}
test('cooperative batches preserve exact order and final result, allow queued work and close generator',async()=>{
 const expected=[],actual=[],progress=[];let closed=0,queued=false;
 assert.equal(runStepsSync(work(expected,()=>closed++)),'done');
 setImmediate(()=>{queued=true;});
 assert.equal(await runSteps(work(actual,()=>closed++),p=>progress.push(p)),'done');
 assert.deepEqual(actual,expected);assert.equal(closed,2);assert.equal(queued,true);
 assert.ok(progress.some(p=>p.phase==='render'));assert.ok(progress.some(p=>p.phase==='validate'));
});
test('failed observer and failed validation close pending work without swallowing failure',async()=>{
 let closed=false;
 await assert.rejects(runSteps(work([],()=>{closed=true;}),()=>{throw Error('observer');}),/observer/);assert.equal(closed,true);
 function* broken(){yield 'validate';throw Error('invalid HTML');}
 await assert.rejects(runSteps(broken()),/invalid HTML/);
 assert.throws(()=>runStepsSync(broken()),/invalid HTML/);
});
