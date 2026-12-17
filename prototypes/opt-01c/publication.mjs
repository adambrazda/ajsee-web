// Isolated prototype: no network, environment variables or production adapters.
import { createHash } from 'node:crypto';
const hash = text => createHash('sha256').update(text).digest('hex');
const MAX_BYTES = 16 * 1024 * 1024;
const MAX_FILES = 32;
const validId = id => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id);
const required = ['catalog.json','approvals.json','registry.json','full-sources.json','title-sources.json','localized-release.json','sitemap.xml','indexnow-manifest.json','history.json','refresh-status.json'];
export function candidate(files, parent = null) {
  if (parent !== null && !validId(parent)) throw Error('Invalid parent');
  const names = Object.keys(files).sort();
  if (names.length > MAX_FILES || required.some(n => !names.includes(n))) throw Error('Incomplete candidate');
  let bytes = 0;
  const entries = names.map(name => {
    if (!/^[a-z][a-z0-9-]*\.(json|xml)$/.test(name) || typeof files[name] !== 'string') throw Error('Invalid asset');
    bytes += Buffer.byteLength(files[name]);
    if (bytes > MAX_BYTES) throw Error('Candidate too large');
    if (name.endsWith('.json')) JSON.parse(files[name]);
    return [name, hash(files[name])];
  });
  const manifest = JSON.stringify({version:1,parent,entries});
  return {id:hash(manifest),manifest,files:{...files},bytes};
}
// Only a private in-memory store can be constructed by this prototype.
export function createPrototype() {
  const releases = new Map();
  let active = null;
  let revision = 0;
  function verify(id) {
    const saved = releases.get(id);
    if (!saved) throw Error('Missing release');
    const rebuilt = candidate(saved.files, JSON.parse(saved.manifest).parent);
    if (rebuilt.id !== id || rebuilt.manifest !== saved.manifest) throw Error('Integrity mismatch');
    return structuredClone(saved);
  }
  return {
    pointer: () => ({id:active,revision}),
    stage(input) {
      const rebuilt = candidate(input.files, JSON.parse(input.manifest).parent);
      if (rebuilt.id !== input.id || rebuilt.manifest !== input.manifest) throw Error('Invalid candidate');
      releases.set(rebuilt.id, rebuilt);
      return rebuilt.id;
    },
    activate(id, expected) {
      const saved = verify(id);
      if (expected?.revision !== revision || expected.id !== active) return false;
      if (JSON.parse(saved.manifest).parent !== active) throw Error('Wrong baseline');
      active = id; revision++; return true;
    },
    read() { return active === null ? null : verify(active); },
    // Revert by publishing a new revision, never rewinding the CAS counter.
    rollback(id, expected) {
      if (expected?.revision !== revision || expected.id !== active) return false;
      if (active === null || JSON.parse(verify(active).manifest).parent !== id || id === null) throw Error('Not immediate predecessor');
      verify(id); active = id; revision++; return true;
    }
  };
}
