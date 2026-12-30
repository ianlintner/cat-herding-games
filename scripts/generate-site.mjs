#!/usr/bin/env node
/**
 * Render the static pages from games.json: site/index.html, one cabinet page
 * per game (site/cabinet/<slug>/index.html, from the shell in
 * site/cabinet/index.html) and site/cabinet/games-meta.json. The committed
 * files are generated artifacts so the hub stays a zero-dependency static site;
 * run this after editing games.json (or `npm run generate:site`).
 *
 * `node scripts/generate-site.mjs <dir>` writes to another folder; the unit
 * tests use that to check that the committed pages match this script.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { SITE_URL, esc, gameShare, shareTags } from './share-tags.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = join(ROOT, 'site');
const OUT = process.argv[2] ? resolve(process.argv[2]) : SITE;
const { games, featured } = JSON.parse(readFileSync(join(ROOT, 'games.json'), 'utf8'));

/** Per-cabinet T-molding neon accent colors (aligned with DESIGN.md). */
const ACCENTS = {
  'nyan-noodle': '#FF2A85',
  'monster-league-arcade': '#39FF88',
  'space-tycoon': '#00E5FF',
  'primordial-swamp': '#FFC83D',
  astrolog: '#B56BFF',
  'cat-herding': '#FF4D4D',
  '8bitspace': '#9D4EFF',
  'guild-and-greed': '#FFB020',
  'shark-city-showdown': '#00E5FF',
  'gnome-rangers': '#C08A2E',
  'void-relic': '#D08741',
  pawfall: '#5FF5C2',
};

/**
 * Exact CRT glass screen bounding box (% of the front-elevation cabinet artwork
 * in site/cabinets/<slug>.webp, 420x752 or the same shape at twice the size) so
 * the live game iframe sits directly inside each cabinet's CRT screen bezel.
 */
const DEFAULT_SCREEN = { left: 22.5, top: 30.5, width: 55.0, height: 22.0 };
const SCREEN_RECTS = {
  'nyan-noodle':           { left: 22.1, top: 31.4, width: 55.8, height: 21.8 },
  'monster-league-arcade': { left: 23.5, top: 32.2, width: 53.0, height: 21.8 },
  'space-tycoon':          { left: 22.1, top: 30.4, width: 55.8, height: 24.0 },
  'primordial-swamp':      { left: 23.5, top: 28.4, width: 53.0, height: 21.8 },
  astrolog:                { left: 20.7, top: 26.2, width: 58.6, height: 24.0 },
  'cat-herding':           { left: 25.4, top: 30.6, width: 49.2, height: 20.8 },
  '8bitspace':             { left: 24.2, top: 27.8, width: 51.2, height: 21.4 },
  'guild-and-greed':       { left: 26.4, top: 29.2, width: 47.2, height: 21.2 },
  'shark-city-showdown':   { left: 22.8, top: 28.2, width: 54.2, height: 22.6 },
  // Gnome Rangers: glass spans (50, 168) to (370, 348) on a 420 × 752 front.
  'gnome-rangers':         { left: 11.90, top: 22.34, width: 76.19, height: 23.94 },
  pawfall:                 { left: 23.3, top: 28.0, width: 53.4, height: 21.0 },
  // Void Relic's CRT bezel lines are measured at cols 67–68 / 351–352 and rows
  // 169–170 / 384–387 (420x752), so its glass is x 69–351, y 171–384.
  'void-relic':            { left: 16.43, top: 22.74, width: 67.14, height: 28.32 },
};

/** The filter buttons. Every game carries at least one of these in games.json. */
const FILTERS = ['NES', 'Action', 'Strategy', 'Cozy'];

const SITE_TITLE = 'Cat Herding Games — 80s Blacklight Arcade';
const SITE_DESCRIPTION = `${games.length} free arcade games in your browser: real NES homebrew, strategy, action and cozy cat games. Zero quarters required.`;

