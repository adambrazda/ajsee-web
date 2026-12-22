import {getDeployStore} from '@netlify/blobs';
import {gate,page,start} from '../../prototypes/opt-01c/e32-gate.mjs';
export default async function status(req,ctx){
  const headers={'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow',
    'Content-Security-Policy':"default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"};
  const access=await gate(req,ctx,page,getDeployStore);
  if(!access) return new Response(null,{status:404,headers});
  const {store,commit}=access;
  const result=await store.get('result-4',{type:'json'}) || await store.get('claim-4',{type:'json'});
  if(result) return Response.json({commit,...result},{headers});
  return new Response(`<!doctype html><html lang="cs"><meta charset="utf-8"><title>AJSEE E34</title>
  <h1>AJSEE E34</h1><p>${commit}</p><p>PR 383. Pouze dočasná data náhledu, 300 akcí, den 4.</p>
  <form method="post" target="_blank" action="${start}"><button name="day" value="4">Ověřit publikaci v Netlify Blobs</button></form></html>`,
  {headers:{...headers,'Content-Type':'text/html; charset=utf-8'}});
}
