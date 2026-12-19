import {createRuntimeReleaseMarker} from '../../shared/translations/catalog-runtime-release.js';
import {buildLocalizedRelease,readLocalizedRelease} from '../../shared/translations/catalog-localized-release.js';
import {catalogPreviewSample} from '../../shared/translations/catalog-translation-preview.js';
import {readFullSourceBundle} from '../../shared/translations/full-source-bundle.js';
import {createCityTitleBundle} from '../../shared/translations/city-title-bundle.js';

// Previous cache must come from the verified active release, not the candidate.
export function rebuildDailyLocalization({previous,manifest,snapshot,bundle,feeds,translationPolicy,now,deployId}){
 const prior=JSON.parse(previous['localized-release.json']);
 if(prior.version!==1||!Array.isArray(prior.migration))throw Error('Verified previous localization required');
 const args={manifest,snapshot,now,deployId};
 const fullSourcesById=readFullSourceBundle({...args,bundle});
 const options={...args,fullSourcesById,translationPolicy,makeSample:catalogPreviewSample};
 const {release,summary}=buildLocalizedRelease({...options,v2Records:prior.migration});
 const clusters=readLocalizedRelease({...options,release});
 const {bundle:titles}=createCityTitleBundle({...args,feeds});
 const marker=createRuntimeReleaseMarker({deployId,release,bundle,titles,mode:'rehearsal'});
 return {protectedFiles:{'runtime-release.json':JSON.stringify(marker),'localized-release.json':JSON.stringify(release),'full-sources.json':JSON.stringify(bundle),'title-sources.json':JSON.stringify(titles)},clusters,summary};
}
