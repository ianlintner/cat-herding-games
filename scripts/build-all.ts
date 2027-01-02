#!/usr/bin/env npx tsx
/**
 * Build every game in games.json into a single dist/ bundle for Azure SWA.
 *
 * Each game stays in its own repo: we shallow-clone its ref into .build/<slug>,
 * install deps, then run Vite with an explicit --base=/<slug>/ so no source
 * change is needed in the game repo. Output is copied to dist/<slug>/.
 *
 * A failing game aborts the whole build. dist/ is recreated from scratch for
 * each run, but CI must still abort on failure so no partial bundle is deployed.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { assertBuildSha, assertTrustPolicy, isBranchRef, isThirdParty } from './check-build-sha.mjs';
import { shipLicenseNotice } from './license-notice.mjs';
import { moveInlineScripts } from './page-scripts.mjs';
import { addShareTags } from './share-tags.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Keep the checked-in index in sync with games.json on every build.
execFileSync(process.execPath, [join(ROOT, 'scripts/generate-site.mjs')], { stdio: 'inherit' });
const BUILD_DIR = join(ROOT, '.build');
const DIST = join(ROOT, 'dist');
const SITE = join(ROOT, 'site');
const MANIFEST = join(ROOT, 'games.json');
/** One player shell for every nes-rom game; per-game text comes from playerConfig. */
const SHARED_PLAYER = join(ROOT, 'games/_nes-player');

/** SWA Free plan app limit, in bytes. Leave a little slack for platform metadata. */
const SWA_FREE_LIMIT_BYTES = 250 * 1024 * 1024;

type Game = {
  slug: string;
  title: string;
  blurb: string;
  /** `vite` (default): clone, install, build. `static`: clone and copy files, no build.
   *  `nes-rom`: committed ROM + jsnes player, nothing is cloned. */
  kind?: 'vite' | 'static' | 'nes-rom' | 'godot-prebuilt';
  /** godot-prebuilt kind: committed Godot web export dir, verified against `provenance`. */
  webDir?: string;
  /** godot-prebuilt kind: fingerprint of the export's start script, once it has been checked
   *  to do the same from a file (see page-scripts.mjs). */
  startScript?: string;
  /** godot-prebuilt: hub directory of licence notices shipped beside the export. */
  notices?: string;
  /** godot-prebuilt: hub script loaded after the engine, before the start script. */
  pageAdapter?: string;
  repo: string;
  ref: string;
  workdir: string;
  install?: string | null;
  build?: string | null;
  baseEnv?: string | null;
  output: string;
  /** static kind: paths (relative to workdir) copied into dist/<slug>/. Default: everything. */
  include?: string[];
  /** nes-rom kind: committed ROM, its provenance and the per-game player config. */
  rom?: string;
  provenance?: string;
  playerConfig?: string;
  /** Third-party games (owners outside `ianlintner`) must pin the reviewed
   *  commit here. The builder checks out exactly this commit — never the branch
   *  tip — so an upstream push can neither publish unreviewed code nor break
   *  the build for the rest of the arcade. */
  /** Optional hub-only stylesheet: fixes compact cabinet frames without editing the game source. */
  cabinetCss?: string;
  buildSha?: string;
  submodules?: boolean;
  env?: Record<string, string>;
};

type Manifest = { featured: string; games: Game[] };

