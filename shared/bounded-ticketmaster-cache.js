// Conservative estimated string-storage budget, not an exact process memory cap.
// Maps retain insertion order; touching entries makes eviction least-recently-used.
export function touchCache(map, key, entry) {
  map.delete(key);
  map.set(key, entry);
}

export function storeBoundedCache(map, key, entry, { maxEntries, maxBytes, expired }) {
  const size = (key.length + JSON.stringify(entry).length) * 2;
  for (const [k, item] of map) {
    if (expired(item)) map.delete(k);
  }
  map.delete(key);
  if (size > maxBytes) return;
  let bytes = size;
  for (const [k, item] of map) bytes += item.cacheBytes ?? (k.length + JSON.stringify(item).length) * 2;
  while (map.size >= maxEntries || bytes > maxBytes) {
    const oldest = map.keys().next().value;
    const item = map.get(oldest);
    bytes -= item.cacheBytes ?? (oldest.length + JSON.stringify(item).length) * 2;
    map.delete(oldest);
  }
  map.set(key, { ...entry, cacheBytes: size });
}
