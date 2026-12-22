// The locked SDK forwards both write preconditions through set(). Preserve
// the JSON wire representation and fail closed on missing conditions/results.
export async function writeConditional(store,key,value,condition){
  if(Object.keys(condition).length!==1||
    !(condition.onlyIfNew===true||(typeof condition.onlyIfMatch==='string'&&condition.onlyIfMatch.length>0)))
    throw Error('missing-precondition');
  const body=JSON.stringify(value);
  if(typeof body!=='string')throw Error('invalid-json');
  const result=await store.set(key,body,condition);
  if(typeof result?.modified!=='boolean')throw Error('uncertain-write');
  return result;
}
