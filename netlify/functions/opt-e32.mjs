import {getDeployStore} from '@netlify/blobs';
import {gate,page,start} from '../../prototypes/opt-01c/e32-gate.mjs';
export default async function status(req,ctx){
  const headers={'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow',
    'Content-Security-Policy':"default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"};
  const access=await gate(req,ctx,page,getDeployStore);
  if(!access) return new Response(null,{status:404,headers});
  const {store,commit}=access;
  const days=await Promise.all([1,2,3,4].map(async day=>
    await store.get('result-'+day,{type:'json'}) || await store.get('claim-'+day,{type:'json'}) || null));
  if(days.every(Boolean)) return Response.json({commit,days},{headers});
  const buttons=days.map((result,i)=>result?'':`<button name="day" value="${i+1}">Spustit den ${i+1}</button>`).join(' ');
  return new Response(`<!doctype html><html lang="cs"><meta charset="utf-8"><title>AJSEE E33</title>
  <h1>AJSEE E33</h1><p>${commit}</p><p>Pouze PR 383. Každý den lze spustit jednou, vždy s výběrem 300 akcí.</p>
  <form method="post" target="_blank" action="${start}">${buttons}</form></html>`,
  {headers:{...headers,'Content-Type':'text/html; charset=utf-8'}});
}
