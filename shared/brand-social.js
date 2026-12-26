// Only replace the known generic AJSEE logo fallback. Never replace a show's
// or editorial page's own image, or rewrite unknown/multiple-image metadata.
const ORIGIN = 'https://ajsee.cz';
export const SOCIAL_CARD = ORIGIN + '/images/ajsee-social-card.jpg';
const generic = new Set([ORIGIN + '/images/logo-ajsee.png', '/images/logo-ajsee.png']);
const alt = {cs:'Logo AJSEE',en:'AJSEE logo',de:'AJSEE-Logo',sk:'Logo AJSEE',pl:'Logo AJSEE',hu:'AJSEE logó'};
export function applyBrandSocialImage(doc,lang) {
  const title=doc.head.querySelector('meta[property="og:title"]');
  // A shared page without any picture of its own gets the AJSEE card.
  if(title&&!doc.head.querySelector('meta[property^="og:image"],meta[name^="twitter:image"]')){
    const node=doc.createElement('meta');node.setAttribute('property','og:image');node.content=[...generic][0];title.after(node);
  }
  const og=[...doc.head.querySelectorAll('meta[property="og:image"]')];
  if(og.length!==1 || !generic.has(og[0].content)) return false;
  const tw=[...doc.head.querySelectorAll('meta[name="twitter:image"]')];
  if(tw.length>1 || (tw.length===1 && !generic.has(tw[0].content))) return false;
  const description=alt[lang] || alt.cs;
  og[0].content=SOCIAL_CARD;
  // Structured image properties must follow the root image tag.
  for(const node of doc.head.querySelectorAll('meta[property^="og:image:"]')) node.remove();
  let anchor=og[0];
  for(const [property,content] of Object.entries({
    'og:image:secure_url':SOCIAL_CARD,'og:image:type':'image/jpeg',
    'og:image:width':'1200','og:image:height':'630','og:image:alt':description
  })){
    const node=doc.createElement('meta');
    node.setAttribute('property',property);node.content=content;
    anchor.after(node);anchor=node;
  }
  for(const [name,content] of Object.entries({'twitter:card':'summary_large_image','twitter:image':SOCIAL_CARD,'twitter:image:alt':description})){
    const matches=[...doc.head.querySelectorAll('meta[name="'+name+'"]')];
    const node=matches.shift() || doc.createElement('meta');
    for(const duplicate of matches)duplicate.remove();
    node.name=name;node.content=content;
    if(!node.parentNode)doc.head.appendChild(node);
  }
  return true;
}
