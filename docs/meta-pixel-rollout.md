# META-01 — independent release, default disabled

Dataset 1699760048861824; GTM-T5NZVSSW, supplied version 7 (not independently verified). No direct pixel script, noscript beacon or CAPI. No production/preview flag changes in this PR.

## Release blockers
- Update cookie banner, privacy and cookie policies in all six languages and require renewed affirmative marketing consent where the previous choice did not cover Meta; preserve independent analytics choice and prior rejection. GDPR review of controller terms, transfers, retention and targeting before activation.
- Inspect actual published GTM v7, including all tags, consent initialization, PageView once per document, TicketClick only on ajsee_partner_click_gtm with product_type=tickets (not accommodation, voucher or partner roster). Include TodayTix if the CTA meets the same contract. Allow only partner, event_id, event_title, event_city, placement; no affiliate URLs, free text, search parameters, contact fields or coordinates. Review automatic advanced matching, automatic events and automatic PageView URLs/referrers. TicketClick is not Purchase.
- Test with dedicated preview configuration/test dataset or tightly scoped GTM preview, not production campaign events. Production activation only after explicit approval and privacy review: Netlify variable VITE_GTM_ENABLED=true, Production / Builds, then verified deploy. Rollback: false and rebuild.
- Verify static domain tag in production HTML, then Meta domain verification.
- Acceptance: undecided/rejected/analytics-only: no GTM/Meta requests; marketing-only: GTM and one PageView, no GA4; both: one of each; ticket partners: one TicketClick each; accommodation/roster: no TicketClick; revoke: immediate deny, pixel consent revoke if loaded, visible first-party _fbp/_fbc removal and reload, no new hits. Test all languages and city/detail routes, desktop/mobile, failed scripts, unchanged affiliate destinations. Verify Meta Test Events/Pixel Helper and Lighthouse. Third-party/HttpOnly cookies cannot be deleted by AJSEE.

Activation requires both VITE_GTM_ENABLED=true and VITE_META_CONSENT_REQUIRED=true in the same explicitly approved build context, after the localized disclosures and GTM tag audit. A lone GTM flag cannot activate the container. Neither variable is enabled by this PR.
