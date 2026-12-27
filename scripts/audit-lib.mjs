/**
 * Pure helpers for `scripts/audit-live.ts`. No browser, no filesystem, no
 * network access here so node:test can exercise the audit's decisions directly.
 */

export const DEFAULT_BASE = 'https://games.cat-herding.net';

/** Emulated viewports. Only phones are emulated: no real-device testing. */
export const VIEWPORTS = {
  desktop: { width: 1366, height: 768, isMobile: false, hasTouch: false },
  'phone-portrait': { width: 390, height: 844, isMobile: true, hasTouch: true },
  'phone-landscape': { width: 844, height: 390, isMobile: true, hasTouch: true },
};

/** Download budgets in bytes, seeded from the 2026-12-27 live audit. */
export const BYTE_BUDGETS = {
  'space-tycoon': 55 * 1024 * 1024, // ~50 MB of game + CDN audio on a cold load
  'shark-city-showdown': 66 * 1024 * 1024, // ~62 MB Godot export
};
export const DEFAULT_BYTE_BUDGET = 1024 * 1024; // everything else stays under 1 MB

/** The control a player presses first on each game's own page and in its cabinet. */
export const START_SELECTORS = {
  'nyan-noodle': 'canvas',
  'monster-league-arcade': '.gsn-setup__kick',
  'space-tycoon': '.game-frame__play:visible, .hero-play:visible, canvas:visible',
  'primordial-swamp': 'canvas',
  astrolog: '#welcome-start',
  'cat-herding': '#start',
  '8bitspace': '#start',
  pawfall: '#start',
  'guild-and-greed': '#start',
  'void-relic': '.begin-button.new-button',
  'shark-city-showdown': 'canvas#canvas',
};

/** A game's own modal must be dismissed before its start control is reachable. */
export const PRE_START_DISMISS = {
  'primordial-swamp:phone-portrait': '#ps-continue-portrait',
};

/** Canvas-drawn menus need coordinate presses at fractions of the canvas. */
export const CANVAS_CLICK_STEPS = {
  'space-tycoon': [[0.16, 0.84], [0.14, 0.85]], // New Game, then Launch
};

/**
 * Element-relative click positions for canvas-drawn menus. Playwright's
 * locator.click({ position }) resolves these against the element itself, so
 * they stay correct inside an iframe whose origin is not the page origin.
 */
export function canvasClickPositions(slug, canvasBox) {
  const steps = CANVAS_CLICK_STEPS[slug] ?? [];
  if (!canvasBox || canvasBox.width <= 0 || canvasBox.height <= 0) return [];
  return steps.map(([fx, fy]) => ({
    x: canvasBox.width * fx,
    y: canvasBox.height * fy,
  }));
}

export const AFTER_START_KEYS = {
  'space-tycoon': ['Enter'],
};

/** Some cabinets open a hub before the game: press these in order to start. */
export const HUB_START_STEPS = {
  'monster-league-arcade:cabinet': ["a.gsn-btn--cta[href*='football']"],
};

/** All controls required to get from the landing page into play. */
export function startSteps(slug, mode) {
  return [...(HUB_START_STEPS[`${slug}:${mode}`] ?? []), START_SELECTORS[slug] ?? 'canvas'];
}

/** Element whose on-screen area is the "game screen" for each presentation. */
export const SCREEN_SELECTORS = {
  direct: 'canvas#screen, canvas#gameCanvas, canvas#canvas, canvas',
  cabinet: '#crt-screen',
};

const KNOWN_FLAGS = new Set(['base', 'out', 'only', 'modes', 'viewports']);

/**
 * Parse the audit CLI. Unknown flags and missing values throw.
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  const opts = {
    base: DEFAULT_BASE,
    out: '.audit',
    only: [],
    modes: ['direct', 'cabinet'],
    viewports: Object.keys(VIEWPORTS),
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) throw new Error(`unexpected argument: ${arg}`);
    const flag = arg.slice(2);
    if (!KNOWN_FLAGS.has(flag)) throw new Error(`unknown flag: --${flag}`);
    const value = argv[++i];
    if (value === undefined || value.startsWith('--')) throw new Error(`--${flag} needs a value`);
    if (flag === 'base') {
      opts.base = value;
    } else if (flag === 'out') {
      // Results must stay inside the worktree: no absolute paths or traversal.
      if (value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value) || value.split(/[\\/]/).includes('..')) {
        throw new Error('--out must be a relative path inside the worktree');
      }
      opts.out = value;
    } else {
      const list = value.split(',').map((s) => s.trim()).filter(Boolean);
      if (!list.length) throw new Error(`--${flag} needs at least one value`);
      opts[flag] = list;
    }
  }
  for (const m of opts.modes) {
    if (!['direct', 'cabinet'].includes(m)) throw new Error(`unknown mode: ${m}`);
  }
  for (const v of opts.viewports) {
    if (!(v in VIEWPORTS)) throw new Error(`unknown viewport: ${v}`);
  }
  try {
    const url = new URL(opts.base);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('bad protocol');
  } catch {
    throw new Error(`--base must be an http(s) URL, got ${opts.base}`);
  }
  opts.base = opts.base.replace(/\/$/, '');
  return opts;
}

/** Byte budget for a slug (undefined slug uses the small-game default). */
export function byteBudget(slug) {
  return BYTE_BUDGETS[slug] ?? DEFAULT_BYTE_BUDGET;
}

