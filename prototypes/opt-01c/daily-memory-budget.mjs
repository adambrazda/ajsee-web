// Offline capacity experiment only. Never imported by the application or functions.
// Heap limits are V8 settings; resident-process RSS (including native allocations)
// is the separate acceptance metric. Each CI matrix cell starts a fresh process.
export const RSS_BUDGET=1024**3;
export const CHECKPOINT_INTERVAL=32;
export function createDailyMemoryBudget({mode,collect,samplePeak,heapLimitBytes}){
 if(!['control','heap-only','phase-checkpoints'].includes(mode))throw Error('Unknown memory experiment');
 if(typeof samplePeak!=='function'||!Number.isSafeInteger(heapLimitBytes)||heapLimitBytes<=0)throw Error('Invalid memory measurement');
 if(mode==='phase-checkpoints'&&typeof collect!=='function')throw Error('Explicit GC is required for the phase-checkpoint experiment');
 let lastPhase=null,lastCollected=0,collections=0;
 function checkpoint({phase,processed}){
  if(typeof phase!=='string'||!Number.isSafeInteger(processed)||processed<1)throw Error('Invalid memory checkpoint');
  if(mode!=='phase-checkpoints')return;
  // Called only after completed synchronous work or cooperative generator yields.
  // A new phase never inherits the preceding phase's unreachable DOMs deliberately.
  if(phase!==lastPhase||processed-lastCollected>=CHECKPOINT_INTERVAL){
   collect();collections++;lastPhase=phase;lastCollected=processed;
  }
 }
 function result(){
  const peakRssBytes=samplePeak();
  if(!Number.isSafeInteger(peakRssBytes)||peakRssBytes<=0)throw Error('Invalid process peak RSS');
  const withinBudget=peakRssBytes<RSS_BUDGET;
  return {mode,heapLimitBytes,peakRssBytes,budgetBytes:RSS_BUDGET,withinBudget,collections,
   acceptance:mode==='phase-checkpoints'?(withinBudget?'pass':'fail'):'diagnostic'};
 }
 return Object.freeze({checkpoint,result});
}
