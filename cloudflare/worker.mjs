/**
 * Cloudflare Worker serving the Cat Herding Games hub from an R2 bucket.
 *
 * Design:
 * - Atomic releases: CI uploads dist/ under `releases/<release-id>/...`, then
 *   flips `_meta/current.txt` to that prefix. Isolates cache the pointer briefly
 *   (default 15 s) and key Cloudflare Edge Cache entries by release prefix so
 *   new deploys take effect without manual cache purges.
 * - Security & MIME parity with staticwebapp.config.json, plus proper long-lived
 *   caching for hashed Vite assets, Godot WASM/PCK binaries, and media.
 * - Legacy host redirects (dinosaur, space-tycoon, astrolog) handled natively,
 *   retiring the two legacy redirect SWAs.
 */

const CANONICAL_HOST = 'https://games.cat-herding.net';

const LEGACY_HOSTS = {
  'dinosaur.cat-herding.net': '/primordial-swamp/',
  'space-tycoon.cat-herding.net': '/space-tycoon/',
  'astrolog.cat-herding.net': '/astrolog/',
};

const GLOBAL_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; " +
  "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
  "font-src 'self' data:; media-src 'self' https://cdn.cat-herding.net blob:; " +
  "connect-src 'self' https://cdn.cat-herding.net; worker-src 'self' blob:; " +
  "frame-ancestors 'self'";

const ROUTE_CSPS = [
  {
    prefix: '/shark-city-showdown/',
    csp:
      "default-src 'self'; script-src 'self' 'sha256-RXdbvt5TiP/KDo46/94H0TB5E49GApg3UVYsTFWgZds=' 'wasm-unsafe-eval'; " +
      "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
      "font-src 'self' data:; media-src 'self' blob:; connect-src 'self'; " +
      "worker-src 'self' blob:; frame-ancestors 'self'",
  },
  {
    prefix: '/gnome-rangers/',
    csp:
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; " +
      "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
      "font-src 'self' data:; media-src 'self' blob:; connect-src 'self'; " +
      "worker-src 'self' blob:; frame-ancestors 'self'",
  },
];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.wasm': 'application/wasm',
  '.pck': 'application/octet-stream',
  '.nes': 'application/octet-stream',
  '.gz': 'application/octet-stream',
};

const MEDIA_EXT_RE =
  /\.(?:png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|mp3|ogg|wav|mp4|webm|wasm|pck|nes|gz)$/i;
const HASHED_ASSET_RE = /^\/[^/]+\/assets\/.+\.(?:js|css)$/i;
const INLINE_HASH_SCRIPT_RE = /^\/[^/]+\/inline-[a-f0-9]{8,}\.js$/i;
const RELEASE_PREFIX_RE = /^releases\/[A-Za-z0-9._-]+$/;
const DEFAULT_POINTER_TTL_MS = 15_000;

let cachedPointer = { value: null, expiresAt: 0 };

export function resetPointerCacheForTests() {
  cachedPointer = { value: null, expiresAt: 0 };
}

export function extname(pathname) {
  const leaf = pathname.slice(pathname.lastIndexOf('/') + 1);
  const dot = leaf.lastIndexOf('.');
  return dot > 0 ? leaf.slice(dot).toLowerCase() : '';
}

export function contentTypeFor(pathname) {
  return MIME_TYPES[extname(pathname)] ?? 'application/octet-stream';
}

export function pregzippedContentTypeFor(pathname) {
  const lower = pathname.toLowerCase();
  if (lower.endsWith('.wasm.gz')) return 'application/wasm';
  if (lower.endsWith('.pck.gz')) return 'application/octet-stream';
  return null;
}

export function acceptsGzip(request) {
  const ae = request.headers.get('accept-encoding') || '';
  return /\bgzip\b/i.test(ae);
}

export function cspFor(pathname) {
  for (const rule of ROUTE_CSPS) {
    if (pathname.startsWith(rule.prefix)) return rule.csp;
  }
  return GLOBAL_CSP;
}