function run(cmd: string, args: string[], cwd: string, env: Record<string, string> = {}) {
  const display = [cmd, ...args].join(' ');
  console.log(`\n$ (${cwd}) ${display}`);
  const result = spawnSync(cmd, args, {
    cwd,
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  if (result.error) throw new Error(`${display}: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${display} exited with status ${result.status}`);
}

function dirSizeBytes(path: string): number {
  let total = 0;
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const full = join(path, entry.name);
    if (entry.isDirectory()) total += dirSizeBytes(full);
    else if (entry.isFile()) total += statSync(full).size;
    else if (entry.isSymbolicLink()) total += statSync(full).size;
  }
  return total;
}

function formatBytes(n: number): string {
  return `${(n / 1024 / 1024).toFixed(1)} MiB (${n} bytes)`;
}

function git(args: string[], cwd: string, env: Record<string, string> = {}): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

/** Git without a persisted credential: only ever used for third-party repos. */
const NO_AUTH_ENV = {
  GIT_TERMINAL_PROMPT: '0',
  GIT_ASKPASS: '',
  GIT_CONFIG_COUNT: '1',
  GIT_CONFIG_KEY_0: 'credential.helper',
  GIT_CONFIG_VALUE_0: '',
};

/**
 * Fetch exactly the reviewed `buildSha` of a third-party repo and check it out
 * detached. The manifest `ref` names the branch the reviewed commit lives on;
 * its tip is never checked out. A bare-SHA fetch is tried first (git ≥ 2.28,
 * github.com) and the branch is fetched as a fallback for servers that refuse
 * it — either way the caller's pin check decides whether the tree is ours.
 */
function checkoutPinned(game: Game, target: string, url: string): void {
  const sha = game.buildSha!;
  const ref = game.ref;
  const fresh = !existsSync(join(target, '.git'));
  if (fresh) {
    rmSync(target, { recursive: true, force: true });
    console.log(`↓ Cloning ${game.repo} for pinned commit ${sha.slice(0, 12)} (${ref})`);
    mkdirSync(target, { recursive: true });
    run('git', ['init', '--quiet'], target, NO_AUTH_ENV);
    run('git', ['remote', 'add', 'origin', url], target, NO_AUTH_ENV);
  } else {
    console.log(`↻ Reusing .build/${game.slug}; fetching pinned ${sha.slice(0, 12)} (${ref})`);
  }
  let fetchedDirect = false;
  try {
    run('git', ['fetch', '--depth', '1', '--no-tags', 'origin', sha], target, NO_AUTH_ENV);
    fetchedDirect = true;
  } catch {
    // The pin may not be advertised directly; fall through to the branch.
  }
  if (!fetchedDirect) {
    // A depth-one branch fetch only contains the tip: on a fresh checkout it
    // cannot recover an older pin. Fetch the full branch history instead so
    // the reviewed commit is reachable even when the server refuses a
    // bare-SHA fetch.
    try {
      run('git', ['fetch', '--unshallow', '--no-tags', 'origin', ref], target, NO_AUTH_ENV);
    } catch {
      // Already a complete clone: a normal fetch keeps the branch up to date.
      run('git', ['fetch', '--no-tags', 'origin', ref], target, NO_AUTH_ENV);
    }
  }
  try {
    run('git', ['checkout', '--quiet', '--force', '--detach', sha], target, NO_AUTH_ENV);
  } catch {
    // Last resort: ask the server for the pin by full SHA with unlimited
    // depth, then check the pin again. Fail explicitly if it is still absent.
    try {
      run('git', ['fetch', '--no-tags', 'origin', sha], target, NO_AUTH_ENV);
      run('git', ['checkout', '--quiet', '--force', '--detach', sha], target, NO_AUTH_ENV);
    } catch {
      throw new Error(
        `${game.slug}: reviewed pin ${sha} is not available from ${ref} in ${game.repo}; ` +
          `update ref or buildSha in games.json after review.`,
      );
    }
  }
}

/**
 * Check out the source repo.
 *
 * Hub-owned games (ianlintner/*): track the manifest ref tip exactly as before.
 *
 * Third-party games: `ref` is only the branch the reviewed commit lives on.
 * The build fetches and checks out `buildSha` itself — never the tip — so an
 * ordinary upstream push can neither publish unreviewed code nor block a
 * deploy of the rest of the arcade. Git commands that read from a third-party
 * remote carry no credential helper, and no submodule is initialised until the
 * checkout has been proven to be the reviewed pin.
 */
function prepareSource(game: Game): string {
  const target = join(BUILD_DIR, game.slug);
  const url = `https://github.com/${game.repo}.git`;
  mkdirSync(BUILD_DIR, { recursive: true });
  const thirdParty = isThirdParty(game);

  if (game.buildSha) {
    if (!isBranchRef(game.ref)) {
      throw new Error(
        `${game.slug}: a pinned game needs a branch name in ref; '${game.ref}' is not one`,
      );
    }
    checkoutPinned(game, target, url);
  } else if (existsSync(join(target, '.git'))) {
    console.log(`↻ Reusing .build/${game.slug}; fetching ${game.ref}`);
    run('git', ['fetch', '--depth', '1', 'origin', game.ref], target);
    run('git', ['checkout', '--force', 'FETCH_HEAD'], target);
  } else {
    rmSync(target, { recursive: true, force: true });
    console.log(`↓ Shallow-cloning ${game.repo}@${game.ref}`);
    run('git', ['clone', '--depth', '1', '--branch', game.ref, url, target], ROOT);
  }

  const sha = git(['rev-parse', 'HEAD'], target);
  // Verified for every source before any submodule or install command can run
  // against the tree (assertBuildSha throws on a mismatch).
  assertBuildSha(game.slug, sha, game.buildSha);
  if (game.submodules) {
    const args = ['submodule', 'update', '--init', '--recursive', '--depth', '1', '--force'];
    if (thirdParty) run('git', args, target, NO_AUTH_ENV);
    else run('git', args, target);
  }
  return sha;
}

/**
 * Ship a hub-only compatibility stylesheet with the game bundle. It is
 * linked from the game's index.html. The compact marker lets the same
 * stylesheet distinguish a short touch cabinet from a direct page.
 * Only declared, reviewed files from this repository are copied.
 */
function shipCabinetCss(game: Game, dest: string): void {
  if (!game.cabinetCss) return;
  const source = resolve(ROOT, game.cabinetCss);
  if (!source.startsWith(ROOT + '/') || !existsSync(source)) {
    throw new Error(`${game.slug}: cabinetCss '${game.cabinetCss}' is missing or outside the hub`);
  }
  const name = `chg-${game.slug}-cabinet.css`;
  cpSync(source, join(dest, name));
  const html = join(dest, 'index.html');
  const markup = readFileSync(html, 'utf8');
  const link = `<link rel="stylesheet" href="./${name}">`;
  if (!markup.includes(link)) {
    if (!markup.includes('</head>')) {
      throw new Error(`${game.slug}: index.html has no </head> for the cabinet stylesheet`);
    }
    writeFileSync(html, markup.replace('</head>', `  ${link}\n  </head>`));
  }
  console.log(`🖥 ${game.slug}: shipped ${game.cabinetCss} as ${name}`);
}

/** The game's policy runs files of this site only, no script inside the page: see page-scripts.mjs. */
function shipPageScripts(game: Game, dest: string): void {
  const html = join(dest, 'index.html');
  const { page, files } = moveInlineScripts(readFileSync(html, 'utf8'), game.startScript);
  for (const [name, code] of files) writeFileSync(join(dest, name), code);
  writeFileSync(html, page);
}

/**
 * Hub files that travel with a prebuilt export, which stays byte for byte as
 * provenance records it: licence notices, and a script adapting the page.
 */
function shipHubFiles(game: Game, dest: string): void {
  const inHub = (path: string) => {
    const source = resolve(ROOT, path);
    if (!source.startsWith(ROOT + '/') || !existsSync(source)) {
      throw new Error(`${game.slug}: '${path}' is missing or outside the hub`);
    }
    return source;
  };
  if (game.notices) {
    const dir = inHub(game.notices);
    for (const name of readdirSync(dir)) {
      if (existsSync(join(dest, name))) throw new Error(`${game.slug}: notice '${name}' would replace a game file`);
      cpSync(join(dir, name), join(dest, name));
    }
  }
  if (game.pageAdapter) {
    cpSync(inHub(game.pageAdapter), join(dest, 'chg-adapter.js'));
    const html = join(dest, 'index.html');
    const markup = readFileSync(html, 'utf8');
    const engine = '<script src="index.js"></script>';
    if (!markup.includes(engine)) throw new Error(`${game.slug}: index.html has no engine script tag`);
    writeFileSync(html, markup.replace(engine, `${engine}\n<script src="chg-adapter.js"></script>`));
  }
}

/** A link to the game shows its picture and name: see share-tags.mjs. */
function shipShareTags(game: Game, dest: string): void {
  const html = join(dest, 'index.html');
  writeFileSync(html, addShareTags(readFileSync(html, 'utf8'), game));
}

/** Copy a prebuilt/static tree into dist/<slug>/ and return its size. */
function finishStatic(game: Game, copy: (dest: string) => void): number {
  const dest = join(DIST, game.slug);
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  copy(dest);
  shipCabinetCss(game, dest);
  if (!existsSync(join(dest, 'index.html'))) {
    throw new Error(`${game.slug} produced no index.html in dist/${game.slug}/`);
  }
  shipShareTags(game, dest);
  const bytes = dirSizeBytes(dest);
  console.log(`✓ ${game.slug}: ${formatBytes(bytes)} → dist/${game.slug}/`);
  return bytes;
}

/** Static game: no install/build step; copy the declared files from the clone. */
function copyStaticGame(game: Game): number {
  const root = join(BUILD_DIR, game.slug, game.workdir);
  const licenseRoot = join(BUILD_DIR, game.slug);
  return finishStatic(game, (dest) => {
    for (const rel of game.include ?? ['.']) {
      const from = resolve(root, rel);
      if (!from.startsWith(resolve(root))) throw new Error(`${game.slug}: include escapes workdir: ${rel}`);
      if (!existsSync(from)) throw new Error(`${game.slug}: include path missing: ${rel}`);
      cpSync(from, join(dest, rel === '.' ? '' : rel), { recursive: true });
    }
    // Static games copy selected files, which can omit the source LICENSE just
    // as a Vite build does. Ship the reviewed notice for every cloned source.
    if (isThirdParty(game)) shipLicenseNotice(game.slug, licenseRoot, dest);
  });
}

/**
 * NES homebrew: the ROM is committed to this repo (the source repo is private and
 * must never be cloned from CI). Verify it against PROVENANCE.json, then assemble
 * dist/<slug>/ from the shared player, the per-game config, the ROM and the jsnes build.
 */
function buildNesRom(game: Game): { bytes: number; sha: string } {
  if (!game.rom || !game.provenance || !game.playerConfig) {
    throw new Error(`${game.slug}: nes-rom games need rom, provenance and playerConfig`);
  }
  const romPath = join(ROOT, game.rom);
  const provPath = join(ROOT, game.provenance);
  const configPath = join(ROOT, game.playerConfig);
  const prov = JSON.parse(readFileSync(provPath, 'utf8')) as { sha256: string; sourceCommit: string; bytes: number };
  const config = JSON.parse(readFileSync(configPath, 'utf8')) as {
    slug: string; title: string; rom: string; credits?: string; legend?: string[][];
  };
  if (config.slug !== game.slug) {
    throw new Error(`${game.slug}: ${game.playerConfig} has slug ${config.slug}`);
  }
  if (!config.title || !config.credits || !Array.isArray(config.legend) || config.legend.length === 0) {
    throw new Error(`${game.slug}: ${game.playerConfig} needs title, credits and legend`);
  }
  if (config.rom !== basename(game.rom)) {
    throw new Error(`${game.slug}: playerConfig rom '${config.rom}' != manifest rom '${basename(game.rom)}'`);
  }
  const rom = readFileSync(romPath);
  const actual = createHash('sha256').update(rom).digest('hex');
  if (actual !== prov.sha256 || rom.length !== prov.bytes) {
    throw new Error(
      `${game.slug}: ${game.rom} does not match ${game.provenance} (sha256 ${actual}, ${rom.length} bytes). ` +
        `Update both together through a PR.`,
    );
  }
  const jsnesDir = join(ROOT, 'node_modules/jsnes');
  const bytes = finishStatic(game, (dest) => {
    // All NES games share one player; config.js supplies the per-game strings.
    cpSync(SHARED_PLAYER, dest, { recursive: true });
    writeFileSync(join(dest, 'config.js'), 'window.__NES_PLAYER_CONFIG = ' + JSON.stringify(config, null, 2) + ';\n');
    cpSync(romPath, join(dest, config.rom));
    cpSync(provPath, join(dest, 'PROVENANCE.json'));
    cpSync(join(jsnesDir, 'dist/jsnes.min.js'), join(dest, 'jsnes.min.js'));
    cpSync(join(jsnesDir, 'LICENSE'), join(dest, 'LICENSE-jsnes.txt'));
  });
  return { bytes, sha: prov.sourceCommit };
}

/**
 * Godot web game: the exported bundle (index.html/js/wasm/pck) is committed under
 * games/<slug>/web/ because the source repo is private and never cloned from CI.
 * Every file must match PROVENANCE.json exactly, and nothing extra may be present.
 */
function buildGodotPrebuilt(game: Game): { bytes: number; sha: string } {
  if (!game.webDir || !game.provenance) {
    throw new Error(`${game.slug}: godot-prebuilt games need webDir and provenance`);
  }
  const webPath = join(ROOT, game.webDir);
  const prov = JSON.parse(readFileSync(join(ROOT, game.provenance), 'utf8')) as {
    sourceCommit: string;
    files: { name: string; bytes: number; sha256: string }[];
  };
  const listed = new Set(prov.files.map((f) => f.name));
  for (const name of readdirSync(webPath)) {
    if (!listed.has(name)) throw new Error(`${game.slug}: ${game.webDir}/${name} is not listed in ${game.provenance}`);
  }
  for (const f of prov.files) {
    const p = join(webPath, f.name);
    if (!existsSync(p)) throw new Error(`${game.slug}: ${game.webDir}/${f.name} is missing`);
    const buf = readFileSync(p);
    const actual = createHash('sha256').update(buf).digest('hex');
    if (actual !== f.sha256 || buf.length !== f.bytes) {
      throw new Error(
        `${game.slug}: ${game.webDir}/${f.name} does not match ${game.provenance} (sha256 ${actual}). ` +
          `Re-run scripts/godot-provenance.mjs together with the export.`,
      );
    }
  }
  const bytes = finishStatic(game, (dest) => {
    cpSync(webPath, dest, { recursive: true });
    shipPageScripts(game, dest);
    shipHubFiles(game, dest);
  });
  return { bytes, sha: prov.sourceCommit };
}

function buildGame(game: Game): number {
  const repoRoot = join(BUILD_DIR, game.slug);
  const workdir = join(repoRoot, game.workdir);
  const base = `/${game.slug}/`;

  if (!game.install || !game.build) throw new Error(`${game.slug}: vite games need install and build`);
  const [installCmd, ...installArgs] = game.install.split(' ');
  run(installCmd, installArgs, workdir);

  // Override Vite's configured `base` on the command line. All four games use
  // Vite, whose CLI --base takes precedence over vite.config.ts, so no game
  // source needs editing. Nyan Noodle additionally honours VITE_BASE in its
  // config; set both belt-and-braces.
  const env: Record<string, string> = { ...(game.env ?? {}) };
  if (game.baseEnv) env[game.baseEnv] = base;
  const buildArgs = game.build.split(' ');
  run(buildArgs[0], [...buildArgs.slice(1), '--', '--base=' + base], workdir, env);

  const outDir = join(repoRoot, game.output);
  if (!existsSync(join(outDir, 'index.html'))) {
    throw new Error(`Build for ${game.slug} produced no index.html in ${outDir}`);
  }

  const dest = join(DIST, game.slug);
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  cpSync(outDir, dest, { recursive: true });

  // A Vite build emits only what the bundler produced and drops the source
  // repo's LICENSE. Third-party games are redistributed from this hub, and MIT
  // requires the copyright and permission notices to accompany copies: ship the
  // upstream LICENSE verbatim next to the bundle, and fail if there is none.
  if (isThirdParty(game)) {
    shipLicenseNotice(game.slug, repoRoot, dest);
  }

  // Short touch cabinets need a few opt-in overrides that the upstream build
  // cannot carry (see patches/*.css). The file is reviewed here and linked
  // only into this game's bundle.
  shipCabinetCss(game, dest);
  shipShareTags(game, dest);

  const bytes = dirSizeBytes(dest);
  console.log(`✓ ${game.slug}: ${formatBytes(bytes)} → dist/${game.slug}/`);
  return bytes;
}

function main() {
  const only = process.argv.slice(2);
  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8')) as Manifest;
  const games = only.length
    ? manifest.games.filter((g) => only.includes(g.slug))
    : manifest.games;
  if (games.length === 0) throw new Error(`No games matched: ${only.join(', ')}`);

  // Trust policy first — before any clone, fetch, install or build runs. The
  // owner allowlist and the mandatory commit pin are enforced by the builder
  // itself, not only by the manifest test gate (standalone builds have none).
  for (const game of games) assertTrustPolicy(game);

  // Start from a clean dist so a failed game can never leave a half site.
  rmSync(DIST, { recursive: true, force: true });
  mkdirSync(DIST, { recursive: true });

  // Static site assets (index, CSS, thumbnails, favicon, 404).
  cpSync(SITE, DIST, { recursive: true });
  cpSync(join(ROOT, 'staticwebapp.config.json'), join(DIST, 'staticwebapp.config.json'));

  const versions: Record<string, { sha: string; builtAt: string; title: string }> = {};
  let total = dirSizeBytes(DIST);

  for (const game of games) {
    console.log(`\n════════ ${game.title} (${game.slug}) ════════`);
    let sha: string;
    if (game.kind === 'nes-rom') {
      const built = buildNesRom(game);
      sha = built.sha;
      total += built.bytes;
    } else if (game.kind === 'godot-prebuilt') {
      const built = buildGodotPrebuilt(game);
      sha = built.sha;
      total += built.bytes;
    } else if (game.kind === 'static') {
      sha = prepareSource(game);
      total += copyStaticGame(game);
    } else {
      sha = prepareSource(game);
      total += buildGame(game);
    }
    versions[game.slug] = { sha, builtAt: new Date().toISOString(), title: game.title };
  }

  writeFileSync(join(DIST, 'versions.json'), JSON.stringify(versions, null, 2) + '\n');

  const finalSize = dirSizeBytes(DIST);
  const skipSwaLimit = process.env.SKIP_SWA_LIMIT_CHECK === '1';
  console.log(
    `\nTotal dist size: ${formatBytes(finalSize)}` +
      (skipSwaLimit ? ' (SWA 250 MiB limit check skipped)' : ` (limit ${formatBytes(SWA_FREE_LIMIT_BYTES)})`),
  );
  if (!skipSwaLimit && finalSize > SWA_FREE_LIMIT_BYTES) {
    throw new Error(
      `Bundle is ${formatBytes(finalSize)} which exceeds the SWA Free 250 MiB app limit. ` +
        `Trim game assets (public/ directories) before deploying, or set SKIP_SWA_LIMIT_CHECK=1 when deploying to Cloudflare R2 only.`,
    );
  }

  console.log(`\n✅ Built ${games.length} game(s) into ${DIST}`);
}

try {
  main();
} catch (err) {
  console.error('\n❌ BUILD FAILED:', err instanceof Error ? err.message : err);
  process.exit(1);
}
