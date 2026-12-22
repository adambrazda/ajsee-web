export const origin = 'https://deploy-preview-383--ajsee-demo.netlify.app';
export const start = '/.netlify/functions/opt-e32-background';
export const page = '/.netlify/functions/opt-e32';
export async function gate(req,ctx,path,open){
  const d=ctx.deploy;
  if(ctx.site?.id!=='d60f907d-3f5b-4480-aefa-1596440f31c7'||d?.context!=='deploy-preview'||
     d.published!==false||!/^[a-f0-9]{24}$/.test(d.id)||req.url!==origin+path) return;
  let day;
  if(path===start){
    if(req.method!=='POST'||req.headers.get('origin')!==origin||
       req.headers.get('sec-fetch-site')==='cross-site'||
       req.headers.get('content-type')?.split(';')[0]!=='application/x-www-form-urlencoded') return;
    const body=await req.text();
    if(!/^day=[1-4]$/.test(body)) return;
    day=Number(body.slice(4));
  }else if(path!==page||req.method!=='GET') return;
  const store=open({name:'opt-e33-v1',consistency:'strong'});
  const marker=await store.get('marker',{type:'json'});
  if(marker?.deploy!==d.id||!/^([a-f0-9]{40})$/.test(marker.commit)||
     !Number.isSafeInteger(marker.expires)||marker.expires<=Date.now()||marker.expires>Date.now()+43200000) return;
  return {store,day,commit:marker.commit};
}