const fileFor = (g, folder, ext) => (existsSync(join(SITE, folder, `${g.slug}.${ext}`)) ? `/${folder}/${g.slug}.${ext}` : null);
const accentFor = (g) => g.accent ?? ACCENTS[g.slug] ?? '#00E5FF';
const screenFor = (g) => g.screenRect ?? SCREEN_RECTS[g.slug] ?? DEFAULT_SCREEN;
const cabinetHref = (g) => `/cabinet/${g.slug}/`;
const hasManual = (g) => existsSync(join(SITE, 'manuals', g.slug));

/**
 * One cabinet on the floor, from top to bottom like the real thing: the lit
 * marquee sign with the game's name, the screen, and the control deck.
 */
const card = (g, idx) => {
  const isFeatured = g.slug === featured;
  const sign = fileFor(g, 'signs', 'webp');
  const clip = fileFor(g, 'clips', 'webm');
  const early = idx < 3;
  const links = [
    hasManual(g) ? `<a class="manual" href="/manuals/#/${esc(g.slug)}/0">Manual</a>` : '',
    g.private ? '' : `<a class="source" href="https://github.com/${esc(g.repo)}" rel="noopener noreferrer">Source ↗</a>`,
  ].join('');

  return `
      <article class="card${isFeatured ? ' is-featured' : ''}" data-slug="${esc(g.slug)}" data-filters="${esc((g.filters ?? []).join('|'))}" style="--cab-accent: ${esc(accentFor(g))}">
        <h3 class="sign"><a href="${esc(cabinetHref(g))}">${
          sign
            ? `<img src="${sign}" alt="${esc(g.title)}" width="1040" height="200" decoding="async"${early ? '' : ' loading="lazy"'}>`
            : esc(g.title)
        }</a></h3>
        <a class="screen" href="/${esc(g.slug)}/" tabindex="-1" aria-hidden="true"${clip ? ` data-clip="${clip}"` : ''}>
          <img src="${esc(g.thumbnail)}" alt="" width="960" height="540" decoding="async"${isFeatured ? ' fetchpriority="high"' : ''}${early ? '' : ' loading="lazy"'}>
        </a>
        <div class="deck">${isFeatured ? '\n          <p class="badge">★ Featured tonight</p>' : ''}
          <p class="deck-line"><span class="genre">${esc(g.genre ?? g.label ?? '')}</span><span class="deck-links">${links}</span></p>
          <p class="card-summary">${esc(g.summary ?? g.blurb)}</p>${isFeatured ? `\n          <p class="card-blurb">${esc(g.blurb)}</p>` : ''}
          <div class="actions">
            <a class="play" href="/${esc(g.slug)}/" aria-label="Play ${esc(g.title)}">${ICON.play}Play</a>
            <a class="cabinet-play" href="${esc(cabinetHref(g))}" aria-label="Cabinet view: ${esc(g.title)} in its arcade machine">${ICON.stick}Cabinet view</a>
          </div>
        </div>
      </article>`;
};

/** Drawn icons, so the buttons look the same on every device. */
const ICON = {
  play: '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 1.6v12.8L14 8z"/></svg>',
  stick: '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="3.6" r="3"/><path d="M7 6.2h2V11h4.5v3.6h-11V11H7z"/></svg>',
};

const countOf = (filter) => games.filter((g) => g.filters?.includes(filter)).length;
const chip = (name, count, pressed) =>
  `<button class="filter-chip" type="button" data-filter="${esc(name)}" aria-pressed="${pressed}">${esc(name)} <span class="chip-count">${count}</span></button>`;
const nesCount = games.filter((g) => g.kind === 'nes-rom').length;

const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${SITE_TITLE}</title>
  <meta name="description" content="${esc(SITE_DESCRIPTION)}">
  <meta name="theme-color" content="#07060F">
  <link rel="canonical" href="${SITE_URL}/">
