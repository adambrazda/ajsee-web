// Exact comparison of independently generated, immutable logical assets.
// Never accept a digest in place of the original value or skip JSON validity.
import {isDeepStrictEqual} from 'node:util';

export function equalParsedAsset(actual,expected){
 if(typeof actual!=='string'||typeof expected!=='string')return false;
 const trusted=JSON.parse(expected);
 return actual===expected||isDeepStrictEqual(JSON.parse(actual),trusted);
}

// The dependent asset is a map of string HTML bodies, in published order.
// Compare the original canonical JSON by page-sized fragments: no second
// multi-megabyte JSON string or duplicate parsed map is necessary.
// Undefined represents the legacy occurrence-only release, not an empty map.
export function matchesDependentAsset(raw,html){
 if(html===undefined)return raw===undefined;
 if(typeof raw!=='string'||html===null||typeof html!=='object'||Array.isArray(html))return false;
 let offset=0;
 function consume(fragment){
  if(!raw.startsWith(fragment,offset))return false;
  offset+=fragment.length;
  return true;
 }
 if(!consume('{"version":1,"html":{'))return false;
 let first=true;
 for(const [url,body] of Object.entries(html)){
  if(typeof body!=='string'||(!first&&!consume(','))||!consume(JSON.stringify(url)+':')||!consume(JSON.stringify(body)))return false;
  first=false;
 }
 return consume('}}')&&offset===raw.length;
}

// The original renderer tolerated noncanonical JSON at this boundary. Keep
// its exact semantic fallback; the canonical path avoids a second parse.
export function matchesDependentBaseline(raw,html){
 if(matchesDependentAsset(raw,html))return true;
 const stored=JSON.parse(raw);
 return stored.version===1&&isDeepStrictEqual(stored.html,html);
}
