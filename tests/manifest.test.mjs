import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, lstatSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { assertBuildSha, assertTrustPolicy, isThirdParty, repoOwner } from '../scripts/check-build-sha.mjs';
import { THIRD_PARTY_OWNERS } from '../scripts/third-party-policy.mjs';
import { shipLicenseNotice } from '../scripts/license-notice.mjs';
import { inlineCode, moveInlineScripts } from '../scripts/page-scripts.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const manifest = JSON.parse(readFileSync(join(ROOT, 'games.json'), 'utf8'));
const kindOf = (g) => g.kind ?? 'vite';

test('manifest has all twelve expected games with unique slugs', () => {
  const slugs = manifest.games.map((g) => g.slug);
  assert.deepEqual(slugs.sort(), [
    '8bitspace',
    'astrolog',
    'cat-herding',
    'gnome-rangers',
    'guild-and-greed',
    'monster-league-arcade',
    'nyan-noodle',
    'pawfall',
    'primordial-swamp',
    'shark-city-showdown',
    'space-tycoon',
    'void-relic',
  ]);
});

test('each game has the fields required by the builder for its kind', () => {
  for (const game of manifest.games) {
    assert.match(game.slug, /^[a-z0-9-]+$/, `${game.slug}: slug must be URL-safe`);
    assert.match(game.repo, /^[A-Za-z0-9_.-]+\/[A-Za-z0-9._-]+$/, `${game.slug}: repo`);
    // The hub only builds repositories it controls, plus explicitly reviewed
    // third-party games. Adding another owner is a trust-boundary change that
    // lives in ONE place — scripts/third-party-policy.mjs — which the builder
    // enforces itself before any source operation, not only this test.
    const owner = repoOwner(game.repo);
    assert.ok(owner, `${game.slug}: repo must be owner/name`);
    assert.ok(
      owner === 'ianlintner' || THIRD_PARTY_OWNERS.has(owner),
      `${game.slug}: unapproved repo owner ${owner}`,
    );
    assert.ok(game.ref, `${game.slug}: ref`);
    assert.ok(['vite', 'static', 'nes-rom', 'godot-prebuilt'].includes(kindOf(game)), `${game.slug}: kind`);
    assert.ok(game.thumbnail?.startsWith('/thumbnails/'), `${game.slug}: thumbnail`);
    assert.ok(game.blurb, `${game.slug}: blurb`);
    assert.ok(Array.isArray(game.tags) && game.tags.length > 0, `${game.slug}: tags`);
    if (kindOf(game) === 'vite') {
      assert.ok(game.install, `${game.slug}: install`);
      assert.ok(game.build, `${game.slug}: build`);
      assert.ok(game.output, `${game.slug}: output`);
    }
  }
});

test('third-party sources are pinned to a reviewed commit', () => {
  for (const game of manifest.games) {
    if (!isThirdParty(game)) continue;
    assert.match(
      game.buildSha ?? '',
      /^[0-9a-f]{40}$/,
      `${game.slug}: third-party repo must pin a 40-char commit SHA in buildSha`,
    );
  }
  // The pin is data unless the builder itself enforces it: the owner allowlist
  // and the mandatory pin run before any source operation, the build checks
  // out the pinned commit (never the branch tip), and the redistribution
  // notice ships with third-party bundles.
  const builder = readFileSync(join(ROOT, 'scripts/build-all.ts'), 'utf8');
  assert.match(builder, /for \(const game of games\) assertTrustPolicy\(game\)/, 'builder enforces the trust policy');
  assert.match(builder, /assertBuildSha\(game\.slug, sha, game\.buildSha\)/, 'builder calls the pin check');
  assert.match(builder, /checkoutPinned\(game, target, url\)/, 'pinned games check out buildSha, not the ref tip');
  assert.match(builder, /shipLicenseNotice\(game\.slug, licenseRoot, dest\)/, 'static games ship LICENSE.txt');
  assert.match(builder, /shipLicenseNotice\(game\.slug, repoRoot, dest\)/, 'vite games ship LICENSE.txt');

  for (const game of manifest.games) {
    if (!game.cabinetCss) continue;
    assert.ok(existsSync(join(ROOT, game.cabinetCss)), `${game.slug}: cabinetCss file exists`);
    assert.match(game.cabinetCss, /^patches\/[a-z0-9-]+\.css$/, `${game.slug}: cabinetCss path`);
  }

  // The scheduled upstream check lives in .github/workflows/deploy.yml, which
  // this card must not edit. It still compares the branch tip (REMOTE_SHA) with
  // the live SHA, so an ordinary push upstream will set should_deploy=true and
  // start a build; the builder then checks out the reviewed pin and records a
  // new versions.json sha for the pin (the branch tip is never deployed). That
  // is a redundant rebuild at worst, not unreviewed code and not a failed
  // build. Pin-aware scheduled detection is a follow-up in the workflow file.
  const yml = readFileSync(join(ROOT, '.github/workflows/deploy.yml'), 'utf8');
  assert.match(yml, /REMOTE_SHA=\$\(git ls-remote "https:\/\/github\.com\/\$\{repo\}\.git" "refs\/heads\/\$\{ref\}" \| cut -f1\)/, 'scheduled detect resolves the branch tip');
  assert.match(yml, /jq -r '\.games\[\] \| select\(\.kind != "nes-rom" and \.kind != "godot-prebuilt"\) \| \[\.slug, \.repo, \.ref\] \| @tsv' games\.json/, 'scheduled detect reads only slug/repo/ref (pin-blind until the workflow is updated)');
});

