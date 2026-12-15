// Bounded public evidence: no provider content, URLs, credentials or IDs.
export function cityRefreshEvidence(snapshot){
  const registry=snapshot?.cityRegistry;
  if(!registry)return undefined;
  const evidence={version:1,enabled:true,registered:registry.entries.length,current:snapshot.records.filter(r=>r.state==='current').length};
  if(!validCityRefreshEvidence(evidence))throw Error('Invalid automatic city refresh counts');
  return evidence;
}
export function validCityRefreshEvidence(value){
  return !!(value&&Object.keys(value).sort().join(',')==='current,enabled,registered,version'&&value.version===1&&value.enabled===true&&
    Number.isSafeInteger(value.registered)&&value.registered>=0&&value.registered<=5000&&
    Number.isSafeInteger(value.current)&&value.current>=0&&value.current<=value.registered);
}