export function cacheControlFor(pathname) {
  if (pathname === '/versions.json') return 'no-cache';
  if (HASHED_ASSET_RE.test(pathname) || INLINE_HASH_SCRIPT_RE.test(pathname)) {
    return 'public, max-age=31536000, immutable';
  }
  if (pathname.endsWith('/') || pathname.endsWith('.html') || pathname.endsWith('.htm')) {
    return 'public, max-age=60, stale-while-revalidate=300';
  }
  if (
    MEDIA_EXT_RE.test(pathname) ||
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/thumbnails/') ||
    pathname.startsWith('/cabinets/') ||
    pathname.startsWith('/signs/') ||
    pathname.startsWith('/clips/') ||
    pathname.startsWith('/manuals/') ||
    pathname.startsWith('/share/') ||
    pathname.startsWith('/thumbnail-')
  ) {
    return 'public, max-age=86400, stale-while-revalidate=604800';
  }
  return 'public, max-age=3600';
}

export function legacyRedirectFor(url) {
  const base = LEGACY_HOSTS[url.hostname.toLowerCase()];
  if (!base) return null;
  let path = base;
  const rest = url.pathname.replace(/^\/+/, '');
  if (rest && !/\.(?:html?|js|css|json|png|jpg|svg|ico)$/i.test(rest)) {
    path += rest + (rest.endsWith('/') ? '' : '/');
  }
  return `${CANONICAL_HOST}${path}${url.search}`;
}

/**
 * Decode and normalize a URL pathname into a safe relative R2 key (no leading slash).
 * Returns `{ error: status }` on malformed encoding, null bytes, traversal, or internal paths.
 */
export function normalizePath(rawPathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(rawPathname);
  } catch {
    return { error: 400 };
  }
  if (decoded.includes('\0') || decoded.includes('\\')) {
    return { error: 400 };
  }
  const trailingSlash = decoded.endsWith('/');
  const parts = decoded.split('/');
  const out = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') return { error: 403 };
    out.push(part);
  }
  if (out[0] === '_meta') return { error: 403 };
  return {
    key: out.join('/'),
    canonicalPathname: '/' + out.join('/') + (trailingSlash && out.length > 0 ? '/' : ''),
    trailingSlash: out.length === 0 || trailingSlash,
    hasExtension: out.length > 0 && extname('/' + out[out.length - 1]) !== '',
  };
}

function applySecurityHeaders(headers, pathname) {
  headers.set('Strict-Transport-Security', 'max-age=10886400; includeSubDomains; preload');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'SAMEORIGIN');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Permissions-Policy', 'gamepad=(self), fullscreen=(self)');
  headers.set('Content-Security-Policy', cspFor(pathname));
  return headers;
}

