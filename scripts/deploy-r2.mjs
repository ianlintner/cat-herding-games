#!/usr/bin/env node
/**
 * Atomic uploader for dist/ -> Cloudflare R2 using the S3-compatible API (SigV4).
 *
 * Zero external runtime dependencies: runs directly under Node 22+ with built-in
 * crypto + fetch.
 *
 * Release layout in R2:
 *   releases/<release-id>/<relative-path>   all files from dist/
 *   _meta/current.txt                       active release prefix ("releases/<release-id>")
 *
 * Workflow:
 *   1. Upload every file in dist/ to releases/<release-id>/ (bounded concurrency + retries).
 *   2. Verify releases/<release-id>/index.html and versions.json exist via HEAD.
 *   3. Atomically overwrite _meta/current.txt -> "releases/<release-id>".
 *   4. Prune older releases beyond --keep (default 3), never deleting the active release.
 *
 * Required env vars (unless --dry-run):
 *   CLOUDFLARE_ACCOUNT_ID
 *   R2_ACCESS_KEY_ID
 *   R2_SECRET_ACCESS_KEY
 * Optional:
 *   R2_BUCKET (default: cat-herding-games)
 */

import { createHash, createHmac } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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

export function contentTypeFor(filePath) {
  return MIME_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}

export function rfc3986Encode(value) {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => '%' + ch.charCodeAt(0).toString(16).toUpperCase(),
  );
}

export function encodeS3Path(path) {
  return path
    .split('/')
    .map((segment) => rfc3986Encode(segment))
    .join('/');
}

function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key, data) {
  return createHmac('sha256', key).update(data).digest();
}

/**
 * Compute AWS Signature Version 4 headers for an S3-compatible R2 request.
 */
