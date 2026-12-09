"""Import saved public white-label pages into an unpublished catalogue snapshot."""
import argparse
import json
import re
from datetime import date
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit

BASE = 'https://ajsee.tixculture.com'
CATEGORIES = ('all-shows-lon', 'all-attractions-lon')
VOID = set('area base br col embed hr img input link meta param source track wbr'.split())
CORE = ('title', 'venue', 'purchase_url', 'poster_source_url')
CANDIDATES = ('drive_match_status', 'drive_inventory_ids', 'drive_folder_names',
              'drive_groups', 'editorial_category_candidate', 'geography_candidate',
              'variant_group_candidate')
DEFAULTS = dict(zip(CANDIDATES, ('unmatched', '', '', '', None, 'review_required', None)))


def product_id(url):
    match = re.fullmatch(r'https://ajsee\.tixculture\.com/london/shows/([0-9]+)-[a-zA-Z0-9&-]+', url)
    if not match:
        raise ValueError(f'Unsupported product URL: {url!r}')
    return match[1]


def poster_url(url):
    if not url:
        return ''
    parsed = urlsplit(url)
    if parsed.scheme != 'https' or parsed.netloc != 'images.ctfassets.net' or not parsed.path.startswith('/') or parsed.fragment:
        raise ValueError(f'Unsupported poster URL: {url!r}')
    return url


class CatalogueParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []
        self.scope = None
        self.card_depth = None
        self.capture = None
        self.card = None
        self.rows = []
        self.canonical = None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        depth = len(self.stack)
        if tag == 'link' and a.get('rel') == 'canonical':
            self.canonical = a.get('href')
        if a.get('id') == 'category-container':
            self.scope = depth
        marker = a.get('data-test-id', '') or ''
        if self.scope is not None and tag == 'div' and marker.startswith('poster-'):
            if self.card is not None:
                raise ValueError('Nested catalogue card')
            self.card_depth = depth
            self.card = {'title': '', 'venue': '', 'purchase_url': '', 'poster_source_url': ''}
        if self.card is not None:
            if marker.startswith('product-'):
                self.capture = (depth, 'title')
            elif marker.startswith('venue-'):
                self.capture = (depth, 'venue')
            elif tag == 'a' and marker.startswith('poster-link-'):
                self.card['purchase_url'] = a.get('href', '')
            elif tag == 'source' and a.get('type') == 'image/webp' and not self.card['poster_source_url']:
                self.card['poster_source_url'] = a.get('srcset', '')
        if tag not in VOID:
            self.stack.append(tag)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in VOID:
            self.handle_endtag(tag)

    def handle_data(self, data):
        if self.capture is not None and self.card is not None:
            self.card[self.capture[1]] += data

    def handle_endtag(self, tag):
        if tag not in self.stack:
            return
        depth = len(self.stack) - 1 - self.stack[::-1].index(tag)
        if self.capture is not None and depth <= self.capture[0]:
            self.capture = None
        if self.card_depth is not None and depth <= self.card_depth:
            row = self.card
            row['title'] = ' '.join(row['title'].split())
            row['venue'] = ' '.join(row['venue'].split())
            if not row['title']:
                raise ValueError('Missing product title')
            row['todaytix_id'] = product_id(row['purchase_url'])
            row['poster_source_url'] = poster_url(row['poster_source_url'])
            self.rows.append(row)
            self.card = self.card_depth = None
        if self.scope is not None and depth <= self.scope:
            self.scope = None
        del self.stack[depth:]


def parse_snapshot(html, category):
    if category not in CATEGORIES:
        raise ValueError('Unknown category')
    parser = CatalogueParser()
    parser.feed(html)
    parser.close()
    if parser.canonical != f'{BASE}/london/category/{category}':
        raise ValueError('Unexpected canonical URL')
    rows = parser.rows
    ids = {row['todaytix_id'] for row in rows}
    if parser.card is not None or not rows or len(ids) != len(rows):
        raise ValueError('Empty, incomplete or duplicate catalogue cards')
    return rows


def build_snapshot(shows, attractions, snapshot_date, previous=None):
    date.fromisoformat(snapshot_date)
    sources = []
    merged = {}
    for category, path in zip(CATEGORIES, (shows, attractions)):
        rows = parse_snapshot(path.read_text(encoding='utf-8-sig'), category)
        sources.append({'url': f'{BASE}/london/category/{category}', 'file': path.name, 'renderedProducts': len(rows)})
        for row in rows:
            key = row['todaytix_id']
            if key in merged:
                if any(merged[key][k] != row[k] for k in ('title', 'purchase_url')):
                    raise ValueError(f'Conflicting title or URL for {key}')
                if merged[key]['venue'] and row['venue'] and merged[key]['venue'] != row['venue']:
                    raise ValueError(f'Conflicting venue for {key}')
                for field in ('venue', 'poster_source_url'):
                    if not merged[key][field]:
                        merged[key][field] = row[field]
                merged[key]['source_categories'].append(category)
            else:
                merged[key] = {**row, 'source_categories': [category]}
    old = {row['todaytix_id']: row for row in (previous or {}).get('products', [])}
    products = []
    for position, (key, row) in enumerate(merged.items(), 1):
        prior = old.get(key, {})
        candidates = dict(DEFAULTS)
        if all(prior.get(k) == row[k] for k in CORE):
            candidates.update({k: prior[k] for k in CANDIDATES if k in prior})
        products.append({'position': position, **row, **candidates,
                         'publication_status': 'review_required', 'live_status': 'not_verified',
                         'media_rights_status': 'review_required'})
    return {'source': sources[0]['url'], 'snapshotDate': snapshot_date,
            'status': 'draft_review_required', 'completeness': 'Saved cards only; live availability and coverage not verified.',
            'sources': sources, 'products': products,
            'missing_from_snapshot': sorted(old.keys() - merged.keys())}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--shows', type=Path, required=True)
    parser.add_argument('--attractions', type=Path, required=True)
    parser.add_argument('--date', required=True)
    parser.add_argument('--previous', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    previous = json.loads(args.previous.read_text(encoding='utf-8')) if args.previous else None
    result = build_snapshot(args.shows, args.attractions, args.date, previous)
    # Never overwrite an existing snapshot; review diffs before promotion.
    with args.output.open('x', encoding='utf-8') as out:
        json.dump(result, out, ensure_ascii=False, indent=2)
        out.write('\n')
    print(f"Imported {len(result['products'])} draft products; {len(result['missing_from_snapshot'])} previously seen IDs absent (not proof of closure).")


if __name__ == '__main__':
    main()
