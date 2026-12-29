#!/usr/bin/env npx tsx
/** Tiny static server for local smoke tests: serves dist/ at a configurable prefix. */
import { createServer } from 'node:http';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';

const ROOT = resolve(new URL('..', import.meta.url).pathname, process.argv[2] ?? 'dist');
const PORT = Number(process.env.PORT ?? 4173);

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.woff2': 'font/woff2',
  '.nes': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.pck': 'application/octet-stream',
  '.gz': 'application/octet-stream',
};

/**
 * Mirror SWA per-route headers that scope to a path prefix ("/slug/*"), so smoke
 * tests run a game under the same Content-Security-Policy production serves.
 * Extension-filtered and cache-only routes are ignored here.
 */
type SwaRoute = { route: string; headers?: Record<string, string> };
const PREFIX_ROUTES: { prefix: string; headers: Record<string, string> }[] = (() => {
  const cfg = join(ROOT, 'staticwebapp.config.json');
  if (!existsSync(cfg)) return [];
  const routes = (JSON.parse(readFileSync(cfg, 'utf8')).routes ?? []) as SwaRoute[];
  return routes
    .filter((r) => r.route.endsWith('/*') && r.headers && r.headers['Content-Security-Policy'])
    .map((r) => ({ prefix: r.route.slice(0, -1), headers: r.headers as Record<string, string> }));
})();

function routeHeaders(pathname: string): Record<string, string> {
  return Object.assign({}, ...PREFIX_ROUTES.filter((r) => pathname.startsWith(r.prefix)).map((r) => r.headers));
}

createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  let decoded: string;
  try {
    decoded = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400).end('bad request');
    return;
  }
  let path = normalize(decoded).replace(/^(\.\.[/\\])+/, '').replace(/^[/\\]+/, '');
  if (path === '' || path.endsWith('/')) path += 'index.html';
  let file = join(ROOT, path);
  if (!file.startsWith(ROOT)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  if (!existsSync(file) || !statSync(file).isFile()) {
    // SPA-ish fallback for extensionless paths; 404 otherwise.
    if (!extname(path)) file = join(ROOT, '404.html');
    if (!existsSync(file)) {
      res.writeHead(404).end('not found');
      return;
    }
  }
  res.writeHead(200, {
    ...routeHeaders(url.pathname),
    'content-type': MIME[extname(file)] ?? 'application/octet-stream',
    // Static Web Apps sends a Content-Length for static files; doing the same
    // locally keeps byte accounting (and the audit's evicted-body fallback)
    // the same against a local build as against production.
    'content-length': String(statSync(file).size),
  });
  createReadStream(file).pipe(res);
}).listen(PORT, '127.0.0.1', () => {
  console.log(`serving ${ROOT} on http://127.0.0.1:${PORT}`);
});
