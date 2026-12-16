export const CONSENT_KEY = 'ajsee_cookie_consent_v1';
export const GA4_MEASUREMENT_ID = 'G-K0ZS0D9JLK';
export const GTM_ID = 'GTM-T5NZVSSW';
// Exact property access is needed for Vite's production substitution.
const GTM_REQUESTED = typeof import.meta.env !== 'undefined' && import.meta.env.VITE_GTM_ENABLED === 'true';
// Do not start the shared GTM container until the new consent contract is released.
export const META_CONSENT_REQUIRED = typeof import.meta.env !== 'undefined' && import.meta.env.VITE_META_CONSENT_REQUIRED === 'true';
export const GTM_ENABLED = GTM_REQUESTED && META_CONSENT_REQUIRED;
export const MARKETING_CONSENT_VERSION = 2;
export const marketingConsentGranted = consent => consent?.marketing === true && (!META_CONSENT_REQUIRED || consent.marketingVersion === MARKETING_CONSENT_VERSION);
