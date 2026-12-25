import {CAS_LUA} from './hybrid.mjs';
export function connectProbe(storage,values,counters,recordSwap){
  if(!process.connected||typeof process.send!=='function')throw Error('IPC required');
  let serial=0;
  const pending=new Map();
  process.on('message',({id,result,failed})=>{
    const item=pending.get(id);
    if(!item) return;
    pending.delete(id);
    if(failed)item.reject(Error('Storage request rejected'));
    else item.resolve(result);
  });
  const call=message=>new Promise((resolve,reject)=>{
    const id=++serial;
    pending.set(id,{resolve,reject});
    process.send({...message,id});
  });
  const bytes=v=>Buffer.byteLength(JSON.stringify(v));
  storage.blobs={
    async getWithMetadata(key,opts){
      if(opts.consistency!=='strong') throw Error('Strong reads required');
      counters.gets++;
      const data=await call({op:'read',key});
      if(data===null)return null;
      counters.readBytes+=bytes(data);
      return {data};
    },
    async setJSON(key,value,opts){
      if(opts.onlyIfNew!==true) throw Error('Conditional writes required');
      counters.sets++;
      const modified=await call({op:'write',key,value});
      if(modified){values.set(key,value);counters.writeBytes+=bytes(value);}
      return {modified};
    }
  };
  storage.redis={
    async get(key){
      if(key!==storage.key)throw Error('Unexpected pointer');
      return call({op:'pointer'});
    },
    async eval(script,keys,[old,next]){
      if(script!==CAS_LUA||keys.length!==1||keys[0]!==storage.key)throw Error('Unexpected CAS');
      const result=await call({op:'swap',expected:JSON.parse(old),value:JSON.parse(next)});
      if(result!==1)throw Error('CAS failed');
      recordSwap();
      // Rehearse a lost acknowledgement after a real conditional pointer change.
      throw Error('E34 lost acknowledgement');
    }
  };
  // The worker disconnects after verification.
}
