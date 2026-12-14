import { mkdir,writeFile } from 'node:fs/promises';
import { buildCityCatalogPreview } from './build-city-catalog-preview.mjs';
import { rehearseCityIndexing } from './rehearse-city-indexing.mjs';

const enabled=process.env.CONTEXT==='deploy-preview';
await mkdir('generated/catalog-http-preview',{recursive:true});
await writeFile('generated/catalog-http-preview/marker.json',JSON.stringify({version:1,enabled,context:enabled?'deploy-preview':'disabled'}));
if(enabled){
  await buildCityCatalogPreview({rehearse:rehearseCityIndexing});
  console.log('[catalog HTTP preview] isolated fixtures enabled; production publication unchanged');
}
