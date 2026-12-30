import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('changing the language of a guide opens its translated page', () => {
  const source = readFileSync(new URL('../src/utils/lang-dropdown.js', import.meta.url), 'utf8');
  const branch = source.match(/const isStaticReviewDetail =[\s\S]*?return;\s*\}/)?.[0] || '';
  assert.match(branch, /'microguides'/);
  assert.match(branch, /window\.location\.assign\(\s*ajseeLocalizedUrlForLang\(nextLang\)/);
  const page = readFileSync(new URL('../microguides/index.html', import.meta.url), 'utf8');
  assert.match(page, /<body data-page="microguides">/);
});
