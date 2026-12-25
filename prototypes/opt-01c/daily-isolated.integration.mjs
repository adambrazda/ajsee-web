// Four fresh sequential processes. No provider/Netlify/Redis access; the
// original fixture and semantic CAS run inside each child. Only local immutable
// simulated storage is carried across process exits. No pool or parallel work.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {performance} from 'node:perf_hooks';
import {E22_RELEASE_DIGESTS,isolatedRssUpperBound} from './daily-isolation.mjs';
import {RSS_BUDGET} from './daily-memory-budget.mjs';
const start=performance.now();
const variant=process.argv[2]??'baseline';
assert.ok(['baseline','bounded'].includes(variant),'Unknown isolated worker variant');
const glibc=process.report.getReport().header.glibcVersionRuntime;
if(variant==='bounded')assert.ok(process.platform==='linux'&&glibc,'Bounded native allocator experiment requires glibc Linux');
const dir=await mkdtemp(join(tmpdir(),'opt-e23-daily-')),path=join(dir,'checkpoint.json');
const script=fileURLToPath(new URL('./daily-capacity.integration.mjs',import.meta.url));
// The first E23 run exceeded 1 GiB in worker 2 even though live JS
// memory was much smaller. Keep that configuration reproducible; separately
// test tighter V8 and glibc allocation limits without changing the RSS budget.
const flags=variant==='bounded'?['--max-old-space-size=320','--max-semi-space-size=4','--expose-gc']:['--max-old-space-size=512','--max-semi-space-size=8','--expose-gc'];
const allocator=variant==='bounded'?{MALLOC_ARENA_MAX:'2',MALLOC_TRIM_THRESHOLD_:'65536',MALLOC_MMAP_THRESHOLD_:'131072'}:{};
console.log('OPT-01F4E23_CONFIG '+JSON.stringify({variant,workerFlags:flags,allocator,glibc,budgetBytes:RSS_BUDGET}));
const expected=[
 {details:300,registered:300,held:0,indexedUrls:349,added:300,removed:0,changed:348,storedObjects:119,storedBytes:3794496,refreshIO:{gets:359,sets:61,readBytes:10982036,writeBytes:3411759}},
 {details:330,registered:342,held:12,indexedUrls:379,added:42,removed:12,changed:102,storedObjects:180,storedBytes:7557409,refreshIO:{gets:365,sets:61,readBytes:18093540,writeBytes:3762913}},
 {details:342,registered:366,held:24,indexedUrls:391,added:30,removed:18,changed:96,storedObjects:241,storedBytes:11443842,refreshIO:{gets:487,sets:61,readBytes:26692234,writeBytes:3886433}},
 {details:348,registered:372,held:24,indexedUrls:397,added:12,removed:6,changed:66,storedObjects:302,storedBytes:15390179,refreshIO:{gets:365,sets:61,readBytes:19593160,writeBytes:3946337}}
];
const reports=[];
try{
 for(let day=0;day<4;day++){
  const child=spawnSync(process.execPath,[...flags,script,'60','phase-checkpoints','4',String(day),path],{encoding:'utf8',timeout:8*60*1000,maxBuffer:2*1024**2,env:{PATH:process.env.PATH??'',TZ:process.env.TZ??'UTC',LANG:process.env.LANG??'C.UTF-8',...allocator}});
  if(child.error||child.status!==0){console.error(child.stdout??'');console.error(child.stderr??'');throw Error('Isolated daily worker failed: '+(day+1)+' ('+(child.error?.message??child.signal??child.status)+')');}
  const prefix='OPT-01F4E23_WORKER ',lines=child.stdout.split('\n').filter(l=>l.startsWith(prefix));assert.equal(lines.length,1,'Missing isolated worker report');
  const result=JSON.parse(lines[0].slice(prefix.length)),r=result.report;
  assert.equal(result.integrity,'pass');assert.equal(result.day,day+1);assert.equal(result.cas,day+2);assert.equal(result.evidenceBuilds,3*(day+1));assert.equal(result.externalCalls,0);assert.equal(result.translationCalls,0);
  assert.equal(r.artifactDigest,E22_RELEASE_DIGESTS[day]);assert.equal(r.selected,300);assert.equal(r.revision,day+2);assert.equal(r.ledger,day+1);assert.equal(r.evidenceBuilds,3);assert.equal(r.missingProviderRejected,day===2);
  for(const [key,value] of Object.entries(expected[day]))assert.deepEqual(r[key],value,'E22 parity: day '+(day+1)+' '+key);
  assert.ok(result.peakRssBytes>=r.processPeakRssBytes,'Worker peak must include persistence');
  reports.push({...r,pid:result.pid,workerPeakRssBytes:result.peakRssBytes,workerElapsedMs:result.elapsedMs,collections:result.collections});
  console.log('OPT-01F4E23_DAY '+JSON.stringify(reports.at(-1)));
 }
}finally{await rm(dir,{recursive:true,force:true});}
const parentPeakRssBytes=process.resourceUsage().maxRSS*1024,workerPeaks=reports.map(r=>r.workerPeakRssBytes),aggregateUpperBoundRssBytes=isolatedRssUpperBound(parentPeakRssBytes,workerPeaks),withinBudget=aggregateUpperBoundRssBytes<RSS_BUDGET;
console.log('OPT-01F4E23_ISOLATED '+JSON.stringify({integrity:'pass',variant,workerFlags:flags,allocator,glibc,days:4,cas:5,evidenceBuilds:12,externalCalls:0,translationCalls:0,e22ExactParity:true,parentPeakRssBytes,maxWorkerPeakRssBytes:Math.max(...workerPeaks),aggregateUpperBoundRssBytes,budgetBytes:RSS_BUDGET,withinBudget,acceptance:withinBudget?'pass':'fail',elapsedMs:Math.round(performance.now()-start),reports}));
assert.equal(withinBudget,true,'Conservative parent + worker RSS bound must be below 1 GiB');
