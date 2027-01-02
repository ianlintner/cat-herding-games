import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import worker, {
  cacheControlFor,
  contentTypeFor,
  cspFor,
  legacyRedirectFor,
  normalizePath,
  resetPointerCacheForTests,
} from '../cloudflare/worker.mjs';

const ROOT = new URL('..', import.meta.url).pathname;

function makeMockR2(entries) {
  const store = new Map();
  let getCount = 0;
  let headCount = 0;
  for (const [key, value] of Object.entries(entries)) {
    const body = typeof value === 'string' ? Buffer.from(value, 'utf8') : Buffer.from(value.body);
    const contentType = typeof value === 'string' ? undefined : value.contentType;
    const etag = `"etag-${key.replace(/[^a-z0-9]/gi, '_')}-${body.length}"`;
    store.set(key, {
      body,
      size: body.length,
      httpEtag: etag,
      uploaded: new Date('2027-01-02T00:00:00Z'),
      httpMetadata: contentType ? { contentType } : {},
    });
  }

  function parseRangeHeader(header, size) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
    if (!m) return null;
    if (m[1] === '' && m[2] !== '') {
      return { suffix: Number(m[2]) };
    }
    const offset = Number(m[1]);
    const end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
    return { offset, length: Math.max(0, end - offset + 1) };
  }

  return {
    get stats() {
      return { getCount, headCount };
    },
    set(key, text) {
      const body = Buffer.from(text, 'utf8');
      store.set(key, {
        body,
        size: body.length,
        httpEtag: `"etag-${key}-${Date.now()}-${body.length}"`,
        uploaded: new Date('2027-01-02T01:00:00Z'),
        httpMetadata: {},
      });
    },
    async head(key) {
      headCount += 1;
      const item = store.get(key);
      if (!item) return null;
      return {
        size: item.size,
        httpEtag: item.httpEtag,
        uploaded: item.uploaded,
        httpMetadata: item.httpMetadata,
      };
    },
    async get(key, opts = {}) {
      getCount += 1;
      const item = store.get(key);
      if (!item) return null;
      let slice = item.body;
      let range;
      const rangeHeader =
        opts.range instanceof Headers ? opts.range.get('range') : opts.range?.range;
      if (rangeHeader) {
        range = parseRangeHeader(rangeHeader, item.size);
        if (range && typeof range.offset === 'number') {
          slice = item.body.subarray(range.offset, range.offset + range.length);
        } else if (range && typeof range.suffix === 'number') {
          slice = item.body.subarray(Math.max(0, item.size - range.suffix));
        }
      }
      return {
        size: item.size,
        httpEtag: item.httpEtag,
        uploaded: item.uploaded,
        httpMetadata: item.httpMetadata,
        range,
        body: new Uint8Array(slice),
        async text() {
          return slice.toString('utf8');
        },
      };
    },
  };
}

function makeMockCache() {
  const map = new Map();
  return {
    size: () => map.size,
    async match(req) {
      const cached = map.get(req.url);
      return cached ? cached.clone() : undefined;
    },
    async put(req, res) {
      map.set(req.url, res.clone());
    },
  };
}

test('Worker CSP rules match staticwebapp.config.json exactly', () => {
  const swa = JSON.parse(readFileSync(join(ROOT, 'staticwebapp.config.json'), 'utf8'));
  assert.equal(cspFor('/'), swa.globalHeaders['Content-Security-Policy']);
  assert.equal(cspFor('/nyan-noodle/index.html'), swa.globalHeaders['Content-Security-Policy']);

  for (const slug of ['shark-city-showdown', 'gnome-rangers']) {
    const rule = swa.routes.find((r) => r.route === `/${slug}/*`);
    assert.ok(rule, `missing SWA rule for ${slug}`);
    assert.equal(cspFor(`/${slug}/index.html`), rule.headers['Content-Security-Policy']);
    assert.equal(cspFor(`/${slug}/index.wasm`), rule.headers['Content-Security-Policy']);
  }
});

