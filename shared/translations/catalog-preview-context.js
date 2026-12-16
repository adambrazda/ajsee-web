// Only PR 377 may rehearse regular catalogue detail localization.
export const CATALOG_PREVIEW_ORIGIN='https://deploy-preview-377--ajsee-demo.netlify.app';
export const catalogPreviewBuild=(env=process.env)=>env.CONTEXT==='deploy-preview'&&(String(env.REVIEW_ID)==='377'||env.DEPLOY_PRIME_URL===CATALOG_PREVIEW_ORIGIN);
export function catalogPreviewContext(url,context){
 return url.origin===CATALOG_PREVIEW_ORIGIN&&context?.site?.name==='ajsee-demo'&&context?.deploy?.context==='deploy-preview'&&context?.deploy?.published===false&&typeof context.deploy.id==='string'&&/^[a-zA-Z0-9_-]{12,80}$/.test(context.deploy.id);
}

// Preparation only: no route, sitemap, translation or write authorization.
export const productionPreparationBuild=(env=process.env)=>env.CONTEXT==='production'&&env.BRANCH==='main'&&env.AJSEE_ATE_PREPARE_PRODUCTION==='true'&&/^[a-zA-Z0-9_-]{12,80}$/.test(env.DEPLOY_ID||'');
export const fullSourcePreparationBuild=(env=process.env)=>env.CONTEXT==='deploy-preview'||productionPreparationBuild(env);

// Public promotion is an explicit, separate production-only action.
export const productionPublicBuild=(env=process.env)=>productionPreparationBuild(env)&&env.AJSEE_ATE_PUBLIC_RELEASE==='true'&&env.AJSEE_ATE_MIGRATE_V2!=='true';
export function assertPublicBuildGate(env=process.env){
 if(env.CONTEXT==='production'&&env.AJSEE_ATE_PUBLIC_RELEASE==='true'&&!productionPublicBuild(env))throw Error('ATE publication requires preparation and migration disabled');
 return productionPublicBuild(env);
}