${shareTags({ title: SITE_TITLE, description: SITE_DESCRIPTION, path: '/', image: '/share/arcade.jpg' })}
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="preload" href="/fonts/orbitron.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/styles.css">
  <noscript><style>.filters { display: none; }</style></noscript>
</head>
<body>
  <div class="uv-ceiling" aria-hidden="true"></div>

  <header class="masthead">
    <img class="cat-emblem" src="/emblem.webp" alt="" width="192" height="192">
    <div class="sign-copy">
      <h1>Cat Herding Games</h1>
      <p class="tagline">${games.length} cabinets. <span class="roomy">${nesCount} real NES cartridges. </span>Zero quarters required.</p>
    </div>
    <div class="filters" role="group" aria-label="Filter games">
      ${[chip('All', games.length, true), ...FILTERS.map((f) => chip(f, countOf(f), false))].join('\n      ')}
    </div>
    <p class="filter-count for-ears" role="status"></p>
  </header>

  <main>
    <h2 class="for-ears">The arcade floor</h2>
    <div class="grid">${games.map(card).join('')}
    </div>

    <section class="about">
      <h2>About the arcade</h2>
      <p>Every cabinet on this floor lives in its own repository: web builds, and real 6502 NES homebrew running live in your browser via <code>jsnes</code>. On a phone, tap a game’s sign for cabinet view. Most games have touch controls. For Gnome Rangers, pair a controller first.</p>
      <p class="about-links">
        <a href="/manuals/">Game manuals</a>
        <a href="/versions.json">Build versions</a>
        <a href="https://github.com/ianlintner/cat-herding-games" rel="noopener noreferrer">Hub source ↗</a>
      </p>
    </section>
  </main>

  <footer>
    <p>Insert coin to continue · Made for the cats by <a href="https://github.com/ianlintner" rel="noopener noreferrer">Ian</a> · MIT licensed</p>
  </footer>
  <script src="/floor.js" type="module"></script>
</body>
</html>
`;

const cabinetMeta = {
  featured,
  games: games.map((g, idx) => ({
    slug: g.slug,
    title: g.title,
    blurb: g.blurb,
    kind: g.kind ?? 'vite',
    label: g.label ?? null,
    statusText: g.statusText ?? null,
    tags: g.tags,
    private: Boolean(g.private),
    repo: g.private ? null : g.repo,
    thumbnail: g.thumbnail,
    cabinetArt: fileFor(g, 'cabinets', 'webp'),
    accent: accentFor(g),
    screenRect: screenFor(g),
    // Page-style games that need a compact title on short touch screens.
    compact: Boolean(g.compact),
    controls: g.controls ?? (g.kind === 'nes-rom' ? { preset: 'nes' } : null),
    number: String(idx + 1).padStart(2, '0'),
  })),
};

/**
 * A cabinet page is the shared shell with this game's title and link preview.
 * cabinet.js reads the game from the address.
 */
const shell = readFileSync(join(SITE, 'cabinet', 'index.html'), 'utf8');
const cabinetPage = (g) => {
  const share = gameShare(g, cabinetHref(g));
  const head = `<title>${esc(share.title)}</title>
  <meta name="description" content="${esc(share.description)}">
  <link rel="canonical" href="${SITE_URL}${share.path}">
${shareTags(share)}`;
  const page = shell.replace(/<title>[^<]*<\/title>/, () => head);
  if (page === shell) throw new Error('site/cabinet/index.html has no <title> to replace');
  return page;
};

const write = (path, text) => {
  mkdirSync(dirname(join(OUT, path)), { recursive: true });
  writeFileSync(join(OUT, path), text);
};
write('index.html', html);
write('cabinet/games-meta.json', JSON.stringify(cabinetMeta, null, 2) + '\n');
for (const g of games) write(`cabinet/${g.slug}/index.html`, cabinetPage(g));

console.log(`wrote index.html, cabinet/games-meta.json and ${games.length} cabinet pages (featured ${featured})`);
