// RFC 9116 contact for security reports. The nightly build keeps the required
// expiry date valid, so the file never goes stale by itself.
import { mkdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const securityTxt = (now = new Date()) => ['Contact: mailto:info@ajsee.cz', `Expires: ${new Date(+now + 180 * 86400000).toISOString().slice(0, 10)}T00:00:00.000Z`,
  'Preferred-Languages: cs, en', 'Canonical: https://ajsee.cz/.well-known/security.txt', ''].join('\n');

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await mkdir('dist/.well-known', { recursive: true });
  await writeFile('dist/.well-known/security.txt', securityTxt());
}
