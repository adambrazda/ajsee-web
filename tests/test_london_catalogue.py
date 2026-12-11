import importlib.util
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from html import escape

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('london_import', ROOT / 'scripts/import-london-catalogue.py')
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)
BASE = MODULE.BASE


def card(id='304', title='Mamma Mia!', venue='Novello Theatre', url=None):
    url = url or f'{BASE}/london/shows/{id}-example'
    return (f'<div data-test-id="poster-show"><a data-test-id="poster-link-show" href="{escape(url)}">'
            '<picture><source type="image/webp" srcset="https://images.ctfassets.net/a/p.jpg?h=450&amp;fm=webp"></picture></a>'
            f'<p data-test-id="product-show">{escape(title)}</p><span data-test-id="venue-show">{escape(venue)}</span>'
            '<div data-test-id="from-price-show">From £30</div></div>')


def page(category, cards):
    return (f'<link rel="canonical" href="{BASE}/london/category/{category}">'
            f'<section id="category-container">{cards}</section>{card("999")}')


class CatalogueTest(unittest.TestCase):
    def build(self, shows, attractions, previous=None):
        with TemporaryDirectory() as directory:
            a, b = Path(directory) / 'shows.html', Path(directory) / 'attractions.html'
            a.write_text(page(MODULE.CATEGORIES[0], shows), encoding='utf-8')
            b.write_text(page(MODULE.CATEGORIES[1], attractions), encoding='utf-8')
            return MODULE.build_snapshot(a, b, '2026-12-09', previous)

    def test_seed(self):
        seed = json.loads((ROOT / 'content/london/catalogue.snapshot.json').read_text(encoding='utf-8'))
        rows = seed['products']
        self.assertEqual(len(rows), 235)
        self.assertEqual(len({r['todaytix_id'] for r in rows}), 235)
        self.assertEqual(sum(MODULE.CATEGORIES[1] in r['source_categories'] for r in rows), 12)
        for r in rows:
            self.assertEqual(MODULE.product_id(r['purchase_url']), r['todaytix_id'])
            self.assertEqual(MODULE.poster_url(r['poster_source_url']), r['poster_source_url'])
            self.assertEqual(r['publication_status'], 'review_required')
            self.assertEqual(r['live_status'], 'not_verified')
            self.assertEqual(r['media_rights_status'], 'review_required')
            self.assertFalse(any('price' in k.lower() for k in r))

    def test_merge_and_scope(self):
        data = self.build(card(), card() + card('22815', 'London Eye & River Cruise', url=f'{BASE}/london/shows/22815-london-eye-&-river-cruise'))
        self.assertEqual(len(data['products']), 2)
        self.assertEqual(data['products'][0]['source_categories'], list(MODULE.CATEGORIES))
        self.assertEqual(data['products'][1]['title'], 'London Eye & River Cruise')
        self.assertEqual(data['products'][0]['live_status'], 'not_verified')
        self.assertFalse(any('price' in k for k in data['products'][0]))

    def test_duplicate(self):
        with self.assertRaises(ValueError):
            self.build(card() + card(), card())

    def test_wrong_host(self):
        with self.assertRaises(ValueError):
            self.build(card(url='https://evil.example/london/shows/304-example'), card())

    def test_conflict(self):
        with self.assertRaises(ValueError):
            self.build(card(), card(title='Different production'))

    def test_wrong_category(self):
        with self.assertRaises(ValueError):
            MODULE.parse_snapshot(page(MODULE.CATEGORIES[0], card()), MODULE.CATEGORIES[1])

    def test_empty(self):
        with self.assertRaises(ValueError):
            self.build('', card())

    def test_prior_candidates_and_missing_ids(self):
        first = self.build(card() + card('308'), card())
        first['products'][0]['variant_group_candidate'] = 'example-group'
        second = self.build(card(), card(), first)
        self.assertEqual(second['products'][0]['variant_group_candidate'], 'example-group')
        self.assertEqual(second['missing_from_snapshot'], ['308'])
        changed = self.build(card(title='Changed'), card(title='Changed'), first)
        self.assertIsNone(changed['products'][0]['variant_group_candidate'])


    def test_classification_covers_snapshot_without_publication(self):
        import hashlib
        source = (ROOT / 'content/london/catalogue.snapshot.json').read_bytes()
        snapshot = json.loads(source)
        draft = json.loads((ROOT / 'content/london/catalogue.classification-draft.json').read_text(encoding='utf-8'))
        blob_sha = hashlib.sha1(f'blob {len(source)}\0'.encode() + source).hexdigest()
        self.assertEqual(draft['sourceBlob'], blob_sha)
        self.assertEqual(draft['snapshotDate'], snapshot['snapshotDate'])
        self.assertEqual(draft['status'], 'draft_review_required')
        self.assertEqual(len(draft['products']), len(snapshot['products']))
        categories = {None, 'musical', 'play', 'dance', 'opera', 'family_show', 'concert',
                      'immersive', 'comedy', 'special_show', 'attraction'}
        self.assertEqual(len({r['todaytix_id'] for r in draft['products']}), len(snapshot['products']))
        for row, original in zip(draft['products'], snapshot['products']):
            for key in ('todaytix_id', 'title', 'venue', 'variant_group_candidate'):
                self.assertEqual(row[key], original[key])
            self.assertEqual(row['review_status'], 'review_required')
            self.assertIn(row['editorial_category_candidate'], categories)
            self.assertIn(row['geography_candidate'], {'london_candidate', 'outside_london_candidate', 'review_required'})
            self.assertEqual(row['geography_basis'] == 'unresolved', row['geography_candidate'] == 'review_required')
            self.assertEqual(row['category_basis'] == 'unresolved', row['editorial_category_candidate'] is None)
            self.assertNotIn('purchase_url', row)
            self.assertNotIn('poster_source_url', row)
            if original['geography_candidate'] == 'outside_london_candidate' or original['venue'] in ('AO Arena Manchester', 'Utilita Arena Sheffield'):
                self.assertEqual(row['geography_candidate'], 'outside_london_candidate')


    def test_media_inventory_is_draft_and_matches_priority_sources(self):
        import hashlib
        source = (ROOT / 'content/london/catalogue.snapshot.json').read_bytes()
        snapshot = json.loads(source)
        media = json.loads((ROOT / 'content/london/catalogue.media-draft.json').read_text(encoding='utf-8'))
        blob_sha = hashlib.sha1(f'blob {len(source)}\0'.encode() + source).hexdigest()
        self.assertEqual(media['sourceBlob'], blob_sha)
        self.assertEqual(media['snapshotDate'], snapshot['snapshotDate'])
        self.assertEqual(media['status'], 'draft_review_required')
        priority = [p for p in snapshot['products'] if p['drive_match_status'] in
                    ('title_exact_normalized', 'title_alias_candidate')]
        self.assertEqual([r['todaytix_id'] for r in media['products']],
                         [p['todaytix_id'] for p in priority])
        for row, original in zip(media['products'], priority):
            self.assertEqual(row['inventory_id'], original['drive_inventory_ids'])
            self.assertEqual(row['folder_name'], original['drive_folder_names'])
            self.assertEqual(row['drive_group'], original['drive_groups'])
            self.assertEqual(row['folder_location_status'], 'unique_folder_name_match')
            self.assertEqual(row['rights_status'], 'review_required')
            self.assertEqual(row['visual_review_status'], 'not_inspected')
            self.assertEqual(row['copy_review_status'], 'not_inspected')
            self.assertIn(row['asset_metadata_status'], ('sampled', 'not_inspected'))
            evidence = row['evidence']
            self.assertEqual(evidence is not None, row['asset_metadata_status'] == 'sampled')
            if evidence:
                for key in ('artwork', 'production'):
                    self.assertGreater(evidence[key]['imageCount'], 0)
                    self.assertTrue(evidence[key]['folder'])
                self.assertTrue(evidence['artwork']['poster'])
                self.assertTrue(evidence['production']['example'])
        self.assertNotIn('drive.google.com', json.dumps(media))
        self.assertNotIn('resourcekey', json.dumps(media).lower())


if __name__ == '__main__':
    unittest.main()
