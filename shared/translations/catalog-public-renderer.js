// Shared publication-ready renderer and eligibility plan. No production
// activation here: only the admin rehearsal and private build use this path.
import {catalogSeoCluster} from './catalog-seo.js';
import {renderOperatorDetail} from './operator-detail-preview.js';
import {readLocalizedRelease} from './catalog-localized-release.js';
import {resolveCityTitle} from './city-title-localization.js';
export function productionCatalogClusters(args){
 const result=new Map();
 for(const [slug,cluster] of readLocalizedRelease(args)){
  const variants=new Map(cluster.variants);
  // Keep the existing Czech description verbatim. It joins hreflang only
  // if the verified complete Czech text already equals its published copy.
  const cs=variants.get('cs'),original=cluster.record.event.partnerContent;
  if(cs&&(original?.language!=='cs'||original.description!==cs.description))variants.delete('cs');
  if(variants.size)result.set(slug,{record:cluster.record,variants,...catalogSeoCluster(slug,variants)});
 }
 return result;
}
export function renderPublicCatalogVariant(shell,cluster,lang,now,{titleSources=new Map(),allUiLanguages=false}={}){
 const variant=cluster?.variants.get(lang);
 if(!variant||variant.sample.record.slug!==cluster.record.slug)throw Error('Missing public variant');
 const title=titleSources.get(cluster.record.slug);
 const displayTitle=title?.id===cluster.record.id&&title.original===cluster.record.event.title?resolveCityTitle(title,lang):null;
 return renderOperatorDetail(shell,variant.sample,lang,variant.kind==='cached'?variant.description:null,now,{
  catalogRoute:true,displayTitle,seoLanguages:cluster.languages,publicPage:true,allUiLanguages
 });
}
