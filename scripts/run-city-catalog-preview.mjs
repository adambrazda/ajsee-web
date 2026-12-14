import { buildCityCatalogPreview } from './build-city-catalog-preview.mjs';
import { rehearseCityIndexing } from './rehearse-city-indexing.mjs';

if (process.env.CONTEXT === 'deploy-preview') await buildCityCatalogPreview({rehearse:rehearseCityIndexing});
