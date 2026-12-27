// The arcade floor without a browser: generated pages, pictures and link previews.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SITE_URL, addShareTags, shareTags } from '../scripts/share-tags.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const SITE = join(ROOT, 'site');
const { games, featured } = JSON.parse(readFileSync(join(ROOT, 'games.json'), 'utf8'));
const slugs = games.map((g) => g.slug);
const page = (path) => readFileSync(join(SITE, path), 'utf8');
const cabinetDirs = readdirSync(join(SITE, 'cabinet'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);

/** Width and height of a lossy WebP or a JPEG, from its header. */
function sizeOf(path) {
  const b = readFileSync(path);
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 12, 16) === 'VP8 ') {
    return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  }
  assert.equal(b.readUInt16BE(0), 0xffd8, `${path} is a lossy WebP or a JPEG`);
  for (let at = 2; at < b.length; at += 2 + b.readUInt16BE(at + 2)) {
    const marker = b[at + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [b.readUInt16BE(at + 7), b.readUInt16BE(at + 5)];
  }
  throw new Error(`${path}: no size found`);
}
const kb = (path) => statSync(path).size / 1024;

/** Every meta tag of a page as { "og:title": ["…"], … }. */
function metaOf(html) {
  const found = {};
  for (const [, key, value] of html.matchAll(/<meta (?:property|name)="([^"]+)" content="([^"]*)">/g)) (found[key] ??= []).push(value);
  return found;
}
/** A page's link preview is complete, unique and points at a picture of the right size. */
function assertPreview(html, path, what) {
  const meta = metaOf(html);
  for (const key of ['description', 'og:title', 'og:description', 'og:url', 'og:image', 'og:image:alt', 'twitter:card', 'twitter:title', 'twitter:description', 'twitter:image']) {
    assert.equal(meta[key]?.length, 1, `${what}: one ${key}`);
    assert.ok(meta[key][0], `${what}: ${key} is not empty`);
  }
  assert.equal(meta['og:url'][0], SITE_URL + path, `${what}: og:url`);
  assert.equal(meta['twitter:card'][0], 'summary_large_image');
  assert.equal(meta['twitter:image'][0], meta['og:image'][0]);
  assert.ok(meta['og:image'][0].startsWith(`${SITE_URL}/share/`), `${what}: absolute picture address`);
  assert.ok(existsSync(join(SITE, meta['og:image'][0].slice(SITE_URL.length))), `${what}: ${meta['og:image'][0]} exists`);
}

