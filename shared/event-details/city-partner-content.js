// Content from the contracted provider, not an AJSEE review. The permitted
// hosts are deliberately narrower than arbitrary HTTPS image links.
import { ORIGIN } from './state.js';
const hosts={smsticket:['www.smsticket.cz','smsticket.cz','www.ticket.cz','ticket.cz'],colosseumticket:['www.datocms-assets.com'],ticketmaster:['s1.ticketm.net','s2.ticketm.net','s3.ticketm.net','s4.ticketm.net','s5.ticketm.net','s6.ticketm.net','s7.ticketm.net','s8.ticketm.net','s9.ticketm.net','images.ticketmaster.com','media.ticketmaster.com']};
export const FALLBACK=ORIGIN+'/images/fallbacks/concert0.jpg';
export const CONTENT_PROVIDERS=Object.freeze(Object.keys(hosts));
const plain=s=>typeof s==='string'&&s===s.trim()&&!/[<>]/.test(s);
export function approvedArtwork(provider,raw){
  try{
    const u=new URL(raw);
    if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||!hosts[provider]?.includes(u.hostname))return null;
    if(provider==='smsticket'&&!u.pathname.startsWith('/cdn/events/'))return null;
    if(/(?:fallback|placeholder|default[-_]?image)/i.test(u.pathname))return null;
    return u.href;
  }catch{return null;}
}
export function validPartnerContent(provider,c){
  return !!(c&&plain(c.description)&&c.description.length<=2000&&['cs','sk','en','de','pl','hu','und'].includes(c.language)&&
    (c.image===null||approvedArtwork(provider,c.image)===c.image));
}
export function sufficientPartnerContent(c,title){
  if(!c||typeof c.description!=='string')return false;
  const normalized=s=>s.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}\s]+/gu,' ').trim();
  const t=normalized(c.description),name=normalized(title);
  return t.length>=160&&new Set(t.split(' ')).size>=20&&t!==name&&!/^(?:testovací náhled|izolovaný integrační test)/i.test(c.description);
}
export function contentImage(provider,content,title){
  return validPartnerContent(provider,content)&&content.image?{url:content.image,alt:'Propagační vizuál: '+title,fit:'contain',providerArtwork:true}:{url:FALLBACK,alt:''};
}
export function equalPartnerContent(a,b){
  return !!a&&!!b&&a.description===b.description&&a.language===b.language&&a.image===b.image;
}