test('assertBuildSha rejects a mismatched or malformed pin', () => {
  const sha = 'a'.repeat(40);
  assert.doesNotThrow(() => assertBuildSha('local-game', sha, undefined));
  assert.doesNotThrow(() => assertBuildSha('pinned-game', sha, sha));
  assert.throws(
    () => assertBuildSha('pinned-game', 'b'.repeat(40), sha),
    /expected reviewed pin/,
  );
  assert.throws(() => assertBuildSha('pinned-game', sha, ''), /is not a 40-character commit SHA/);
  assert.throws(() => assertBuildSha('pinned-game', sha, 'abc123'), /is not a 40-character commit SHA/);
});

test('assertTrustPolicy fails closed on unknown owners and missing pins', () => {
  const sha = 'a'.repeat(40);
  assert.equal(assertTrustPolicy({ slug: 'hub', repo: 'ianlintner/nyan-noodle', ref: 'main' }), undefined);
  assert.equal(
    assertTrustPolicy({ slug: 'vr', repo: 'AI-Data-Slate/void-relic', ref: 'main', buildSha: sha }),
    sha,
  );
  assert.throws(
    () => assertTrustPolicy({ slug: 'evil', repo: 'someone-else/game', ref: 'main', buildSha: sha }),
    /not a trusted owner/,
  );
  assert.throws(
    () => assertTrustPolicy({ slug: 'unpinned', repo: 'AI-Data-Slate/void-relic', ref: 'main' }),
    /must pin the reviewed commit/,
  );
  assert.throws(
    () => assertTrustPolicy({ slug: 'short', repo: 'AI-Data-Slate/void-relic', ref: 'main', buildSha: 'abc123' }),
    /must pin the reviewed commit/,
  );
  assert.throws(
    () => assertTrustPolicy({ slug: 'dash', repo: 'AI-Data-Slate/void-relic', ref: '--upload-pack=x', buildSha: sha }),
    /not a plain git (branch name|ref name)/,
  );
  // Committed-artifact kinds never clone a source repo, so they need no pin.
  assert.equal(assertTrustPolicy({ slug: 'nes', repo: 'ianlintner/x', kind: 'nes-rom' }), undefined);
  // A third-party committed artifact cannot ship an upstream LICENSE notice:
  // fail closed instead of silently publishing it without one.
  for (const kind of ['nes-rom', 'godot-prebuilt']) {
    assert.throws(
      () => assertTrustPolicy({ slug: 'tp', repo: 'AI-Data-Slate/x', kind, ref: 'main', buildSha: sha }),
      /not supported/,
    );
  }
  for (const ref of ['HEAD/main', 'main/../x', '/main', 'main//x', 'release..next', 'release.lock', '.release', 'refs/tags/v1', 'main/', 'x@{1}']) {
    assert.throws(
      () => assertTrustPolicy({ slug: 'ref', repo: 'AI-Data-Slate/void-relic', ref, buildSha: sha }),
      /not a plain git (branch name|ref name)/,
    );
  }
});