/** Sum byte counts, ignoring missing/non-finite values. */
export function sumBytes(values) {
  return (values ?? []).reduce((total, value) => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? total + n : total;
  }, 0);
}

/** Human-readable budget line for the report and contact sheet. */
export function budgetLine(slug, bytes) {
  const budget = byteBudget(slug);
  return `${bytes ?? 0} / ${budget} bytes (${slug in BYTE_BUDGETS ? 'game-specific' : 'default 1 MB'})`;
}

/**
 * True when the page scrolls sideways. One CSS pixel of slack avoids rounding
 * noise from fractional device-scale factors on emulated phones.
 */
export function hasSidewaysScroll(metrics) {
  return Number(metrics.scrollWidth) > Number(metrics.innerWidth) + 1;
}

/** Share of the window covered by the game screen, rounded to 4 decimals. */
export function screenCoverage(screen, viewport) {
  if (!screen || !screen.width || !screen.height) return 0;
  const area = screen.width * screen.height;
  const windowArea = viewport.width * viewport.height;
  if (!windowArea) return 0;
  return Math.round(Math.min(area / windowArea, 1) * 10000) / 10000;
}

/**
 * True when a start control's box is fully inside the window and big enough
 * to be pressed. Playwright reports boxes relative to the main frame viewport
 * even for elements inside an iframe; pass the iframe's box as `frameBox` so
 * a control clipped by the frame is not counted as reachable.
 */
export function isReachable(box, viewport, frameBox = null) {
  if (!box || box.width <= 0 || box.height <= 0) return false;
  const slack = 1;
  const left = Math.max(0, frameBox?.x ?? 0);
  const top = Math.max(0, frameBox?.y ?? 0);
  const right = Math.min(viewport.width, frameBox ? frameBox.x + frameBox.width : viewport.width);
  const bottom = Math.min(viewport.height, frameBox ? frameBox.y + frameBox.height : viewport.height);
  return box.x >= left - slack && box.y >= top - slack &&
    box.x + box.width <= right + slack &&
    box.y + box.height <= bottom + slack;
}

/** Compact failure summary used to set the process exit code. */
export function summarize(cases) {
  const reasons = [];
  for (const c of cases) {
    const where = `${c.game}/${c.mode}/${c.viewport}`;
    if (c.consoleErrors?.length) reasons.push(`${where}: ${c.consoleErrors.length} console error(s)`);
    if (c.failedRequests?.length) reasons.push(`${where}: ${c.failedRequests.length} failed request(s)`);
    if (c.httpErrors?.length) reasons.push(`${where}: ${c.httpErrors.length} HTTP error(s)`);
    if (c.sidewaysScroll) reasons.push(`${where}: sideways scroll`);
    if (c.startControl?.reachable === false) reasons.push(`${where}: start control unreachable`);
    if (c.error) reasons.push(`${where}: ${c.error}`);
  }
  return { ok: reasons.length === 0, reasons };
}

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Only embedded data images are allowed in the self-contained sheet. */
export function safeImageSrc(value) {
  const src = String(value ?? '');
  return /^data:image\/(png|jpeg|gif);base64,[a-z0-9+/=\s]+$/i.test(src) ? src : '';
}

/** Escape text for embedding in the self-contained HTML report. */
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ESCAPES[ch]);
}

/**
 * Build a standalone contact sheet: every screenshot is embedded as a data
 * URL, so no CSS, JS, image file or network access is needed to open it.
 * @param {Array<{label: string, before: string, after: string, detail: string}>} rows
 */
export function contactSheetHtml(rows, meta = {}) {
  const cards = rows.map((row) => `
    <figure class="case">
      <figcaption>${escapeHtml(row.label)}</figcaption>
      <div class="shots">
        <div><span>before</span><img src="${escapeHtml(safeImageSrc(row.before))}" alt="before starting ${escapeHtml(row.label)}"></div>
        <div><span>after</span><img src="${escapeHtml(safeImageSrc(row.after))}" alt="after starting ${escapeHtml(row.label)}"></div>
      </div>
      <p>${escapeHtml(row.detail)}</p>
    </figure>`).join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Live site audit — contact sheet</title>
<style>
body{margin:1rem;background:#11141b;color:#eef1f6;font:14px/1.5 system-ui,sans-serif}
h1{font-size:1.4rem} .meta{color:#aab4c6} .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(330px,1fr));gap:1rem}
figure{margin:0;padding:.5rem;background:#1c212c;border:1px solid #343d4d;border-radius:6px}
figcaption{font-weight:700;margin-bottom:.4rem} .shots{display:grid;grid-template-columns:1fr 1fr;gap:.35rem}
.shots div{display:flex;flex-direction:column;gap:.2rem} .shots span{font-size:.75rem;color:#aab4c6}
img{width:100%;height:auto;background:#000} p{font-size:.75rem;color:#cbd3df;margin:.4rem 0 0;overflow-wrap:anywhere}
</style></head><body><h1>Live site audit — contact sheet</h1>
<p class="meta">${escapeHtml(meta.base ?? '')} · ${escapeHtml(meta.generatedAt ?? '')} · ${escapeHtml(meta.summary ?? '')}</p>
<div class="grid">${cards}</div></body></html>`;
}