export function signS3Request(input) {
  const region = input.region ?? 'auto';
  const service = input.service ?? 's3';
  const now = input.now ?? new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(input.body ?? '');

  const normalizedHeaders = {};
  for (const [k, v] of Object.entries(input.headers ?? {})) {
    normalizedHeaders[k.toLowerCase()] = String(v).trim();
  }
  normalizedHeaders['host'] = input.url.host;
  normalizedHeaders['x-amz-content-sha256'] = payloadHash;
  normalizedHeaders['x-amz-date'] = amzDate;

  const sortedHeaderKeys = Object.keys(normalizedHeaders).sort();
  const canonicalHeaders = sortedHeaderKeys
    .map((k) => `${k}:${normalizedHeaders[k]}\n`)
    .join('');
  const signedHeaders = sortedHeaderKeys.join(';');

  const queryPairs = [...input.url.searchParams.entries()]
    .map(([k, v]) => [rfc3986Encode(k), rfc3986Encode(v)])
    .sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
  const canonicalQuery = queryPairs.map(([k, v]) => `${k}=${v}`).join('&');

  const canonicalUri = input.url.pathname
    .split('/')
    .map((segment) => rfc3986Encode(decodeURIComponent(segment)))
    .join('/');
  const canonicalRequest = [
    input.method.toUpperCase(),
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${input.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const authHeader =
    `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return {
    ...normalizedHeaders,
    authorization: authHeader,
  };
}

export function collectFiles(rootDir) {
  const results = [];
  function walk(current) {
    const entries = readdirSync(current, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const rel = relative(rootDir, full).replace(/\\/g, '/');
        results.push({
          absPath: full,
          relPath: rel,
          size: statSync(full).size,
          contentType: contentTypeFor(rel),
        });
      }
    }
  }
  walk(rootDir);
  return results;
}

/**
 * Given all release prefixes ("releases/<id>"), return the ones to prune
 * while keeping the active release and the `keep` newest prefixes (sorted lexicographically
 * descending; release IDs start with UTC timestamp YYYYMMDDTHHMMSSZ).
 */
export function selectReleasesToPrune(allReleases, activeRelease, keep) {
  const unique = [...new Set(allReleases)].sort((a, b) => b.localeCompare(a));
  const retained = new Set([activeRelease]);
  for (const rel of unique) {
    if (retained.size >= Math.max(1, keep)) break;
    retained.add(rel);
  }
  return unique.filter((rel) => !retained.has(rel));
}

function xmlEscape(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function extractXmlTags(xml, tag) {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g');
  const out = [];
  for (const m of xml.matchAll(re)) {
    out.push(
      m[1]
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, '&'),
    );
  }
  return out;
}

class R2Client {
  constructor(opts) {
    this.endpoint = `https://${opts.accountId}.r2.cloudflarestorage.com`;
    this.bucket = opts.bucket;
    this.accessKeyId = opts.accessKeyId;
    this.secretAccessKey = opts.secretAccessKey;
  }

  async request(method, path, opts = {}) {
    const encodedKey = path ? '/' + encodeS3Path(path) : '';
    const url = new URL(`${this.endpoint}/${encodeS3Path(this.bucket)}${encodedKey}`);
    for (const [k, v] of Object.entries(opts.query ?? {})) {
      url.searchParams.set(k, v);
    }

    const attempts = opts.attempts ?? 4;
    let lastError;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const signedHeaders = signS3Request({
        method,
        url,
        accessKeyId: this.accessKeyId,
        secretAccessKey: this.secretAccessKey,
        headers: opts.headers,
        body: opts.body,
      });
      const { host: _host, ...fetchHeaders } = signedHeaders;
      try {
        const res = await fetch(url, {
          method,
          headers: fetchHeaders,
          body: opts.body === undefined ? undefined : opts.body,
        });
        if (res.ok || (res.status < 500 && res.status !== 429 && res.status !== 408)) {
          return res;
        }
        lastError = new Error(`${method} ${path} -> HTTP ${res.status}: ${await res.text()}`);
      } catch (err) {
        lastError = err;
      }
      if (attempt < attempts) {
        await new Promise((r) => setTimeout(r, 400 * 2 ** (attempt - 1)));
      }
    }
    throw lastError;
  }

  async putObject(key, body, contentType) {
    const res = await this.request('PUT', key, {
      headers: { 'content-type': contentType },
      body,
    });
    if (!res.ok) {
      throw new Error(`PUT ${key} failed (${res.status}): ${await res.text()}`);
    }
  }

  async headObject(key) {
    const res = await this.request('HEAD', key);
    if (res.status === 404) return false;
    if (!res.ok) throw new Error(`HEAD ${key} failed (${res.status})`);
    return true;
  }

  async listKeys(prefix) {
    const keys = [];
    let token;
    for (;;) {
      const query = { 'list-type': '2', prefix };
      if (token) query['continuation-token'] = token;
      const res = await this.request('GET', '', { query });
      if (!res.ok) throw new Error(`LIST ${prefix} failed (${res.status}): ${await res.text()}`);
      const xml = await res.text();
      keys.push(...extractXmlTags(xml, 'Key'));
      const truncated = extractXmlTags(xml, 'IsTruncated')[0] === 'true';
      if (!truncated) break;
      token = extractXmlTags(xml, 'NextContinuationToken')[0];
      if (!token) break;
    }
    return keys;
  }

  async listCommonPrefixes(prefix) {
    const prefixes = [];
    let token;
    for (;;) {
      const query = { 'list-type': '2', prefix, delimiter: '/' };
      if (token) query['continuation-token'] = token;
      const res = await this.request('GET', '', { query });
      if (!res.ok) throw new Error(`LIST prefixes failed (${res.status}): ${await res.text()}`);
      const xml = await res.text();
      for (const p of extractXmlTags(xml, 'Prefix')) {
        if (p !== prefix) prefixes.push(p.replace(/\/+$/, ''));
      }
      const truncated = extractXmlTags(xml, 'IsTruncated')[0] === 'true';
      if (!truncated) break;
      token = extractXmlTags(xml, 'NextContinuationToken')[0];
      if (!token) break;
    }
    return prefixes;
  }

  async deleteKeys(keys) {
    for (let i = 0; i < keys.length; i += 1000) {
      const batch = keys.slice(i, i + 1000);
      const xml =
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<Delete><Quiet>true</Quiet>' +
        batch.map((k) => `<Object><Key>${xmlEscape(k)}</Key></Object>`).join('') +
        '</Delete>';
      const body = Buffer.from(xml, 'utf8');
      const md5 = createHash('md5').update(body).digest('base64');
      const res = await this.request('POST', '', {
        query: { delete: '' },
        headers: { 'content-type': 'application/xml', 'content-md5': md5 },
        body,
      });
      if (!res.ok) {
        throw new Error(`DELETE batch failed (${res.status}): ${await res.text()}`);
      }
    }
  }
}

