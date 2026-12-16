// Provider-declared language is evidence, not linguistic detection.
export function providerLanguage(value){
  if(typeof value!=='string'||!/^([a-z]{2})(?:[-_][a-zA-Z0-9]{2,8})*$/i.test(value.trim()))return 'und';
  return value.trim().split(/[-_]/)[0].toLowerCase();
}
