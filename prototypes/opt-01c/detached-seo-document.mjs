import {JSDOM} from 'jsdom';

// One inert browser realm per verification invocation. Each parse constructs a
// new detached HTML document; no DOM, URL or parse state is reused across pages.
// Never use this for rendering that depends on a live window or layout.
export function createDetachedSeoParser(){
 const realm=new JSDOM('',{url:'https://ajsee.cz/'});
 const parser=new realm.window.DOMParser();
 let closed=false;
 let active=false;
 return {
  withDocument(html,url,visit){
   if(closed||active)throw Error('Detached SEO parser unavailable');
   active=true;
   try{
    realm.reconfigure({url});
    const doc=parser.parseFromString(html,'text/html');
    // Preserve legacy URL resolution if a later jsdom implementation changes
    // detached document URL inheritance. Never silently accept a different base.
    if(doc.URL===new URL(url).href&&doc.defaultView===null){
     return visit(doc,()=>serializeDetachedHtml(doc));
    }
    const fallback=new JSDOM(html,{url});
    try{return visit(fallback.window.document,()=>fallback.serialize());}
    finally{fallback.window.close();}
   }finally{active=false;}
  },
  close(){if(!closed){closed=true;realm.window.close();}}
 };
}

// The HTML serializer used by jsdom exposes the same element serialization
// through outerHTML. Preserve the document-level comments and doctype too.
// History must still undergo the original serialize -> parse round trip.
function serializeDetachedHtml(doc){
 return [...doc.childNodes].map(node=>{
  switch(node.nodeType){
   case 1:return node.outerHTML;
   case 8:return '<!--'+node.data+'-->';
   case 10:return '<!DOCTYPE '+node.name+'>';
   default:throw Error('Unexpected HTML document node');
  }
 }).join('');
}