async function runPool(items, concurrency, fn) {
  let index = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    for (;;) {
      const current = index++;
      if (current >= items.length) return;
      await fn(items[current]);
    }
  });
  await Promise.all(workers);
}

function parseArgs(argv) {
  const opts = {
    dir: 'dist',
    bucket: process.env.R2_BUCKET || 'cat-herding-games',
    release: '',
    keep: 3,
    concurrency: 16,
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dir') opts.dir = argv[++i];
    else if (arg === '--bucket') opts.bucket = argv[++i];
    else if (arg === '--release') opts.release = argv[++i];
    else if (arg === '--keep') opts.keep = Number(argv[++i]);
    else if (arg === '--concurrency') opts.concurrency = Number(argv[++i]);
    else if (arg === '--dry-run') opts.dryRun = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function defaultReleaseId() {
  const stamp = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const sha = (process.env.GITHUB_SHA || 'local').slice(0, 8).replace(/[^A-Za-z0-9]/g, '');
  return `${stamp}-${sha || 'local'}`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const distDir = resolve(opts.dir);
  const files = collectFiles(distDir);
  if (files.length === 0) {
    throw new Error(`No files found under ${distDir}`);
  }
  const hasIndex = files.some((f) => f.relPath === 'index.html');
  const hasVersions = files.some((f) => f.relPath === 'versions.json');
  if (!hasIndex || !hasVersions) {
    throw new Error(`${distDir} must contain both index.html and versions.json before deploying`);
  }

  const releaseId = opts.release || defaultReleaseId();
  if (!/^[A-Za-z0-9._-]+$/.test(releaseId)) {
    throw new Error(`Invalid release ID: ${releaseId}`);
  }
  const releasePrefix = `releases/${releaseId}`;
  const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
  const totalMiB = (totalBytes / 1024 / 1024).toFixed(1);

  console.log(
    `Preparing R2 release ${releasePrefix} -> bucket "${opts.bucket}" (${files.length} files, ${totalMiB} MiB)`,
  );

  if (opts.dryRun) {
    console.log('Dry run enabled; skipping upload, pointer flip, and pruning.');
    return;
  }

  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  if (!accountId || !accessKeyId || !secretAccessKey) {
    throw new Error(
      'Missing required R2 credentials: CLOUDFLARE_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY',
    );
  }

  const client = new R2Client({ accountId, bucket: opts.bucket, accessKeyId, secretAccessKey });

  let uploaded = 0;
  let uploadedBytes = 0;
  const startedAt = Date.now();
  await runPool(files, opts.concurrency, async (file) => {
    const body = readFileSync(file.absPath);
    await client.putObject(`${releasePrefix}/${file.relPath}`, body, file.contentType);
    uploaded += 1;
    uploadedBytes += file.size;
    if (uploaded % 200 === 0 || uploaded === files.length) {
      const mib = (uploadedBytes / 1024 / 1024).toFixed(1);
      console.log(`  uploaded ${uploaded}/${files.length} files (${mib} / ${totalMiB} MiB)`);
    }
  });

  // Verify critical entrypoints exist before flipping live pointer.
  for (const required of ['index.html', 'versions.json']) {
    const ok = await client.headObject(`${releasePrefix}/${required}`);
    if (!ok) throw new Error(`Verification failed: ${releasePrefix}/${required} missing in R2`);
  }

  await client.putObject('_meta/current.txt', `${releasePrefix}\n`, 'text/plain; charset=utf-8');
  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log(`✅ Activated ${releasePrefix} in ${elapsedSec}s`);

  // Prune old releases beyond --keep.
  const allReleases = await client.listCommonPrefixes('releases/');
  const toPrune = selectReleasesToPrune(allReleases, releasePrefix, opts.keep);
  for (const oldPrefix of toPrune) {
    const keys = await client.listKeys(`${oldPrefix}/`);
    if (keys.length > 0) {
      await client.deleteKeys(keys);
      console.log(`  pruned ${oldPrefix} (${keys.length} objects)`);
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