test('the committed pages are what the generator writes', () => {
  const out = mkdtempSync(join(tmpdir(), 'chg-site-'));
  try {
    execFileSync(process.execPath, [join(ROOT, 'scripts/generate-site.mjs'), out], { stdio: 'pipe' });
    for (const path of ['index.html', 'cabinet/games-meta.json', ...slugs.map((s) => `cabinet/${s}/index.html`)]) {
      assert.ok(page(path) === readFileSync(join(out, path), 'utf8'), `site/${path} is out of date: run npm run generate:site`);
    }
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
  assert.deepEqual(cabinetDirs.sort(), [...slugs].sort(), 'one cabinet page per game and none left over');
});

test('every game brings its sign, preview, clip and share picture in the agreed size', () => {
  for (const slug of slugs) {
    const still = join(SITE, 'thumbnails', `${slug}.webp`);
    const [w, h] = sizeOf(still);
    assert.ok(w >= 900 && Math.abs(w / h - 16 / 9) < 0.02, `${slug}: preview is ${w}x${h}, wanted 16:9 and at least 900 wide`);
    assert.ok(kb(still) <= 150, `${slug}: preview is ${kb(still).toFixed(0)} KB, limit 150`);

    const sign = join(SITE, 'signs', `${slug}.webp`);
    assert.deepEqual(sizeOf(sign), [1040, 200], `${slug}: sign`);
    assert.ok(kb(sign) <= 60, `${slug}: sign is ${kb(sign).toFixed(0)} KB, limit 60`);

    const clip = join(SITE, 'clips', `${slug}.webm`);
    assert.equal(readFileSync(clip).readUInt32BE(0), 0x1a45dfa3, `${slug}: clip is a WebM file`);
    assert.ok(kb(clip) <= 400, `${slug}: clip is ${kb(clip).toFixed(0)} KB, limit 400`);
  }
  for (const name of [...slugs, 'arcade']) {
    const share = join(SITE, 'share', `${name}.jpg`);
    assert.deepEqual(sizeOf(share), [1200, 630], `${name}: share picture`);
    assert.ok(kb(share) <= 300, `${name}: share picture is ${kb(share).toFixed(0)} KB, limit 300`);
  }
  for (const [folder, ext] of [['thumbnails', 'webp'], ['signs', 'webp'], ['clips', 'webm']]) {
    assert.deepEqual(readdirSync(join(SITE, folder)).sort(), slugs.map((s) => `${s}.${ext}`).sort(), `site/${folder} holds nothing else`);
  }
});

test('a shared link shows a picture: front page and every cabinet page', () => {
  assertPreview(page('index.html'), '/', 'front page');
  for (const g of games) {
    const html = page(`cabinet/${g.slug}/index.html`);
    assertPreview(html, `/cabinet/${g.slug}/`, g.slug);
    assert.ok(html.includes(`<title>${g.title.replace('&', '&amp;')} — Cat Herding Games</title>`), `${g.slug}: page title`);
    assert.ok(html.includes('src="/cabinet/cabinet.js"'), `${g.slug}: runs the cabinet`);
  }
});

test('the builder adds the preview to a game page once and keeps a game\'s own', () => {
  const plain = '<html><head><title>NES — Cat Herding Games</title></head><body></body></html>';
  const nes = { slug: 'pawfall', title: 'Paws & "Claws"', blurb: 'Costs $& nothing <really>', kind: 'nes-rom' };
  const built = addShareTags(plain, nes);
  assertPreview(built.replace('<head>', '<head><meta name="description" content="x">'), '/pawfall/', 'built page');
  assert.ok(built.includes('<title>Paws &amp; &quot;Claws&quot; — Cat Herding Games</title>'), 'NES pages get their own title');
  assert.ok(built.includes('content="Costs $&amp; nothing &lt;really&gt;"'), 'text is escaped and never treated as a pattern');
  assert.equal(addShareTags(built, nes), built, 'running twice changes nothing');

  const keys = (html) => [...html.matchAll(/(?:og|twitter):[a-z_:]+(?=["' >])/g)].map((m) => m[0]).sort();
  const all = keys(built);
  assert.equal(all.length, 13);
  const web = { ...nes, kind: 'vite' };
  // A game's own words and picture stay, and what is missing around them is added.
  const words = addShareTags('<head><meta content = "Mine" property = "og:title"></head>', web);
  assert.deepEqual(keys(words), all.filter((k) => k !== 'twitter:title'), 'the picture is added to a title');
  assert.ok(words.includes('<meta content = "Mine" property = "og:title">'), 'the title stays');
  // Every page ends up with a picture, also when it brings only a part of one or something that looks like one.
  const twitter = keys(addShareTags('<head><meta name="twitter:image" content="/mine.png"></head>', web));
  assert.deepEqual(twitter, all, 'a picture for Twitter only: the others get ours, and Twitter keeps its own');
  for (const part of [
    '<meta property="og:image:width" content="600">',
    '<!-- <meta property="og:image" content="/old.png"> -->',
    '<!--\n<meta property="og:image" content="/old.png">\n-->',
    '<meta data-property="og:image" content="/old.png">',
    '<meta name="description" content="see og:image">',
  ]) {
    const added = addShareTags(`<head>${part}</head>`, web).replace(part, '');
    assert.deepEqual(keys(added), all, `complete preview beside ${part}`);
  }
  const picture = addShareTags("<head><meta property='og:image' content='/mine.png'></head>", web);
  assert.deepEqual(keys(picture), all.filter((k) => !/image/.test(k) || k === 'og:image'), 'no size or text of another picture');
  const full = addShareTags('<HTML><HEAD></HEAD><BODY></BODY></HTML>', web);
  assert.deepEqual(keys(full), all, 'tag names in capitals');
  assert.ok(full.endsWith('</HEAD><BODY></BODY></HTML>'));
  assert.ok(addShareTags(plain, { ...nes, kind: 'vite' }).includes('<title>NES — Cat Herding Games</title>'), 'other titles stay');
  assert.throws(() => addShareTags('<body>no head</body>', nes), /no <\/head>/);
  assert.equal(shareTags({ title: 't', description: 'd', path: '/', image: '/i.jpg' }).split('\n').length, 13);
});

test('every filter button has games and says how many', () => {
  const html = page('index.html');
  const chips = [...html.matchAll(/data-filter="([^"]+)" aria-pressed="(true|false)">[^<]*<span class="chip-count">(\d+)</g)].map((m) => [m[1], m[2], Number(m[3])]);
  assert.deepEqual(chips.map(([name]) => name), ['All', 'NES', 'Action', 'Strategy', 'Cozy']);
  assert.deepEqual(chips.map(([, pressed]) => pressed), ['true', 'false', 'false', 'false', 'false']);
  for (const [name, , count] of chips) {
    const expected = name === 'All' ? games.length : games.filter((g) => g.filters.includes(name)).length;
    assert.ok(expected > 0, `${name} is not empty`);
    assert.equal(count, expected, `${name} count`);
  }
  const known = new Set(chips.map(([name]) => name));
  for (const g of games) {
    assert.ok(g.filters.length > 0, `${g.slug} is in a filter`);
    for (const f of g.filters) assert.ok(known.has(f), `${g.slug}: unknown filter ${f}`);
    assert.equal(g.filters.includes('NES'), g.kind === 'nes-rom', `${g.slug}: NES filter`);
    assert.ok(g.genre && g.summary, `${g.slug}: genre and one line for the card`);
    assert.ok(g.summary.length <= 64, `${g.slug}: the line has ${g.summary.length} characters; 64 fit on a phone card`);
  }
});

test('visitors see plain words instead of WIP', () => {
  for (const g of games.filter((x) => x.kind === 'nes-rom')) {
    assert.equal(g.label, 'NES homebrew');
    assert.equal(g.statusText, 'In development, playable start to finish', g.slug);
  }
  const shown = ['index.html', 'cabinet/games-meta.json', ...slugs.map((s) => `cabinet/${s}/index.html`)].map(page);
  shown.push(...games.filter((g) => g.playerConfig).map((g) => readFileSync(join(ROOT, g.playerConfig), 'utf8')));
  for (const text of shown) assert.doesNotMatch(text, /\bWIP\b/);
});

test('the featured game leads the floor', () => {
  assert.equal(slugs[0], featured);
  assert.equal([...page('index.html').matchAll(/class="card is-featured"/g)].length, 1);
});
