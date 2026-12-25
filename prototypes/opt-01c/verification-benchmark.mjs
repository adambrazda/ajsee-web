// Each mode runs in a fresh process, so RSS high-water marks do not inherit
// a previous benchmark or the preview HTML collector's JSDOM allocations.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {parseDependent} from './page-storage.mjs';
import {DEFAULT_VERIFICATION_CACHE} from './verification-cache.mjs';
import {runStorageMode} from './page-storage-benchmark.mjs';
export function verificationBenchmark(html,{source='fixture'}={}){
 const ordered=Object.fromEntries(Object.entries(html).sort(([a],[b])=>a.localeCompare(b)));
 parseDependent(JSON.stringify({version:1,html:ordered}));
 const input=JSON.stringify(ordered);
 function run(mode){
  const child=spawnSync(process.execPath,['--expose-gc',fileURLToPath(import.meta.url),'--worker',mode],{input,encoding:'utf8',maxBuffer:2*1024*1024,timeout:120000});
  if(child.error||child.status!==0)throw Error('Storage benchmark worker failed: '+mode+' '+(child.stderr||child.error?.message||'').slice(0,500));
  return JSON.parse(child.stdout);
 }
 const uncached=run('uncached'),optimized=run('optimized');
 assert.equal(uncached.result.baseline.releaseId,optimized.result.baseline.releaseId);
 assert.equal(uncached.result.baseline.storedBytes,optimized.result.baseline.storedBytes);
 for(const [i,s] of uncached.result.scenarios.entries()){
  const o=optimized.result.scenarios[i];
  assert.equal(o.releaseId,s.releaseId);assert.equal(o.stage.writeBytes,s.stage.writeBytes);
  assert.equal(o.newBlocks,s.newBlocks);assert.equal(o.newEncodedBlockBytes,s.newEncodedBlockBytes);
  assert.ok(o.stage.gets<=s.stage.gets&&o.activate.gets<=s.activate.gets);
 }
 return {version:1,source,scope:'Same V3 bytes and validation; real HTML or deterministic fixture; fresh isolated Node processes; memory-only storage; no production writes',uncached,optimized};
}
if(process.argv[2]==='--worker'){
 const mode=process.argv[3];if(!['uncached','optimized'].includes(mode))throw Error('Unexpected mode');
 const html=JSON.parse(readFileSync(0,'utf8'));global.gc?.();
 const before=process.memoryUsage();
 const result=await runStorageMode(html,true,mode==='optimized'?DEFAULT_VERIFICATION_CACHE:0);
 console.log(JSON.stringify({mode,before,processPeakRssBytes:process.resourceUsage().maxRSS*1024,result}));
}
