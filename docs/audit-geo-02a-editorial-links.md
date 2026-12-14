# GEO-02A – curated editorial links (2026-12-14)

GSC snapshot 2026-12-11 supplied by operator: sitemap 249 URLs, 92 indexed (36.9%), 157 discovered/not indexed. Editorial cohort 19 titles × six locales, 24/114 indexed. Six titles had no indexed locale. This is a historical report, not a crawl of today's deployment. Existing crawl-discovery tests ensure sitemap pages are reachable; this change improves contextual recommendations rather than fixing orphan URLs.

## Implementation

Three explicitly curated relatedSlugs per title (57 directed relationships; 342 planned same-language anchors across six languages). All 19 titles have at least two incoming editorial sources (range 2–4); all four previous explicit relationships retained, including the Phantom pair and Mary Poppins → My Fair Lady. Existing renderer, published-target checks, markup and contextual link deduplication reused. No body text, article publication dates, metadata, routes, affiliate links or styles changed. No claim that these links cause Google indexation. Keep existing sitemap lastmod behavior; this draft does not assert a production publication date.

Themes: West End experiences, stage adaptations, musical history, Broadway/European theatre. Some cross-theme links deliberately connect readers to other relevant stage productions; not all relationships are reciprocal. This is a curated starting cohort, not a mandatory three-links rule for future articles.

## Acceptance

- Netlify preview build including existing SEO verification and new built HTML test for all 114 routes: exact same-language related links, canonical/sitemap membership, hreflang, no duplicate contextual links, published targets, incoming coverage. Phantom test retains exact first recommendation rather than requiring a singleton array.
- Manually inspect representative Czech/English/German/Polish/Slovak/Hungarian article pages, mobile and desktop, including the two Phantom articles and a previously non-indexed article. No test purchases or affiliate clicks.
- No production merge or deploy without explicit approval; batch release after 16:37 CET if budget and daily-refresh eligibility permit. Preserve 200-credit reserve.
- Measure cohort indexation and GSC impressions/clicks at +28/+56 days after actual publication, using same URL cohort and recording removals/new content separately; no blanket reindex requests and no ranking promise. If no improvement, review individual URL Inspection and content/discovery evidence before expanding scope.

## Curated graph

| Source | Related targets | Incoming sources |
|---|---|---:|
| 10-west-end-musicals-worth-travelling-to-london-for | why-west-end-changed-how-i-experience-live-theatre; mamma-mia-from-abba-to-the-west-end; les-miserables-arena-spectacular-royal-albert-hall-2026 | 3 |
| why-west-end-changed-how-i-experience-live-theatre | 10-west-end-musicals-worth-travelling-to-london-for; grease-the-immersive-movie-musical-london-2026; jesus-christ-superstar-london-2026 | 3 |
| mamma-mia-from-abba-to-the-west-end | 10-west-end-musicals-worth-travelling-to-london-for; grease-the-immersive-movie-musical-london-2026; evita-from-madonna-to-rachel-zegler | 3 |
| grease-the-immersive-movie-musical-london-2026 | why-west-end-changed-how-i-experience-live-theatre; mamma-mia-from-abba-to-the-west-end; singin-in-the-rain-from-hollywood-to-the-stage | 3 |
| jesus-christ-superstar-london-2026 | why-west-end-changed-how-i-experience-live-theatre; evita-from-madonna-to-rachel-zegler; phantom-of-the-opera-2026 | 3 |
| evita-from-madonna-to-rachel-zegler | jesus-christ-superstar-london-2026; sunset-boulevard-the-hollywood-classic-that-became-a-musical; mamma-mia-from-abba-to-the-west-end | 3 |
| phantom-of-the-opera-2026 | phantom-of-the-opera-40th-anniversary-reunion; jesus-christ-superstar-london-2026; les-miserables-arena-spectacular-royal-albert-hall-2026 | 3 |
| phantom-of-the-opera-40th-anniversary-reunion | phantom-of-the-opera-2026; les-miserables-arena-spectacular-royal-albert-hall-2026; sunset-boulevard-the-hollywood-classic-that-became-a-musical | 2 |
| les-miserables-arena-spectacular-royal-albert-hall-2026 | 10-west-end-musicals-worth-travelling-to-london-for; phantom-of-the-opera-2026; notre-dame-de-paris-poland-2027 | 4 |
| notre-dame-de-paris-poland-2027 | les-miserables-arena-spectacular-royal-albert-hall-2026; muller-musical-nova-scena-bratislava; my-fair-lady-70-years-musical-legend | 3 |
| sunset-boulevard-the-hollywood-classic-that-became-a-musical | evita-from-madonna-to-rachel-zegler; singin-in-the-rain-from-hollywood-to-the-stage; phantom-of-the-opera-40th-anniversary-reunion | 4 |
| singin-in-the-rain-from-hollywood-to-the-stage | grease-the-immersive-movie-musical-london-2026; sunset-boulevard-the-hollywood-classic-that-became-a-musical; mary-poppins-from-film-to-west-end-stage | 3 |
| mary-poppins-from-film-to-west-end-stage | my-fair-lady-70-years-musical-legend; singin-in-the-rain-from-hollywood-to-the-stage; beetlejuice-in-prague-from-tim-burtons-film-to-the-stage | 3 |
| my-fair-lady-70-years-musical-legend | mary-poppins-from-film-to-west-end-stage; notre-dame-de-paris-poland-2027; sunset-boulevard-the-hollywood-classic-that-became-a-musical | 3 |
| beetlejuice-in-prague-from-tim-burtons-film-to-the-stage | sweeney-todd-prague-2026; mary-poppins-from-film-to-west-end-stage; muller-musical-nova-scena-bratislava | 4 |
| sweeney-todd-prague-2026 | beetlejuice-in-prague-from-tim-burtons-film-to-the-stage; chicago-the-musical-uk-tour-2027; who-cares-ballet-prague-2026 | 4 |
| chicago-the-musical-uk-tour-2027 | who-cares-ballet-prague-2026; sweeney-todd-prague-2026; my-fair-lady-70-years-musical-legend | 2 |
| who-cares-ballet-prague-2026 | chicago-the-musical-uk-tour-2027; sweeney-todd-prague-2026; beetlejuice-in-prague-from-tim-burtons-film-to-the-stage | 2 |
| muller-musical-nova-scena-bratislava | notre-dame-de-paris-poland-2027; sweeney-todd-prague-2026; beetlejuice-in-prague-from-tim-burtons-film-to-the-stage | 2 |
