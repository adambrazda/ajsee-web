import { validDeployId } from '../../shared/published-deploy.js';

const headers={
  'Cache-Control':'no-store, max-age=0',
  'Netlify-CDN-Cache-Control':'no-store',
  'X-Robots-Tag':'noindex, nofollow',
  'Content-Type':'application/json; charset=utf-8'
};

// Read-only; platform context is the authority, never caller input.
// No access to Blobs, credentials, history hashes or site identifiers.
export default function publishedDeploy(request, context) {
  if (request.method!=='GET' && request.method!=='HEAD') {
    return new Response(null,{status:405,headers:{...headers,Allow:'GET, HEAD'}});
  }
  const deploy=context?.deploy;
  const published=deploy?.context==='production' && deploy.published===true && validDeployId(deploy.id);
  const body=published?{published:true,deployId:deploy.id}:{published:false};
  return new Response(request.method==='HEAD'?null:JSON.stringify(body),{status:published?200:409,headers});
}
