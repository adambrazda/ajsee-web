// PR 377 is the original operator rehearsal; PR 380 is read-only integration.
export const CATALOG_PREVIEW_ORIGIN='https://deploy-preview-377--ajsee-demo.netlify.app';
export const INTEGRATION_PREVIEW_ORIGIN='https://deploy-preview-380--ajsee-demo.netlify.app';
export const catalogPreviewBuild=(env=process.env)=>env.CONTEXT==='deploy-preview'&&(['377','380','381'].includes(String(env.REVIEW_ID))||[CATALOG_PREVIEW_ORIGIN,INTEGRATION_PREVIEW_ORIGIN,'https://deploy-preview-381--ajsee-demo.netlify.app'].includes(env.DEPLOY_PRIME_URL));
export function catalogPreviewContext(url,context){
 return url.origin===CATALOG_PREVIEW_ORIGIN&&context?.site?.name==='ajsee-demo'&&context?.deploy?.context==='deploy-preview'&&context?.deploy?.published===false&&typeof context.deploy.id==='string'&&/^[a-zA-Z0-9_-]{12,80}$/.test(context.deploy.id);
}

// Integration gets the same read-only catalogue routes, never operator writes.
export function catalogPreviewReadContext(url,context){
 return catalogPreviewContext(url,context)||(url.origin===INTEGRATION_PREVIEW_ORIGIN&&context?.site?.name==='ajsee-demo'&&context?.deploy?.context==='deploy-preview'&&context?.deploy?.published===false&&typeof context.deploy.id==='string'&&/^[a-zA-Z0-9_-]{12,80}$/.test(context.deploy.id));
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
