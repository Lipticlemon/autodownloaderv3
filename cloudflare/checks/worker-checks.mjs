import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const directory = resolve(process.argv[2]);
const worker = (await import(pathToFileURL(resolve(directory, 'worker.generated.mjs')).href)).default;
const envelope = JSON.parse(await readFile(resolve(directory, 'latest.json'), 'utf8'));
const manifest = JSON.parse(Buffer.from(envelope.payload, 'base64').toString('utf8'));
const zip = await readFile(resolve(directory, `${manifest.version}.zip`));
const request = (path, method = 'GET') => worker.fetch(new Request(`https://updates.example.invalid${path}`, { method }));

const latest = await request('/latest.json');
assert.equal(latest.status, 200);
assert.deepEqual(await latest.json(), envelope);
assert.equal(latest.headers.get('Cache-Control'), 'no-store');
assert.match(latest.headers.get('Content-Type'), /^application\/json/);

const packagePath = `/packages/${manifest.version}.zip`;
const packageResponse = await request(packagePath);
assert.equal(packageResponse.status, 200);
assert.deepEqual(Buffer.from(await packageResponse.arrayBuffer()), zip);
assert.equal(packageResponse.headers.get('Content-Length'), String(zip.length));
assert.equal(packageResponse.headers.get('ETag'), `"${manifest.sha256}"`);
assert.match(packageResponse.headers.get('Cache-Control'), /immutable/);
assert.equal(createHash('sha256').update(zip).digest('hex'), manifest.sha256);

const health = await request('/health');
assert.equal(health.status, 200);
assert.deepEqual(await health.json(), { app: 'Clip Downloader', version: manifest.version, channel: 'stable' });

for (const path of ['/latest.json', packagePath, '/health', '/missing']) {
  const head = await request(path, 'HEAD');
  assert.equal(head.status, path === '/missing' ? 404 : 200);
  assert.equal(await head.text(), '');
  assert.equal(head.headers.get('X-Content-Type-Options'), 'nosniff');
}
for (const path of ['/', '/admin', '/publish', '/packages/0.0.0.zip', '/latest.json/extra']) {
  assert.equal((await request(path)).status, 404);
}
for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
  for (const path of ['/latest.json', packagePath, '/health', '/admin']) {
    const response = await request(path, method);
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('Allow'), 'GET, HEAD');
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
  }
}
console.log('PASS Worker feed, ZIP bytes/hash, health, HEAD, cache/security headers, absent admin routes, and rejected writes.');
