// Only the canonical production origin is authoritative. Never follow a
// redirect or derive this URL from a preview, request header or Blob payload.
export const PUBLISHED_DEPLOY_URL = 'https://ajsee.cz/.netlify/functions/published-deploy';
export function validDeployId(value) {
  return typeof value === 'string' && /^[a-f0-9]{24}$/.test(value);
}
export async function readPublishedDeploy({fetchFn=fetch}={}) {
  const response=await fetchFn(PUBLISHED_DEPLOY_URL,{
    method:'GET',redirect:'error',cache:'no-store',
    headers:{Accept:'application/json','Cache-Control':'no-cache'},
    signal:AbortSignal.timeout(5000)
  });
  if (!response.ok) throw Error('Published deploy endpoint HTTP '+response.status);
  const type=response.headers.get('content-type')||'';
  if (!type.toLowerCase().startsWith('application/json')) throw Error('Unexpected published deploy content type');
  const data=await response.json();
  if (data?.published!==true || !validDeployId(data.deployId)) throw Error('Invalid published deploy response');
  return data.deployId;
}
