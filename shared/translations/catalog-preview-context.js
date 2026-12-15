// Only PR 377 may rehearse regular catalogue detail localization.
export const CATALOG_PREVIEW_ORIGIN='https://deploy-preview-377--ajsee-demo.netlify.app';
export const catalogPreviewBuild=(env=process.env)=>env.CONTEXT==='deploy-preview'&&(String(env.REVIEW_ID)==='377'||env.DEPLOY_PRIME_URL===CATALOG_PREVIEW_ORIGIN);
export function catalogPreviewContext(url,context){
 return url.origin===CATALOG_PREVIEW_ORIGIN&&context?.site?.name==='ajsee-demo'&&context?.deploy?.context==='deploy-preview'&&context?.deploy?.published===false&&typeof context.deploy.id==='string'&&/^[a-zA-Z0-9_-]{12,80}$/.test(context.deploy.id);
}