test('cacheControlFor gives immutable caching to all Vite assets (including void-relic) and 24h+ to Godot binaries', () => {
  assert.equal(cacheControlFor('/versions.json'), 'no-cache');
  assert.match(cacheControlFor('/'), /max-age=60/);
  assert.equal(cacheControlFor('/void-relic/assets/index-abc123.js'), 'public, max-age=31536000, immutable');
  assert.equal(cacheControlFor('/nyan-noodle/assets/app.css'), 'public, max-age=31536000, immutable');
  assert.equal(cacheControlFor('/shark-city-showdown/inline-deadbeef1234.js'), 'public, max-age=31536000, immutable');
  assert.match(cacheControlFor('/shark-city-showdown/index.wasm'), /max-age=86400/);
  assert.match(cacheControlFor('/shark-city-showdown/index.pck'), /max-age=86400/);
  assert.match(cacheControlFor('/gnome-rangers/index.wasm.gz'), /max-age=86400/);
  assert.match(cacheControlFor('/thumbnails/nyan-noodle.webp'), /max-age=86400/);
});

test('contentTypeFor serves wasm and pre-gzipped Godot files with exact MIME types', () => {
  assert.equal(contentTypeFor('/shark-city-showdown/index.wasm'), 'application/wasm');
  assert.equal(contentTypeFor('/shark-city-showdown/index.pck'), 'application/octet-stream');
  assert.equal(contentTypeFor('/gnome-rangers/index.wasm.gz'), 'application/octet-stream');
  assert.equal(contentTypeFor('/cat-herding/catherding.nes'), 'application/octet-stream');
});

test('normalizePath blocks traversal, null bytes, malformed escapes, and _meta prefix', () => {
  assert.deepEqual(normalizePath('/../etc/passwd'), { error: 403 });
  assert.deepEqual(normalizePath('/nyan-noodle/../../secret'), { error: 403 });
  assert.deepEqual(normalizePath('/_meta/current.txt'), { error: 403 });
  assert.deepEqual(normalizePath('/%E0%A4%A'), { error: 400 });
  assert.deepEqual(normalizePath('/foo%00bar'), { error: 400 });
  assert.deepEqual(normalizePath('/nyan-noodle/'), {
    key: 'nyan-noodle',
    canonicalPathname: '/nyan-noodle/',
    trailingSlash: true,
    hasExtension: false,
  });
});

test('legacyRedirectFor redirects legacy hosts with 301 preserving subpaths and query', () => {
  assert.equal(
    legacyRedirectFor(new URL('https://dinosaur.cat-herding.net/')),
    'https://games.cat-herding.net/primordial-swamp/',
  );
  assert.equal(
    legacyRedirectFor(new URL('https://space-tycoon.cat-herding.net/?debug=1')),
    'https://games.cat-herding.net/space-tycoon/?debug=1',
  );
  assert.equal(
    legacyRedirectFor(new URL('https://astrolog.cat-herding.net/play?ref=old')),
    'https://games.cat-herding.net/astrolog/play/?ref=old',
  );
  assert.equal(legacyRedirectFor(new URL('https://games.cat-herding.net/')), null);
});

