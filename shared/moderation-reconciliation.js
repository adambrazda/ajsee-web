import {createHash} from 'node:crypto';
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const entry=v=>object(v)&&typeof v.etag==='string'&&!!v.etag.trim()&&object(v.data);
const metadataValid=(record,application)=> {
 const sorted=Object.fromEntries(Object.entries(application).sort(([a],[b])=>a<b?-1:a>b?1:0));
 const m=record.metadata;
 return object(m)&&Object.keys(m).length===Object.keys(application).length+3&&m.ajseeMetadataHash===digest(sorted)&&Object.entries(application).every(([k,v])=>Object.hasOwn(m,k)&&m[k]===v);
};
const result=status=>({status,canAutoRecover:false});
export async function diagnoseModeration(store,key){
 if(typeof key!=='string'||key.length>600||!/^comments\/pending\/(blog|review|microguide)\/[a-z0-9]+(?:-[a-z0-9]+)*\/(cs|en|de|sk|pl|hu)\/\d{14,20}-[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(key))return result('invalid-key');
 try{
  const read=k=>store.getWithMetadata(k,{type:'json',consistency:'strong'});
  const claimKey='moderation-claims/'+createHash('sha256').update(key).digest('hex');
  const keys=[claimKey,key,key.replace('comments/pending/','comments/approved/'),key.replace('comments/pending/','comments/rejected/')];
  const first=await Promise.all(keys.map(read));
  const second=await Promise.all(keys.map(read));
  if(first.some((v,i)=>JSON.stringify(v)!==JSON.stringify(second[i])))return result('unstable');
  const [claim,source,approved,rejected]=second;
  if(approved!==null&&rejected!==null)return result('decision-conflict');
  if(claim===null)return result('no-claim');
  if(!entry(claim))return result('invalid-claim');
  const c=claim.data;
  if(c.version===undefined&&Object.keys(c).length===1&&['approved','rejected'].includes(c.destinationStatus))return result('legacy-hold');
  if(c.version!==1||!uuid(c.operationId)||!uuid(c.destinationOperationId)||c.operationId===c.destinationOperationId||!['approved','rejected'].includes(c.destinationStatus)||typeof c.sourceEtag!=='string'||!c.sourceEtag.trim()||!hash(c.sourceHash)||!hash(c.destinationHash)||typeof c.claimedAt!=='string'||!Number.isFinite(Date.parse(c.claimedAt))||claim.metadata?.ajseeOperationId!==c.operationId||claim.metadata?.ajseePayloadHash!==digest(c)||!metadataValid(claim,{}))return result('invalid-claim');
  const dest=c.destinationStatus==='approved'?approved:rejected;
  const opposite=c.destinationStatus==='approved'?rejected:approved;
  if(opposite!==null)return result('decision-conflict');
  if(source!==null&&(!entry(source)||source.etag!==c.sourceEtag||digest(source.data)!==c.sourceHash||source.data.status!=='pending'))return result('source-mismatch');
  if(dest!==null&&(!entry(dest)||digest(dest.data)!==c.destinationHash||dest.metadata?.ajseeOperationId!==c.destinationOperationId||dest.metadata?.ajseePayloadHash!==c.destinationHash||dest.data.status!==c.destinationStatus||dest.metadata?.type!=='article-comment'||!metadataValid(dest,{type:'article-comment',status:dest.data.status,postType:dest.data.postType,postId:dest.data.postId,language:dest.data.language})))return result('destination-mismatch');
  return result(source===null?(dest===null?'records-missing':'completed'):(dest===null?'destination-missing':'cleanup-pending'));
 }catch{return result('unavailable');}
}
