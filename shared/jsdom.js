// jsdom for code that runs in Netlify Functions. jsdom is CommonJS and loads
// parse5 with require(), but parse5 8 is published only as an ES module, so that
// require() works only where Node allows require(esm). AWS Lambda, and so
// Netlify Functions, starts Node with --no-experimental-require-module: every
// /udalosti/ request then failed with ERR_REQUIRE_ESM. Here parse5 is loaded as
// an ES module and put into the CommonJS cache before jsdom is required, so
// jsdom's require('parse5') gets the same module that require(esm) would give.
// jsdom must be required here, not imported: a bundler hoists imports above
// this code.
import * as parse5 from 'parse5';
import { createRequire, Module } from 'node:module';

const require = createRequire(import.meta.url);
const file = require.resolve('parse5');
if (!require.cache[file]) {
  const entry = new Module(file);
  entry.filename = file;
  entry.loaded = true;
  entry.exports = parse5;
  require.cache[file] = entry;
}

export const { JSDOM } = require('jsdom');