test('Worker serves release from R2, caches at edge, handles Range/304/HEAD/308/404, and swaps releases atomically', async () => {
  resetPointerCacheForTests();
  const bucket = makeMockR2({
    '_meta/current.txt': 'releases/20270102T000000Z-aaaa1111\n',
    'releases/20270102T000000Z-aaaa1111/index.html': '<!doctype html><title>v1</title>',
    'releases/20270102T000000Z-aaaa1111/404.html': '<!doctype html><h1>404 cat</h1>',
    'releases/20270102T000000Z-aaaa1111/versions.json': '{"nyan-noodle":{"sha":"111"}}',
    'releases/20270102T000000Z-aaaa1111/nyan-noodle/index.html': '<h1>Nyan</h1>',
    'releases/20270102T000000Z-aaaa1111/shark-city-showdown/index.wasm': '0123456789abcdef',
    'releases/20270102T000000Z-bbbb2222/index.html': '<!doctype html><title>v2</title>',
  });
  const cache = makeMockCache();
  const env = { SITE_BUCKET: bucket, POINTER_TTL_MS: '0', __CACHE: cache };

  // 1. Root page + security headers + edge cache fill.
  const r1 = await worker.fetch(new Request('https://games.cat-herding.net/'), env);
  assert.equal(r1.status, 200);
  assert.equal(await r1.text(), '<!doctype html><title>v1</title>');
  assert.equal(r1.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.equal(r1.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(cache.size(), 1);

  // 2. Second request hits edge cache (only _meta/current.txt is read; index.html is not re-fetched).
  const getsBefore = bucket.stats.getCount;
  const r2 = await worker.fetch(new Request('https://games.cat-herding.net/'), env);
  assert.equal(r2.status, 200);
  assert.equal(bucket.stats.getCount, getsBefore + 1); // only pointer read since POINTER_TTL_MS=0

  // 3. Conditional 304 via If-None-Match.
  const etag = r1.headers.get('etag');
  assert.ok(etag);
  const r304 = await worker.fetch(
    new Request('https://games.cat-herding.net/', { headers: { 'If-None-Match': etag } }),
    env,
  );
  assert.equal(r304.status, 304);

  // 4. Directory trailing-slash 308 redirect.
  const rDir = await worker.fetch(new Request('https://games.cat-herding.net/nyan-noodle?x=1'), env);
  assert.equal(rDir.status, 308);
  assert.equal(rDir.headers.get('location'), 'https://games.cat-herding.net/nyan-noodle/?x=1');

  // 5. Godot WASM Range request (206) + route-scoped CSP.
  const rRange = await worker.fetch(
    new Request('https://games.cat-herding.net/shark-city-showdown/index.wasm', {
      headers: { Range: 'bytes=4-9' },
    }),
    env,
  );
  assert.equal(rRange.status, 206);
  assert.equal(rRange.headers.get('content-range'), 'bytes 4-9/16');
  assert.equal(rRange.headers.get('content-type'), 'application/wasm');
  assert.match(rRange.headers.get('content-security-policy'), /wasm-unsafe-eval/);
  assert.equal(await rRange.text(), '456789');

  // 6. HEAD request returns headers with no body.
  const rHead = await worker.fetch(
    new Request('https://games.cat-herding.net/versions.json', { method: 'HEAD' }),
    env,
  );
  assert.equal(rHead.status, 200);
  assert.equal(rHead.headers.get('cache-control'), 'no-cache');
  assert.equal(await rHead.text(), '');

  // 7. Missing route returns 404.html with HTTP 404 status.
  const r404 = await worker.fetch(new Request('https://games.cat-herding.net/does-not-exist'), env);
  assert.equal(r404.status, 404);
  assert.equal(await r404.text(), '<!doctype html><h1>404 cat</h1>');

  // 8. Legacy host redirect.
  const rLegacy = await worker.fetch(new Request('https://dinosaur.cat-herding.net/?src=bm'), env);
  assert.equal(rLegacy.status, 301);
  assert.equal(rLegacy.headers.get('location'), 'https://games.cat-herding.net/primordial-swamp/?src=bm');

  // 9. Atomic release flip immediately serves v2 without purging cache.
  bucket.set('_meta/current.txt', 'releases/20270102T000000Z-bbbb2222\n');
  const rV2 = await worker.fetch(new Request('https://games.cat-herding.net/'), env);
  assert.equal(rV2.status, 200);
  assert.equal(await rV2.text(), '<!doctype html><title>v2</title>');
});

test('Worker serves pre-gzipped Godot .wasm.gz and .pck.gz with decoded MIME and Content-Encoding: gzip when accepted', async () => {
  resetPointerCacheForTests();
  const bucket = makeMockR2({
    '_meta/current.txt': 'releases/20270102T000000Z-cccc3333\n',
    'releases/20270102T000000Z-cccc3333/gnome-rangers/index.wasm.gz': 'fake-gz-wasm',
    'releases/20270102T000000Z-cccc3333/gnome-rangers/index.pck.gz': 'fake-gz-pck',
  });
  const cache = makeMockCache();
  const env = { SITE_BUCKET: bucket, POINTER_TTL_MS: '0', __CACHE: cache };

  const rWasmGz = await worker.fetch(
    new Request('https://games.cat-herding.net/gnome-rangers/index.wasm.gz', {
      headers: { 'Accept-Encoding': 'gzip, deflate, br' },
    }),
    env,
  );
  assert.equal(rWasmGz.status, 200);
  assert.equal(rWasmGz.headers.get('content-type'), 'application/wasm');
  assert.equal(rWasmGz.headers.get('content-encoding'), 'gzip');
  assert.equal(rWasmGz.headers.get('vary'), 'Accept-Encoding');

  const rPckGz = await worker.fetch(
    new Request('https://games.cat-herding.net/gnome-rangers/index.pck.gz', {
      headers: { 'Accept-Encoding': 'gzip, br' },
    }),
    env,
  );
  assert.equal(rPckGz.status, 200);
  assert.equal(rPckGz.headers.get('content-type'), 'application/octet-stream');
  assert.equal(rPckGz.headers.get('content-encoding'), 'gzip');

  // Second gzip request hits Edge Cache and still returns application/wasm + gzip.
  const getsBeforeCached = bucket.stats.getCount;
  const rWasmGzCached = await worker.fetch(
    new Request('https://games.cat-herding.net/gnome-rangers/index.wasm.gz', {
      headers: { 'Accept-Encoding': 'gzip, deflate, br' },
    }),
    env,
  );
  assert.equal(rWasmGzCached.status, 200);
  assert.equal(rWasmGzCached.headers.get('content-type'), 'application/wasm');
  assert.equal(rWasmGzCached.headers.get('content-encoding'), 'gzip');
  assert.equal(rWasmGzCached.headers.get('vary'), 'Accept-Encoding');
  assert.equal(await rWasmGzCached.text(), 'fake-gz-wasm');
  assert.equal(bucket.stats.getCount, getsBeforeCached + 1); // pointer read only

  // Client without Accept-Encoding: gzip hits the SAME raw cache entry and gets application/octet-stream without Content-Encoding.
  const getsBeforeRaw = bucket.stats.getCount;
  const rRaw = await worker.fetch(
    new Request('https://games.cat-herding.net/gnome-rangers/index.wasm.gz'),
    env,
  );
  assert.equal(rRaw.status, 200);
  assert.equal(rRaw.headers.get('content-type'), 'application/octet-stream');
  assert.equal(rRaw.headers.get('content-encoding'), null);
  assert.equal(await rRaw.text(), 'fake-gz-wasm');
  assert.equal(bucket.stats.getCount, getsBeforeRaw + 1); // pointer read only
});

import {
  contentTypeFor as r2ContentTypeFor,
  selectReleasesToPrune,
  signS3Request,
} from '../scripts/deploy-r2.mjs';

test('deploy-r2 signS3Request produces deterministic SigV4 authorization headers', () => {
  const headers = signS3Request({
    method: 'PUT',
    url: new URL('https://acct123.r2.cloudflarestorage.com/cat-herding-games/releases/r1/index.wasm'),
    accessKeyId: 'AKIAEXAMPLE',
    secretAccessKey: 'secret-key-example',
    headers: { 'Content-Type': 'application/wasm' },
    body: Buffer.from('wasm-bytes'),
    now: new Date('2027-01-02T03:04:05Z'),
  });
  assert.equal(headers['x-amz-date'], '20270102T030405Z');
  assert.match(
    headers.authorization,
    /^AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE\/20270102\/auto\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
  );
  assert.equal(r2ContentTypeFor('shark-city-showdown/index.wasm'), 'application/wasm');
  assert.equal(r2ContentTypeFor('gnome-rangers/index.wasm.gz'), 'application/octet-stream');

  // Verify spaces / parentheses in URL pathnames are not double-encoded.
  const spaced = signS3Request({
    method: 'PUT',
    url: new URL('https://acct123.r2.cloudflarestorage.com/cat-herding-games/releases/r1/my%20file%20(1).png'),
    accessKeyId: 'AKIAEXAMPLE',
    secretAccessKey: 'secret-key-example',
    body: Buffer.from('png'),
    now: new Date('2027-01-02T03:04:05Z'),
  });
  const spacedEncoded = signS3Request({
    method: 'PUT',
    url: new URL('https://acct123.r2.cloudflarestorage.com/cat-herding-games/releases/r1/my%20file%20%281%29.png'),
    accessKeyId: 'AKIAEXAMPLE',
    secretAccessKey: 'secret-key-example',
    body: Buffer.from('png'),
    now: new Date('2027-01-02T03:04:05Z'),
  });
  assert.equal(spaced.authorization, spacedEncoded.authorization);
});

test('selectReleasesToPrune retains active release plus newest N releases', () => {
  const all = [
    'releases/20270101T000000Z-aaaa',
    'releases/20270102T000000Z-bbbb',
    'releases/20270103T000000Z-cccc',
    'releases/20270104T000000Z-dddd',
    'releases/20270105T000000Z-eeee',
  ];
  assert.deepEqual(selectReleasesToPrune(all, 'releases/20270105T000000Z-eeee', 3), [
    'releases/20270102T000000Z-bbbb',
    'releases/20270101T000000Z-aaaa',
  ]);
  // Never prune the active release even if it is an older rollback target.
  assert.deepEqual(selectReleasesToPrune(all, 'releases/20270101T000000Z-aaaa', 3), [
    'releases/20270103T000000Z-cccc',
    'releases/20270102T000000Z-bbbb',
  ]);
});

