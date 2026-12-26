#!/usr/bin/env node
/**
 * Render site/index.html and site/cabinet/games-meta.json from games.json.
 * The committed files are generated artifacts so the hub stays a zero-dependency
 * static site; run this after editing games.json (or `npm run generate:site`).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { games, featured } = JSON.parse(readFileSync(join(ROOT, 'games.json'), 'utf8'));

/** Per-cabinet T-molding neon accent colors (aligned with DESIGN.md). */
const ACCENTS = {
  'nyan-noodle': '#FF2A85',
  'monster-league-arcade': '#39FF88',
  'space-tycoon': '#00E5FF',
  'primordial-swamp': '#FFC83D',
  'astrolog': '#B56BFF',
  'cat-herding': '#FF4D4D',
  '8bitspace': '#9D4EFF',
  'guild-and-greed': '#FFB020',
  'shark-city-showdown': '#00E5FF',
  'void-relic': '#D08741',
};

/**
 * Exact CRT glass screen bounding box (% of the 420x752 cropped front-elevation
 * cabinet artwork in site/cabinets/<slug>.webp) so the live game iframe and floor
 * preview sit directly inside each cabinet's CRT screen bezel.
 */
const DEFAULT_SCREEN = { left: 22.5, top: 30.5, width: 55.0, height: 22.0 };
const SCREEN_RECTS = {
  'nyan-noodle':           { left: 22.1, top: 31.4, width: 55.8, height: 21.8 },
  'monster-league-arcade': { left: 23.5, top: 32.2, width: 53.0, height: 21.8 },
  'space-tycoon':          { left: 22.1, top: 30.4, width: 55.8, height: 24.0 },
  'primordial-swamp':      { left: 23.5, top: 28.4, width: 53.0, height: 21.8 },
  'astrolog':              { left: 20.7, top: 26.2, width: 58.6, height: 24.0 },
  'cat-herding':           { left: 25.4, top: 30.6, width: 49.2, height: 20.8 },
  '8bitspace':             { left: 25.4, top: 30.6, width: 49.2, height: 20.8 },
  'guild-and-greed':       { left: 26.4, top: 29.2, width: 47.2, height: 21.2 },
  // Derived from the 8bitspace cabinet frame (same CRT position).
  'shark-city-showdown':   { left: 25.4, top: 30.6, width: 49.2, height: 20.8 },
  // Void Relic has its own cabinet artwork: the CRT bezel lines in
  // site/cabinets/void-relic.webp are measured at cols 67–68 / 351–352 and rows
  // 169–170 / 384–387 (420x752), so its glass is x 69–351, y 171–384
  // (16.43% left, 22.74% top, 67.14% wide, 28.32% tall). The Play view shows
  // the game at 16:9 letterboxed inside the glass; the floor card's preview
  // uses the glass itself.
  'void-relic':            { left: 16.43, top: 22.74, width: 67.14, height: 28.32 },
};

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const cabinetArtFor = (slug) => {
  const rel = `/cabinets/${slug}.webp`;
  return existsSync(join(ROOT, 'site', rel)) ? rel : null;
};

const accentFor = (g) => g.accent ?? ACCENTS[g.slug] ?? '#00E5FF';
const screenFor = (g) => g.screenRect ?? SCREEN_RECTS[g.slug] ?? DEFAULT_SCREEN;

const card = (g, idx) => {
  const accent = accentFor(g);
  const screen = screenFor(g);
  const cabArt = cabinetArtFor(g.slug);
  const cabNum = String(idx + 1).padStart(2, '0');
  const cabinetHref = `/cabinet/?game=${encodeURIComponent(g.slug)}`;
  const isFeatured = g.slug === featured;
  const styleVars = `--cab-accent: ${accent}; --scr-l: ${screen.left}%; --scr-t: ${screen.top}%; --scr-w: ${screen.width}%; --scr-h: ${screen.height}%;`;

  return `
      <article class="card${isFeatured ? ' is-featured' : ''}" data-slug="${esc(g.slug)}" style="${esc(styleVars)}">
        <header class="cabinet-marquee">
          <span class="marquee-bulbs" aria-hidden="true"></span>
          <div class="marquee-top">
            <span class="cab-unit">CAB-${cabNum}</span>
            <div class="marquee-badges">
              ${isFeatured ? '<span class="badge">★ Featured</span>' : ''}
              ${g.label ? `<span class="badge badge-label">${esc(g.label)}</span>` : ''}
            </div>
          </div>
          <h3><a href="${esc(cabinetHref)}">${esc(g.title)}</a></h3>
        </header>

        <div class="cabinet-stage">
          <div class="cabinet-rig">
            ${cabArt ? `<img class="cabinet-art" src="${esc(cabArt)}" alt="${esc(g.title)} custom 80s upright arcade cabinet" width="420" height="752" decoding="async">` : ''}
            <a class="thumb" href="${esc(cabinetHref)}" aria-label="Play ${esc(g.title)} on its Arcade Cabinet">
              <img src="${esc(g.thumbnail)}" alt="${esc(g.title)} screenshot" width="640" height="360" decoding="async">
              <span class="crt-sheen" aria-hidden="true"></span>
              <span class="crt-prompt" aria-hidden="true">PLAY CAB</span>
            </a>
          </div>
        </div>

        <div class="card-body">
          <p>${esc(g.blurb)}</p>
          <ul class="tags">${g.tags.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
          <div class="actions">
            <a class="cabinet-play" href="${esc(cabinetHref)}">🕹 Cabinet</a>
            <a class="play" href="/${esc(g.slug)}/">▶ Play</a>
            ${g.private ? '' : `<a class="source" href="https://github.com/${esc(g.repo)}" rel="noopener noreferrer">Source ↗</a>`}
          </div>
        </div>
      </article>`;
};