test('third-party LICENSE notice is copied verbatim and fails closed', () => {
  const root = mkdtempSync(join(tmpdir(), 'chg-license-'));
  try {
    const source = join(root, 'source');
    const dest = join(root, 'dist');
    mkdirSync(source);
    mkdirSync(dest);
    const notice = 'MIT License\n\nCopyright (c) Upstream\n';
    writeFileSync(join(source, 'LICENSE'), notice);
    shipLicenseNotice('example', source, dest);
    assert.equal(readFileSync(join(dest, 'LICENSE.txt'), 'utf8'), notice);
    // Re-running over an existing notice is safe (idempotent).
    shipLicenseNotice('example', source, dest);
    assert.equal(readFileSync(join(dest, 'LICENSE.txt'), 'utf8'), notice);

    rmSync(join(source, 'LICENSE'));
    assert.throws(() => shipLicenseNotice('example', source, dest), /no regular, nonempty LICENSE/);
    writeFileSync(join(source, 'LICENSE'), '');
    assert.throws(() => shipLicenseNotice('example', source, dest), /no regular, nonempty LICENSE/);

    // A source LICENSE symlink must not publish a file from outside the
    // reviewed checkout, even when it points at a real, nonempty license.
    const outside = join(root, 'outside-license');
    writeFileSync(outside, 'SECRET OUTSIDE THE CHECKOUT\n');
    rmSync(join(source, 'LICENSE'));
    symlinkSync(outside, join(source, 'LICENSE'));
    assert.throws(() => shipLicenseNotice('example', source, dest), /no regular, nonempty LICENSE/);
    rmSync(join(source, 'LICENSE'));
    writeFileSync(join(source, 'LICENSE'), notice);

    // An existing LICENSE.txt symlink in the staged bundle must not redirect
    // the copy over an unrelated file outside the game's output.
    const victim = join(root, 'victim');
    writeFileSync(victim, 'UNRELATED FILE\n');
    rmSync(join(dest, 'LICENSE.txt'));
    symlinkSync(victim, join(dest, 'LICENSE.txt'));
    shipLicenseNotice('example', source, dest);
    assert.equal(lstatSync(join(dest, 'LICENSE.txt')).isSymbolicLink(), false);
    assert.equal(readFileSync(join(dest, 'LICENSE.txt'), 'utf8'), notice);
    assert.equal(readFileSync(victim, 'utf8'), 'UNRELATED FILE\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('astrolog is a static game with no build step and an explicit file list', () => {
  const g = manifest.games.find((x) => x.slug === 'astrolog');
  assert.equal(g.kind, 'static');
  assert.ok(!g.install && !g.build, 'no install/build');
  assert.deepEqual(g.include, ['index.html', 'game.js', 'src']);
});

test('nes-rom games use the shared player and trustworthy provenance', () => {
  const shared = join(ROOT, 'games/_nes-player');
  for (const name of ['index.html', 'player.js', 'player.css']) {
    assert.ok(existsSync(join(shared, name)), `shared player is missing ${name}`);
  }
  const nesGames = manifest.games.filter((g) => kindOf(g) === 'nes-rom');
  assert.deepEqual(nesGames.map((g) => g.slug), ['cat-herding', '8bitspace', 'pawfall', 'guild-and-greed']);

  for (const game of nesGames) {
    assert.equal(game.private, true, `${game.slug} must stay private`);
    assert.equal(game.label, 'NES homebrew');
    assert.ok(game.playerConfig, `${game.slug} needs a playerConfig`);
    assert.ok(!existsSync(join(ROOT, `games/${game.slug}/player`)), `${game.slug} must use the shared player`);

    const config = JSON.parse(readFileSync(join(ROOT, game.playerConfig), 'utf8'));
    const prov = JSON.parse(readFileSync(join(ROOT, game.provenance), 'utf8'));
    assert.equal(config.slug, game.slug);
    assert.equal(config.rom, basename(game.rom));
    assert.ok(config.title && config.credits && Array.isArray(config.legend) && config.legend.length);
    assert.match(config.credits, /PROVENANCE\.json/);
    assert.equal(prov.file, config.rom);
    assert.equal(prov.sourceRepo, game.repo);
    assert.equal(prov.sourceRepoVisibility, 'private');
    assert.match(prov.sourceCommit, /^[0-9a-f]{40}$/);
    assert.match(prov.buildDate, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(prov.publicationApproval, /\S/);
    assert.equal(prov.bytes, statSync(join(ROOT, game.rom)).size);
    assert.equal(prov.sha256, createHash('sha256').update(readFileSync(join(ROOT, game.rom))).digest('hex'));
  }

  const playerHtml = readFileSync(join(shared, 'index.html'), 'utf8');
  const playerJs = readFileSync(join(shared, 'player.js'), 'utf8');
  assert.match(playerHtml, /config\.js/);
  assert.match(playerHtml, /jsnes\.min\.js/);
  assert.match(playerJs, /__NES_PLAYER_CONFIG/);
  assert.ok(!playerJs.includes('catherding.nes'), 'player must not hardcode a ROM');
});

test('godot-prebuilt games commit a verified web export with matching visibility', () => {
  const games = manifest.games.filter((g) => kindOf(g) === 'godot-prebuilt');
  assert.deepEqual(games.map((g) => g.slug), ['shark-city-showdown', 'gnome-rangers']);
  for (const game of games) {
    const compressed = game.slug === 'gnome-rangers';
    assert.equal(game.private, game.slug === 'shark-city-showdown', `${game.slug}: source visibility`);
    assert.equal(game.webDir, `games/${game.slug}/web`);
    const prov = JSON.parse(readFileSync(join(ROOT, game.provenance), 'utf8'));
    assert.equal(prov.sourceRepo, game.repo);
    assert.equal(prov.sourceRepoVisibility, game.private ? 'private' : 'public');
    assert.equal(prov.sourceCommit, game.ref);
    assert.match(prov.sourceCommit, /^[0-9a-f]{40}$/);
    assert.match(prov.godotVersion, /^4\.8/);
    assert.match(prov.publicationApproval, /\S/);
    const names = prov.files.map((f) => f.name).sort();
    assert.deepEqual(names, readdirSync(join(ROOT, game.webDir)).sort(), 'provenance lists every exported file');
    const dataFiles = compressed ? ['index.wasm.gz', 'index.pck.gz'] : ['index.wasm', 'index.pck'];
    for (const required of ['index.html', 'index.js', ...dataFiles]) {
      assert.ok(names.includes(required), `${game.slug}: ${required} listed`);
    }
    for (const f of prov.files) {
      const buf = readFileSync(join(ROOT, game.webDir, f.name));
      assert.equal(buf.length, f.bytes, `${f.name} bytes`);
      assert.equal(createHash('sha256').update(buf).digest('hex'), f.sha256, `${f.name} sha256`);
    }
    if (compressed) {
      assert.equal(game.repo, 'ianlintner/gnome-rangers');
      assert.ok(names.includes('web_splash.webp'));
      assert.deepEqual(names.filter((n) => /\.(wasm|pck)(\.gz)?$/.test(n)), ['index.pck.gz', 'index.wasm.gz']);
      const stored = prov.files.reduce((sum, f) => sum + f.bytes, 0);
      assert.ok(stored <= 35_000_000, `Gnome Rangers: ${stored} bytes stored`);
      const html = readFileSync(join(ROOT, game.webDir, 'index.html'), 'utf8');
      assert.match(html, /<meta name="gr-gzip-assets" content="1"/);
      let unpacked = stored;
      for (const name of dataFiles) {
        const gz = readFileSync(join(ROOT, game.webDir, name));
        const data = gunzipSync(gz, { maxOutputLength: 65_000_000 });
        assert.equal(data.toString('latin1', 0, 4), name.endsWith('.wasm.gz') ? '\0asm' : 'GDPC');
        assert.ok(html.includes(`"${name.slice(0, -3)}":${data.length}`), `${name} matches the start script`);
        unpacked += data.length - gz.length;
      }
      assert.ok(unpacked <= 65_000_000, `Gnome Rangers: ${unpacked} bytes unpacked`);
    }
    if (game.slug !== 'shark-city-showdown') continue;
    // The prototype build must never ship, in the manifest or the export's text files.
    for (const name of ['index.html', 'index.js']) {
      const text = readFileSync(join(ROOT, game.webDir, name), 'utf8');
      assert.ok(!/street[ -_]?shark/i.test(text), `${name} must not mention the Street Sharks prototype`);
    }
    assert.ok(!/street[ -_]?shark/i.test(JSON.stringify(game)), 'manifest entry must not mention it either');
    const pck = readFileSync(join(ROOT, game.webDir, 'index.pck')).toString('latin1');
    assert.ok(!/street[ _\-]?shark/i.test(pck), 'pck has no Street Sharks text');
  }
});

test('gnome-rangers ships its licence notices and load adapter from the hub', () => {
  const game = manifest.games.find((g) => g.slug === 'gnome-rangers');
  assert.equal(game.notices, 'games/gnome-rangers/notices');
  assert.equal(game.pageAdapter, 'games/gnome-rangers/adapter.js');
  const names = readdirSync(join(ROOT, game.notices)).sort();
  assert.deepEqual(names, [
    'COPYRIGHT-godot.txt', 'CREDITS.txt', 'LICENSE-ASSETS.txt', 'LICENSE-godot.txt',
    'LICENSE.txt', 'OFL-AlegreyaSans.txt', 'OFL-Cinzel.txt',
  ]);
  const text = (name) => readFileSync(join(ROOT, game.notices, name), 'utf8');
  const prov = JSON.parse(readFileSync(join(ROOT, game.provenance), 'utf8'));
  assert.equal(text('LICENSE.txt').trim(), prov.sourceLicense.trim(), 'the notice is the recorded game licence');
  assert.match(text('OFL-Cinzel.txt'), /The Cinzel Project Authors[\s\S]*SIL OPEN FONT LICENSE Version 1\.1/);
  assert.match(text('OFL-AlegreyaSans.txt'), /The Alegreya Sans Project Authors[\s\S]*SIL OPEN FONT LICENSE Version 1\.1/);
  assert.match(text('LICENSE-godot.txt'), /Godot Engine contributors/);
  const sha256 = (name) => createHash('sha256').update(readFileSync(join(ROOT, game.notices, name))).digest('hex');
  assert.equal(
    sha256('LICENSE-godot.txt'),
    'b0435e3b3e4e55238f05f4b306f30524a1b2e20147810d436eaa554fa6855c80',
    'LICENSE-godot.txt matches pinned Godot 4.8-stable tag',
  );
  assert.equal(
    sha256('COPYRIGHT-godot.txt'),
    '6acd88cfabbcdca0e435cb90b2f90145e06bdd84231b63a420a9ee3585f1a07a',
    'COPYRIGHT-godot.txt matches pinned Godot 4.8-stable tag',
  );
  const dist = join(ROOT, 'dist', game.slug);
  if (existsSync(join(dist, 'index.html'))) {
    for (const name of names) assert.equal(readFileSync(join(dist, name), 'utf8'), text(name), name);
    assert.equal(readFileSync(join(dist, 'chg-adapter.js'), 'utf8'), readFileSync(join(ROOT, game.pageAdapter), 'utf8'));
  }
});

for (const slug of ['shark-city-showdown', 'gnome-rangers']) {
  test(`${slug} runs under a route-scoped CSP without unsafe-eval or unsafe-inline scripts`, () => {
    const config = JSON.parse(readFileSync(join(ROOT, 'staticwebapp.config.json'), 'utf8'));
    const rule = config.routes.find((r) => r.route === `/${slug}/*`);
    assert.ok(rule, 'route-scoped headers for the game');
    const csp = rule.headers['Content-Security-Policy'];
    const script = csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src'));
    assert.ok(script && !script.includes("'unsafe-eval'") && !script.includes("'unsafe-inline'"), script);
    assert.ok(script.includes("'wasm-unsafe-eval'"), 'wasm needs wasm-unsafe-eval');
    assert.ok(csp.includes("frame-ancestors 'self'"), 'cabinet iframe still allowed');
    if (slug === 'gnome-rangers') {
      assert.equal(script, "script-src 'self' 'wasm-unsafe-eval'");
      assert.equal(config.mimeTypes['.gz'], 'application/octet-stream');
    }
    // Godot writes a start script into its page. The builder moves it into a file, so the policy
    // needs no exception for it and does not change with a new export. It moves only the script
    // whose fingerprint the manifest holds: an export with other code fails here first.
    const { startScript, pageAdapter } = manifest.games.find((g) => g.slug === slug);
    assert.match(startScript, /^[0-9a-f]{64}$/);
    const { page, files } = moveInlineScripts(readFileSync(join(ROOT, `games/${slug}/web/index.html`), 'utf8'), startScript);
    assert.equal(files.size, 1, 'one start script');
    const loaded = (html) => [...html.matchAll(/<script\b[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(inlineCode(page), [], 'no script is left in the page');
    assert.deepEqual(loaded(page), ['index.js', ...files.keys()], 'the engine still loads first');
    // After a build, the page that goes to the site is checked itself.
    const dist = join(ROOT, 'dist', slug);
    if (existsSync(join(dist, 'index.html'))) {
      const built = readFileSync(join(dist, 'index.html'), 'utf8');
      assert.deepEqual(inlineCode(built), [], 'no script in the built page');
      // A hub adapter loads after the engine and before the start script.
      const served = loaded(page);
      if (pageAdapter) served.splice(1, 0, 'chg-adapter.js');
      assert.deepEqual(loaded(built), served, 'the built page comes from the committed export');
      for (const [name, code] of files) assert.equal(readFileSync(join(dist, name), 'utf8'), code, name);
    }
  });
}

test('featured game exists in the manifest', () => {
  const featured = manifest.games.find((g) => g.slug === manifest.featured);
  assert.ok(featured, `featured=${manifest.featured} not found`);
  assert.equal(featured.featured, true);
});

test('site index links to every game slug with a play link, thumbnail and (public) source link', () => {
  const html = readFileSync(join(ROOT, 'site/index.html'), 'utf8');
  for (const game of manifest.games) {
    assert.match(html, new RegExp(`href="/${game.slug}/"`.replaceAll('/', '\\/')), `play link for ${game.slug}`);
    assert.ok(html.includes(game.thumbnail), `thumbnail for ${game.slug}`);
    assert.ok(existsSync(join(ROOT, 'site', game.thumbnail)), `thumbnail file for ${game.slug}`);
    const hasSource = html.includes(`href="https://github.com/${game.repo}"`);
    assert.equal(hasSource, !game.private, `source link for ${game.slug} (private=${!!game.private})`);
  }
});

test('redirects page maps every legacy host to its game slug', () => {
  const html = readFileSync(join(ROOT, 'redirects/index.html'), 'utf8');
  for (const [host, slug] of [
    ['dinosaur.cat-herding.net', 'primordial-swamp'],
    ['space-tycoon.cat-herding.net', 'space-tycoon'],
    ['astrolog.cat-herding.net', 'astrolog'],
  ]) {
    assert.ok(html.includes(`'${host}': '/${slug}/'`), `${host} -> /${slug}/`);
  }
});

test('deploy workflow deploys to Cloudflare R2 + Worker covering hub and legacy hostnames', () => {
  const yml = readFileSync(join(ROOT, '.github/workflows/deploy.yml'), 'utf8');
  assert.ok(yml.includes('node scripts/deploy-r2.mjs --dir dist'));
  assert.ok(yml.includes('wrangler@4 deploy --config cloudflare/wrangler.toml'));
  assert.ok(!yml.includes('AZURE_STATIC_WEB_APPS_API_TOKEN'));
  const wrangler = readFileSync(join(ROOT, 'cloudflare/wrangler.toml'), 'utf8');
  for (const host of [
    'games.cat-herding.net',
    'dinosaur.cat-herding.net',
    'space-tycoon.cat-herding.net',
    'astrolog.cat-herding.net',
  ]) {
    assert.ok(wrangler.includes(`pattern = "${host}"`), `wrangler custom domain for ${host}`);
  }
});

test('80s arcade cabinet assets, Cabinet Mode shell, and DESIGN.md exist for every game', () => {
  assert.ok(existsSync(join(ROOT, 'DESIGN.md')), 'DESIGN.md style guide exists');
  assert.ok(existsSync(join(ROOT, 'site/cabinet/index.html')), 'cabinet shell exists');
  const meta = JSON.parse(readFileSync(join(ROOT, 'site/cabinet/games-meta.json'), 'utf8'));
  assert.deepEqual(
    meta.games.map((g) => g.slug),
    manifest.games.map((g) => g.slug),
    'cabinet metadata stays in sync with games.json',
  );
  for (const game of manifest.games) {
    assert.ok(
      existsSync(join(ROOT, 'site/cabinets', `${game.slug}.webp`)),
      `custom cabinet artwork exists for ${game.slug}`,
    );
  }
});
