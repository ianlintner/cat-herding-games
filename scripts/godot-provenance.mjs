#!/usr/bin/env node
/**
 * Write games/<slug>/PROVENANCE.json for a committed Godot web export.
 *
 *   node scripts/godot-provenance.mjs <slug> --source-commit <sha> [--build-date YYYY-MM-DD]
 *
 * Hashes every file under games/<slug>/web/. Static fields (source repo, Godot
 * version, publication approval) are kept from the existing PROVENANCE.json.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const [slug, ...rest] = process.argv.slice(2);
const opt = (name) => {
  const i = rest.indexOf(name);
  return i >= 0 ? rest[i + 1] : undefined;
};
const commit = opt('--source-commit');
if (!slug || !/^[a-z0-9-]+$/.test(slug) || !/^[0-9a-f]{40}$/.test(commit ?? '')) {
  console.error('usage: godot-provenance.mjs <slug> --source-commit <40-hex> [--build-date YYYY-MM-DD]');
  process.exit(2);
}
// Guard against describing an unrelated export: the manifest `ref` must already
// name this source commit (update games.json first, then run this script).
const entry = JSON.parse(readFileSync(join(ROOT, 'games.json'), 'utf8')).games.find((g) => g.slug === slug);
if (!entry || entry.kind !== 'godot-prebuilt') {
  console.error(`${slug} is not a godot-prebuilt game in games.json`);
  process.exit(2);
}
if (entry.ref !== commit) {
  console.error(`games.json ref (${entry.ref}) != --source-commit (${commit}); update games.json first`);
  process.exit(2);
}
const dir = join(ROOT, 'games', slug);
const web = join(dir, 'web');
const provPath = join(dir, 'PROVENANCE.json');
const prev = existsSync(provPath) ? JSON.parse(readFileSync(provPath, 'utf8')) : {};

const files = readdirSync(web)
  .filter((n) => statSync(join(web, n)).isFile())
  .sort()
  .map((name) => {
    const buf = readFileSync(join(web, name));
    return { name, bytes: buf.length, sha256: createHash('sha256').update(buf).digest('hex') };
  });

const prov = {
  ...prev,
  sourceCommit: commit,
  buildDate: opt('--build-date') ?? new Date().toISOString().slice(0, 10),
  files,
};
writeFileSync(provPath, JSON.stringify(prov, null, 2) + '\n');
console.log(`wrote ${provPath} (${files.length} files)`);