const featuredGame = games.find((g) => g.slug === featured) ?? games[0];
const nesCount = games.filter((g) => g.kind === 'nes-rom').length;

const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Cat Herding Games — 80s Blacklight Arcade</title>
  <meta name="description" content="Step into Cat Herding Games — an 80s blacklight retro arcade hosting ${games.map((g) => esc(g.title)).join(', ')} right in your browser.">
  <meta name="theme-color" content="#07060F">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <div class="uv-ceiling" aria-hidden="true"></div>

  <header class="masthead">
    <div class="neon-sign">
      <div class="cat-emblem" aria-hidden="true">
        <span class="cat-glyph">🐈‍⬛</span>
      </div>
      <div class="sign-copy">
        <p class="eyebrow">BLACKLIGHT ARCADE HALL • EST. 198X</p>
        <h1>Cat Herding Games</h1>
        <p class="tagline">${games.length} custom cabinets. ${nesCount ? `${nesCount} real NES ROM${nesCount === 1 ? '' : 's'}. ` : ''}Zero quarters required.</p>
      </div>
      <div class="arcade-hud" aria-label="Arcade status">
        <div class="hud-pill hud-credits"><span class="led-dot" aria-hidden="true"></span>FREE PLAY • 99 CR</div>
        <div class="hud-pill hud-cabs">${games.length} CABS ONLINE</div>
      </div>
    </div>
  </header>

  <main>
    <section class="featured-strip" aria-label="Featured arcade cabinet">
      <div class="featured-copy">
        <span class="featured-kicker">★ CABINET OF THE NIGHT</span>
        <p>Step up to <strong>${esc(featuredGame.title)}</strong> — hot on the floor right now.</p>
      </div>
      <div class="featured-actions">
        <a class="cabinet-play" href="/cabinet/?game=${encodeURIComponent(featuredGame.slug)}">🕹 Step Up to Cabinet →</a>
        <a class="featured-direct" href="/${esc(featuredGame.slug)}/">Direct Play ↗</a>
      </div>
    </section>

    <div class="floor-heading">
      <h2>THE ARCADE FLOOR</h2>
      <p class="floor-sub">Click any cabinet screen to play right on its CRT, or launch direct fullscreen.</p>
    </div>

    <div class="grid">${games.map(card).join('')}
    </div>

    <section class="about">
      <h2>ABOUT THE ARCADE</h2>
      <p>Every cabinet on this floor lives in its own repository—web builds and real 6502 NES homebrew ROMs running live in-browser via <code>jsnes</code>. One dark blacklight Azure Static Web App brings the whole hall together, tuned for both desktop cabinets and mobile thumb play.</p>
      <p class="about-links">
        <a href="/manuals/">NES instruction manuals</a>
        <span aria-hidden="true">·</span>
        <a href="/versions.json">Build versions</a>
        <span aria-hidden="true">·</span>
        <a href="https://github.com/ianlintner/cat-herding-games" rel="noopener noreferrer">Hub source ↗</a>
      </p>
    </section>
  </main>

  <footer>
    <p>INSERT COIN TO CONTINUE · MADE FOR THE CATS BY <a href="https://github.com/ianlintner" rel="noopener noreferrer">IAN</a> · MIT LICENSED</p>
  </footer>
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
    tags: g.tags,
    private: Boolean(g.private),
    repo: g.private ? null : g.repo,
    thumbnail: g.thumbnail,
    cabinetArt: cabinetArtFor(g.slug),
    accent: accentFor(g),
    screenRect: screenFor(g),
    // Page-style games that need a compact title on short touch screens (see
    // site/cabinet/cabinet.js installCompactStyle) declare it in games.json.
    compact: Boolean(g.compact),
    // On-screen controller layout for touch screens (see site/cabinet/pad.js).
    // nes-rom games default to the NES preset; null means tap-the-screen.
    controls: g.controls ?? (g.kind === 'nes-rom' ? { preset: 'nes' } : null),
    number: String(idx + 1).padStart(2, '0'),
  })),
};

mkdirSync(join(ROOT, 'site', 'cabinet'), { recursive: true });
writeFileSync(join(ROOT, 'site/index.html'), html);
writeFileSync(join(ROOT, 'site/cabinet/games-meta.json'), JSON.stringify(cabinetMeta, null, 2) + '\n');
console.log(`wrote site/index.html and site/cabinet/games-meta.json (${games.length} games, featured ${featured})`);
