import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {parseDependent} from './page-storage.mjs';
import {DEFAULT_VERIFICATION_CACHE} from './verification-cache.mjs';
import {runStorageMode} from './page-storage-benchmark.mjs';
export function memoryBenchmark(html,{source='fixture'}={}){
 const ordered=Object.fromEntries(Object.entries(html).sort(([a],[b])=>a.localeCompare(b)));
 parseDependent(JSON.stringify({version:1,html:ordered}),{incrementalCanonical:true});
 const input=JSON.stringify(ordered),runs={e16:[],e17:[]};
 function run(mode){
  const child=spawnSync(process.execPath,['--expose-gc',fileURLToPath(import.meta.url),'--worker',mode],{input,encoding:'utf8',maxBuffer:2*1024*1024,timeout:120000});
  if(child.error||child.status!==0)throw Error('Memory worker failed: '+mode+' '+(child.stderr||child.error?.message||'').slice(0,500));
  return JSON.parse(child.stdout);
 }
 for(let i=0;i<3;i++)for(const mode of i%2?['e17','e16']:['e16','e17'])runs[mode].push(run(mode));
 for(let j=0;j<3;j++){
  const a=runs.e16[j].result,b=runs.e17[j].result;
  for(const [x,y] of [[a.baseline,b.baseline],...a.scenarios.map((v,i)=>[v,b.scenarios[i]])]){
   assert.equal(x.releaseId,y.releaseId);assert.equal(x.storedBytes,y.storedBytes);
   assert.equal(x.newBlocks,y.newBlocks);assert.equal(x.newEncodedBlockBytes,y.newEncodedBlockBytes);
   for(const phase of ['stage','activate'])for(const field of ['gets','sets','readBytes','writeBytes','redisGets','redisCAS'])assert.equal(x[phase][field],y[phase][field]);
  }
 }
 return {version:1,source,scope:'3 fresh processes per mode, paired E16/E17, same V3 data/cache, actual input HTML or synthetic fixture, in-memory SDK and CAS; no site writes',runs};
}
if(process.argv[2]==='--worker'){
 const mode=process.argv[3];if(!['e16','e17'].includes(mode))throw Error('Unknown mode');
 const html=JSON.parse(readFileSync(0,'utf8'));global.gc?.();
 const before=process.memoryUsage(),cpu=process.cpuUsage(),started=performance.now();
 const result=await runStorageMode(html,true,DEFAULT_VERIFICATION_CACHE,mode==='e17');
 const usage=process.cpuUsage(cpu);
 console.log(JSON.stringify({mode,before,processPeakRssBytes:process.resourceUsage().maxRSS*1024,cpuMs:Math.round((usage.user+usage.system)/1000),ms:Math.round(performance.now()-started),result}));
}
