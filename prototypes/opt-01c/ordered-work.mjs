// The same synchronous generator defines both execution paths. Yields are
// checkpoints only: no work is skipped, reordered or derived from untrusted HTML.
// Keep DOM lifetimes bounded and allow Node's queued tasks/GC to run between
// small batches. Never force GC or raise the heap limit.
import {setImmediate as yieldTurn} from 'node:timers/promises';
const BATCH_SIZE=4;
export function runStepsSync(steps){
 for(;;){const next=steps.next();if(next.done)return next.value;}
}
export async function runSteps(steps,onProgress){
 if(onProgress!==undefined&&typeof onProgress!=='function')throw Error('Invalid progress observer');
 let phase=null,batch=0,processed=0;
 try{
  for(;;){
   const next=steps.next();
   if(next.done){
    if(batch>0){await yieldTurn();onProgress?.({phase,processed});}
    return next.value;
   }
   if(phase!==next.value){
    phase=next.value;batch=0;processed=0;
   }
   processed++;batch++;
   if(processed===1||batch===BATCH_SIZE){batch=0;await yieldTurn();onProgress?.({phase,processed});}
  }
 }finally{steps.return?.();}
}
