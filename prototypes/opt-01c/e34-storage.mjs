import {writeConditional} from './e34-conditional.mjs';
// Fixed PR-only storage bridge. The worker receives no credentials, URLs or SDK clients.
import {randomUUID,createHash} from 'node:crypto';
import {readDailyCheckpoint} from './daily-isolation.mjs';

const readOptions={type:'json',consistency:'strong'};
const size=v=>Buffer.byteLength(JSON.stringify(v));
const hash=data=>createHash('sha256').update(data).digest('hex');
const validKey=k=>typeof k==='string'&&/^(block|manifest)\/[a-f0-9]{64}$/.test(k);
export function createDeployProbe(store,stats){
  const prefix='e34/'+randomUUID()+'/';
  const owned=new Set();
  let active,committed=false,phase='seed';
  Object.assign(stats,{backend:'deploy-blobs-etag',seed:{},work:{},cleanup:{}});
  function count(key,n=1){
    const row=stats[phase];
    row[key]=(row[key]||0)+n;
    if((row.gets||0)+(row.sets||0)+(row.deletes||0)>1600) throw Error('operation-budget');
  }
  async function get(key){
    count('gets');
    const entry=await store.getWithMetadata(prefix+key,readOptions);
    if(entry) count('readBytes',size(entry.data));
    return entry;
  }
  async function put(key,value,opts={onlyIfNew:true}){
    if(owned.size>=150&&!owned.has(key))throw Error('object-budget');
    owned.add(key);
    count('sets');
    const r=await writeConditional(store,prefix+key,value,opts);
    if(r?.modified!==true)throw Error('conditional-write');
    count('writeBytes',size(value));
  }
  async function batch(keys,fn){
    for(let i=0;i<keys.length;i+=4){
      const jobs=await Promise.allSettled(keys.slice(i,i+4).map(fn));
      const failure=jobs.find(x=>x.status==='rejected');
      if(failure) throw failure.reason;
    }
  }
  async function seed(path){
    const {pointer,values}=await readDailyCheckpoint(path,3);
    const key='manifest/'+pointer.id;
    const manifest=JSON.parse(values.get(key));
    const keys=new Set();
    for(const entry of manifest.entries)for(const part of entry.parts??entry.pages.flatMap(p=>p.parts))keys.add('block/'+part);
    await batch([...keys],async k=>{
      if(!validKey(k)||!values.has(k))throw Error('missing-seed');
      await put(k,values.get(k));
    });
    await put(key,values.get(key));
    await put('active',pointer);
    count('sets');
    const duplicate=await writeConditional(store,prefix+'active',{id:pointer.id,revision:6},{onlyIfNew:true});
    const initial=await get('active');
    if(duplicate.modified!==false||initial?.data?.revision!==4||initial?.data?.id!==pointer.id)
      throw Error('duplicate-seed');
    stats.duplicateRejected=true;
    active=pointer;
    phase='work';
  }
  async function handle({op,key,value,expected}){
    if(phase!=='work'||!active) throw Error('unseeded');
    if(op==='pointer')return (await get('active'))?.data;
    if(op==='swap'){
      const old=await get('active');
      if(committed||!old?.etag||old.data.id!==active.id||old.data.revision!==4||
        expected?.id!==active.id||expected.revision!==4||value?.revision!==5||
        !owned.has('manifest/'+value.id))throw Error('unexpected-swap');
      await put('active',value,{onlyIfMatch:old.etag});
      committed=true;
      count('sets');
      const stale=await writeConditional(store,prefix+'active',{id:active.id,revision:6},{onlyIfMatch:old.etag});
      const current=(await get('active'))?.data;
      if(stale.modified!==false)throw Error('stale-swap');
    if(current?.revision!==5||current.id!==value.id)throw Error('wrong-revision');
      stats.staleRejected=true;
      return 1;
    }
    if(!validKey(key))throw Error('key');
    if(op==='read')return (await get(key))?.data??null;
    if(op!=='write'||typeof value!=='string'||value.length>1500000||
       hash(key.startsWith('block/')?Buffer.from(value,'base64'):value)!==key.split('/')[1])throw Error('object');
    await put(key,value);
    return true;
  }
  async function cleanup(){
    phase='cleanup';
    stats.attempted=owned.size;
    let removed=0;
    await batch([...owned],async k=>{
      for(let attempt=0;attempt<2;attempt++){
        try{
          count('deletes');
          await store.delete(prefix+k);
          if((await get(k))===null){removed++;break;}
        }catch{ /* Only retry removal of this probe's own keys. */ }
      }
    });
    stats.removed=removed;
    if(removed!==owned.size)throw Error('cleanup');
  }
  return {seed,handle,cleanup};
}