function etagMatches(ifNoneMatch, httpEtag) {
  if (!ifNoneMatch || !httpEtag) return false;
  const target = httpEtag.replace(/^W\//, '');
  if (ifNoneMatch.trim() === '*') return true;
  return ifNoneMatch
    .split(',')
    .map((tag) => tag.trim().replace(/^W\//, ''))
    .includes(target);
}

async function resolveReleasePrefix(env) {
  if (typeof env.RELEASE_PREFIX === 'string') {
    const trimmed = env.RELEASE_PREFIX.trim().replace(/\/+$/, '');
    if (trimmed === '' || RELEASE_PREFIX_RE.test(trimmed)) return trimmed;
    throw new Error(`Invalid RELEASE_PREFIX: ${trimmed}`);
  }

  const ttlMs =
    env.POINTER_TTL_MS !== undefined ? Number(env.POINTER_TTL_MS) : DEFAULT_POINTER_TTL_MS;
  const now = Date.now();
  if (ttlMs > 0 && cachedPointer.value !== null && now < cachedPointer.expiresAt) {
    return cachedPointer.value;
  }

  const pointerObj = await env.SITE_BUCKET.get('_meta/current.txt');
  if (!pointerObj) return '';
  const text = (await pointerObj.text()).trim().replace(/\/+$/, '');
  if (text !== '' && !RELEASE_PREFIX_RE.test(text)) {
    throw new Error(`Invalid _meta/current.txt value: ${text}`);
  }
  if (ttlMs > 0) {
    cachedPointer = { value: text, expiresAt: now + ttlMs };
  }
  return text;
}

function joinKey(prefix, relKey) {
  return prefix ? `${prefix}/${relKey}` : relKey;
}

function computeByteRange(range, size) {
  if (!range || size === 0) return null;
  let start;
  let end;
  if (typeof range.offset === 'number') {
    start = range.offset;
    const length = typeof range.length === 'number' ? range.length : size - start;
    end = Math.min(size - 1, start + length - 1);
  } else if (typeof range.suffix === 'number') {
    const length = Math.min(range.suffix, size);
    start = size - length;
    end = size - 1;
  } else {
    return null;
  }
  if (start < 0 || start >= size || end < start) return { invalid: true };
  return { start, end, length: end - start + 1 };
}

function buildObjectResponse({
  object,
  pathname,
  filePath = pathname,
  method,
  isRange,
  status = 200,
  cacheControl,
  servePregzipped = false,
}) {
  const headers = new Headers();
  const pregzippedType = servePregzipped ? pregzippedContentTypeFor(filePath) : null;
  const contentType = pregzippedType || object.httpMetadata?.contentType || contentTypeFor(filePath);
  headers.set('Content-Type', contentType);
  if (pregzippedType) {
    headers.set('Content-Encoding', 'gzip');
    headers.set('Vary', 'Accept-Encoding');
  }
  headers.set('Cache-Control', cacheControl ?? cacheControlFor(pathname));
  headers.set('Accept-Ranges', 'bytes');
  if (object.httpEtag) headers.set('ETag', object.httpEtag);
  if (object.uploaded instanceof Date) {
    headers.set('Last-Modified', object.uploaded.toUTCString());
  }
  applySecurityHeaders(headers, pathname);

  const responseInit = { status, headers };
  // Prevent Cloudflare Workers from double-compressing pre-gzipped R2 payloads.
  if (pregzippedType) responseInit.encodeBody = 'manual';

  if (isRange) {
    const computed = computeByteRange(object.range, object.size);
    if (computed?.invalid) {
      headers.set('Content-Range', `bytes */${object.size}`);
      return new Response(null, { ...responseInit, status: 416 });
    }
    if (computed) {
      headers.set('Content-Range', `bytes ${computed.start}-${computed.end}/${object.size}`);
      headers.set('Content-Length', String(computed.length));
      return new Response(method === 'HEAD' ? null : object.body, { ...responseInit, status: 206 });
    }
  }

  if (typeof object.size === 'number') {
    headers.set('Content-Length', String(object.size));
  }
  return new Response(method === 'HEAD' ? null : object.body, responseInit);
}

async function serve404(env, prefix, pathname, method) {
  const key = joinKey(prefix, '404.html');
  const obj = method === 'HEAD' ? await env.SITE_BUCKET.head(key) : await env.SITE_BUCKET.get(key);
  if (!obj) {
    const headers = applySecurityHeaders(
      new Headers({
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-cache',
      }),
      pathname,
    );
    return new Response(method === 'HEAD' ? null : 'Not Found', { status: 404, headers });
  }
  return buildObjectResponse({
    object: obj,
    pathname: '/404.html',
    method,
    isRange: false,
    status: 404,
    cacheControl: 'no-cache',
  });
}

function getEdgeCache(env) {
  if (env.__CACHE !== undefined) return env.__CACHE;
  return typeof caches !== 'undefined' ? caches.default : null;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // 1. Legacy host redirects (dinosaur, space-tycoon, astrolog).
    const redirectTarget = legacyRedirectFor(url);
    if (redirectTarget) {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
      }
      return Response.redirect(redirectTarget, 301);
    }

    // 2. Static methods only.
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
    }

    // 3. Normalize and validate path.
    const norm = normalizePath(url.pathname);
    if (norm.error) {
      return new Response(norm.error === 400 ? 'Bad Request' : 'Forbidden', { status: norm.error });
    }

    let prefix;
    try {
      prefix = await resolveReleasePrefix(env);
    } catch {
      return new Response('Service Unavailable', { status: 503 });
    }

    // 4. Resolve directory index or direct file key.
    let relKey;
    let effectivePath;
    if (norm.trailingSlash) {
      relKey = norm.key ? `${norm.key}/index.html` : 'index.html';
      effectivePath = norm.canonicalPathname;
    } else {
      relKey = norm.key;
      effectivePath = norm.canonicalPathname;
    }

    const r2Key = joinKey(prefix, relKey);
    const hasRange = request.headers.has('range');
    const pregzippedType = pregzippedContentTypeFor('/' + relKey);
    const servePregzipped = pregzippedType !== null && acceptsGzip(request);
    const isCacheable =
      request.method === 'GET' && !hasRange && cacheControlFor(effectivePath) !== 'no-cache';

    // 5. Edge cache lookup keyed by release prefix (zero R2 reads on warm cache).
    // Pre-gzipped payloads (.wasm.gz / .pck.gz) are stored in Edge Cache as raw
    // application/octet-stream without Content-Encoding so Cloudflare never
    // re-compresses them on cache hits; gzip headers + encodeBody:'manual' are
    // applied when returning the response.
    const edgeCache = isCacheable ? getEdgeCache(env) : null;
    const cacheRequest = edgeCache
      ? new Request(`https://${url.host}/__r2/v2/${r2Key}`, { method: 'GET' })
      : null;

    if (edgeCache && cacheRequest) {
      const cached = await edgeCache.match(cacheRequest);
      if (cached) {
        if (etagMatches(request.headers.get('if-none-match'), cached.headers.get('etag'))) {
          const headers = new Headers(cached.headers);
          headers.delete('content-length');
          if (servePregzipped) {
            headers.set('Content-Type', pregzippedType);
            headers.set('Content-Encoding', 'gzip');
            headers.set('Vary', 'Accept-Encoding');
          }
          return new Response(null, { status: 304, headers });
        }
        if (servePregzipped) {
          const headers = new Headers(cached.headers);
          headers.set('Content-Type', pregzippedType);
          headers.set('Content-Encoding', 'gzip');
          headers.set('Vary', 'Accept-Encoding');
          return new Response(cached.body, {
            status: cached.status,
            headers,
            encodeBody: 'manual',
          });
        }
        return cached;
      }
    }

    // 6. Fetch from R2 (HEAD avoids streaming body bytes).
    let object = null;
    if (request.method === 'HEAD') {
      object = await env.SITE_BUCKET.head(r2Key);
    } else if (hasRange) {
      object = await env.SITE_BUCKET.get(r2Key, { range: request.headers });
    } else {
      object = await env.SITE_BUCKET.get(r2Key);
    }

    // 7. If extensionless path missed, check for a directory index and redirect to trailing slash.
    if (!object && !norm.trailingSlash && !norm.hasExtension) {
      const dirIndexKey = joinKey(prefix, `${norm.key}/index.html`);
      const dirProbe = await env.SITE_BUCKET.head(dirIndexKey);
      if (dirProbe) {
        const target = `${url.origin}${norm.canonicalPathname}/${url.search}`;
        return Response.redirect(target, 308);
      }
    }

    if (!object) {
      return serve404(env, prefix, effectivePath, request.method);
    }

    // 8. Conditional GET / HEAD via ETag.
    if (!hasRange && etagMatches(request.headers.get('if-none-match'), object.httpEtag)) {
      if (object.body && typeof object.body.cancel === 'function') {
        await object.body.cancel();
      }
      const headers = applySecurityHeaders(
        new Headers({
          ETag: object.httpEtag,
          'Cache-Control': cacheControlFor(effectivePath),
        }),
        effectivePath,
      );
      return new Response(null, { status: 304, headers });
    }

    const response = buildObjectResponse({
      object,
      pathname: effectivePath,
      filePath: '/' + relKey,
      method: request.method,
      isRange: hasRange,
      servePregzipped,
    });

    // 9. Populate Cloudflare Edge Cache asynchronously.
    if (edgeCache && cacheRequest && response.status === 200) {
      let toCache = response.clone();
      if (pregzippedType !== null) {
        const cacheHeaders = new Headers(toCache.headers);
        cacheHeaders.set('Content-Type', 'application/octet-stream');
        cacheHeaders.delete('Content-Encoding');
        cacheHeaders.delete('Vary');
        toCache = new Response(toCache.body, { status: toCache.status, headers: cacheHeaders });
      }
      const putPromise = edgeCache.put(cacheRequest, toCache);
      if (ctx && typeof ctx.waitUntil === 'function') {
        ctx.waitUntil(putPromise);
      } else {
        await putPromise;
      }
    }

    return response;
  },
};
