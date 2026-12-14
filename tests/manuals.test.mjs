import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const MANUALS = join(ROOT, 'site/manuals');
const library = JSON.parse(readFileSync(join(MANUALS, 'manuals.json'), 'utf8'));

/** Collect every local asset path a manual.json can reference. */
function references(m, slug) {
  const out = new Set([`art/${m.cover?.art || 'cover'}.webp`]);
  if (m.cover?.fallback) out.add(m.cover.fallback);
  const walk = (o) => {
    if (Array.isArray(o)) return o.forEach(walk);
    if (!o || typeof o !== 'object') return;
    if (typeof o.src === 'string') out.add(o.src);
    if (o.kind === 'art') out.add(`art/${o.id}.webp`);
    if (typeof o.art === 'string') out.add(`art/${o.art}.webp`);
    if (typeof o.img === 'string') out.add(o.img);
    Object.values(o).forEach(walk);
  };
  walk(m.pages);
  return [...out]
    .filter((p) => !/^(https?:|\/)/.test(p))
    .map((p) => join(MANUALS, slug, p));
}

test('manuals.json resolves to real, unique booklets', () => {
  const slugs = library.manuals.map((m) => m.slug);
  assert.ok(slugs.length > 0, 'library is not empty');
  assert.deepEqual(new Set(slugs).size, slugs.length, 'slugs are unique');
  for (const slug of slugs) {
    assert.match(slug, /^[a-z0-9-]+$/, `${slug}: URL-safe slug`);
    assert.ok(existsSync(join(MANUALS, slug, 'manual.json')), `${slug}: manual.json exists`);
  }
});

test('every manual.json parses and its asset references exist', () => {
  for (const { slug } of library.manuals) {
    const m = JSON.parse(readFileSync(join(MANUALS, slug, 'manual.json'), 'utf8'));
    assert.equal(m.slug, slug, `${slug}: internal slug matches library`);
    assert.ok(m.title, `${slug}: title`);
    assert.ok(Array.isArray(m.pages) && m.pages.length > 0, `${slug}: has pages`);
    for (const page of m.pages) {
      assert.ok(page.title && Array.isArray(page.blocks), `${slug}: page shape`);
      for (const b of page.blocks) {
        if (b.kind === 'grid' && b.cols !== undefined) {
          assert.ok(Number.isInteger(Number(b.cols)), `${slug}: grid cols is numeric`);
        }
      }
    }
    for (const file of references(m, slug)) {
      assert.ok(existsSync(file), `${slug}: missing asset ${relative(MANUALS, file)}`);
    }
  }
});

test('no ROMs, Lua scratch scripts or .work directories ship under the web root', () => {
  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const path = join(dir, e.name);
      assert.notEqual(e.name, '.work', `scratch path under site/: ${relative(ROOT, path)}`);
      if (e.isDirectory()) return walk(path);
      return [path];
    });
  for (const file of walk(join(ROOT, 'site'))) {
    assert.ok(!file.endsWith('.nes'), `ROM must not be under site/: ${relative(ROOT, file)}`);
    assert.ok(!file.endsWith('.lua'), `scratch script must not be under site/: ${relative(ROOT, file)}`);
  }
});

test('viewer has no inline JavaScript sinks built from JSON', () => {
  const js = readFileSync(join(MANUALS, 'assets/manual.js'), 'utf8');
  assert.ok(!js.includes("this.src='${"), 'cover fallback must not build JS from JSON');
  assert.ok(js.includes('data-fallback='), 'cover fallback uses a data attribute');
  assert.ok(js.includes('library.some'), 'route slug is whitelisted against the library');
});
