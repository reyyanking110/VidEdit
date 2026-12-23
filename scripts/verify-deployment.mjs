// Historical Vite editor verifier only; not autonomous-platform evidence.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const url = new URL('/', process.env.TEST_BASE_URL || 'https://videdit-studio.vercel.app');
assert.equal(url.protocol, 'https:', 'Live verification requires a real HTTPS deployment.');
const response = await fetch(url, { signal: AbortSignal.timeout(30_000), redirect: 'error' });
assert.equal(response.status, 200, 'The production app must be accessible without authentication.');
const headers = JSON.parse(readFileSync('deploy/legacy.vercel.json', 'utf8')).headers[0].headers;
const evidence = { url: url.href, status: response.status, headers: {}, assets: [] };
for (const { key, value } of headers) {
  const actual = response.headers.get(key);
  assert.equal(actual, value, `Production header mismatch: ${key}`);
  evidence.headers[key] = actual;
}
const html = await response.text();
assert.match(html, /AI Video Studio/);
const mainScript = html.match(/<script[^>]+src="([^"]+)"/);
assert.ok(mainScript, 'The production entry module was not found.');
for (const [path, expectedType] of [
  [mainScript[1], /javascript/],
  ['/demo/alpine-lake.mp4', /video\/mp4/],
  ['/demo/alpine-lake.jpg', /image\/jpeg/],
  ['/demo/quiet-places.m4a', /audio|mp4/],
]) {
  const assetUrl = new URL(path, url);
  assert.equal(assetUrl.origin, url.origin, 'Production assets must be same-origin.');
  const asset = await fetch(assetUrl, {
    method: 'HEAD',
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  assert.equal(asset.status, 200, `Missing deployed asset: ${path}`);
  const type = asset.headers.get('content-type') || '';
  assert.match(type, expectedType, `Wrong deployed MIME type: ${path}`);
  evidence.assets.push({ path, status: asset.status, type });
}
mkdirSync('artifacts', { recursive: true });
writeFileSync('artifacts/live-deployment-evidence.json', JSON.stringify(evidence, null, 2));
console.log(JSON.stringify(evidence, null, 2));
