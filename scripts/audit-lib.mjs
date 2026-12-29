/**
 * Pure helpers for `scripts/audit-live.ts`. No browser, no network access here
 * so node:test can exercise the audit's decisions directly. `containedOutPath`
 * only inspects path components for links; `safeWrite` is the single place
 * that refuses to write through an existing link.
 */
import { existsSync, lstatSync, mkdirSync, writeFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export const DEFAULT_BASE = 'https://games.cat-herding.net';

/** Emulated viewports. Only phones are emulated: no real-device testing. */
export const VIEWPORTS = {
  desktop: { width: 1366, height: 768, isMobile: false, hasTouch: false },
  'phone-portrait': { width: 390, height: 844, isMobile: true, hasTouch: true },
  'phone-landscape': { width: 844, height: 390, isMobile: true, hasTouch: true },
};

/** Download budgets in bytes, seeded from the 2026-12-27 live audit. */
export const BYTE_BUDGETS = {
  'gnome-rangers': 35_000_000, // pre-gzipped Godot export; decimal MB
  'space-tycoon': 55 * 1024 * 1024, // ~50 MB of game + CDN audio on a cold load
  'shark-city-showdown': 66 * 1024 * 1024, // ~62 MB Godot export
};
export const DEFAULT_BYTE_BUDGET = 1024 * 1024; // everything else stays under 1 MB

/** The control a player presses first on each game's own page and in its cabinet. */
export const START_SELECTORS = {
  'gnome-rangers': 'canvas#canvas',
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
  'gnome-rangers:phone-portrait': '#play-anyway',
  'gnome-rangers:phone-landscape': '#play-anyway',
  'primordial-swamp:phone-portrait': '#ps-continue-portrait',
  // Space Tycoon shows a "rotate or Full Screen" overlay in portrait that
  // intercepts canvas clicks until it is dismissed.
  'space-tycoon:phone-portrait': '[data-phone-fullscreen]',
};

/**
 * Canvas-drawn menus need coordinate presses at fractions of the canvas.
 * `required: true` means the sequence is part of starting the game: a canvas
 * with no measurable box fails the case instead of being skipped silently.
 * Only games whose canvas menu layout is the same at every aspect ratio
 * belong here; see CANVAS_WIDGET_STEPS for the rest.
 */
export const CANVAS_CLICK_STEPS = {
  // MenuScene draws START NEW RUN at (640, 400) on a 1280x720 canvas.
  'primordial-swamp': { steps: [[0.5, 0.556]], required: true },
};

/**
 * Canvas menus drawn on a game whose QA façade lists its widgets
 * (`__sft.list()` -> [{ testId, bounds: {x,y,width,height} }] in the canvas's
 * internal pixel space). The game re-lays out its canvas per viewport, so a
 * fixed canvas fraction lands on the wrong button at some sizes; the widget's
 * own bounds are mapped onto the canvas' on-screen rect instead.
 * `waitScene` is the scene that must become active after that press.
 */
export const CANVAS_WIDGET_STEPS = {
  'space-tycoon': {
    api: '__sft',
    steps: [
      { testId: 'btn-new-game', waitScene: 'GalaxySetupScene' },
      { testId: 'btn-launch', waitScene: 'GameHUDScene' },
    ],
  },
};

/** True when a game's canvas menu is started by QA-listed widget presses. */
export function hasWidgetSteps(slug) {
  return Boolean(ownValue(CANVAS_WIDGET_STEPS, slug));
}

/** Find a widget by testId in a `__sft.list()` result. */
export function findWidget(list, testId) {
  if (!Array.isArray(list)) return null;
  const hit = list.find((w) => w && w.testId === testId && w.bounds);
  return hit ?? null;
}

/**
 * The widget presses still needed to start. An embedded cabinet makes some
 * games skip their title menu (they launch straight into setup), so every
 * step up to and including the furthest one whose `waitScene` is already
 * active does not need pressing.
 */
export function pendingWidgetSteps(steps, activeScenes) {
  const list = Array.isArray(steps) ? steps : [];
  const active = Array.isArray(activeScenes) ? activeScenes : [];
  let done = 0;
  for (let i = 0; i < list.length; i++) {
    if (active.includes(list[i].waitScene)) done = i + 1;
  }
  return list.slice(done);
}

/**
 * Map a widget's internal-pixel bounds to an element-relative CSS position on
 * the canvas (the centre of the widget, in CSS pixels inside the canvas
 * element). The canvas backing store (`canvas.width/height`, i.e. Phaser's
 * internal size) is scaled to the CSS box by the browser, so one scale per
 * axis maps the widget's bounds onto the rendered element.
 * @param {{bounds: {x: number, y: number, width: number, height: number}}} widget
 * @param {{internalWidth: number, internalHeight: number, cssWidth: number, cssHeight: number}} canvas
 */
export function widgetCanvasPosition(widget, canvas) {
  const b = widget?.bounds;
  if (!b || !canvas || !(canvas.internalWidth > 0) || !(canvas.internalHeight > 0) ||
      !(canvas.cssWidth > 0) || !(canvas.cssHeight > 0)) return null;
  const sx = canvas.cssWidth / canvas.internalWidth;
  const sy = canvas.cssHeight / canvas.internalHeight;
  return {
    x: ((b.x ?? 0) + (b.width ?? 0) / 2) * sx,
    y: ((b.y ?? 0) + (b.height ?? 0) / 2) * sy,
  };
}

/**
 * Element-relative click positions for canvas-drawn menus. Playwright's
 * locator.click({ position }) resolves these against the element itself, so
 * they stay correct inside an iframe whose origin is not the page origin.
 */
export function canvasClickPositions(slug, canvasBox) {
  const spec = CANVAS_CLICK_STEPS[slug];
  if (!spec || !canvasBox || canvasBox.width <= 0 || canvasBox.height <= 0) return [];
  return spec.steps.map(([fx, fy]) => ({ x: canvasBox.width * fx, y: canvasBox.height * fy }));
}

/** True when a game's canvas menu presses are required to start it. */
export function canvasClicksRequired(slug) {
  const spec = CANVAS_CLICK_STEPS[slug];
  return Boolean(spec && spec.required);
}

export const AFTER_START_KEYS = {
  // Confirm the focused New Game button after the canvas has focus.
  'gnome-rangers': ['Enter'],
  'space-tycoon': ['Enter'],
  // The Godot title click only reaches fighter selection; Enter reaches play
  // in both the standalone page and the cabinet iframe (see smoke.spec.ts).
  'shark-city-showdown': ['Enter'],
};

/** Some cabinets open a hub before the game: press these in order to start. */
export const HUB_START_STEPS = {
  'monster-league-arcade:cabinet': ["a.gsn-btn--cta[href*='football']"],
};

/** All controls required to get from the landing page into play. */
export function startSteps(slug, mode) {
  return [...(HUB_START_STEPS[`${slug}:${mode}`] ?? []), START_SELECTORS[slug] ?? 'canvas'];
}

/**
 * Game-specific end state that proves the game actually started. In-game
 * hooks are read from the page (or the cabinet's #game-frame document) where
 * the game exposes one; `read` runs inside that document and must return the
 * hook's value. `values` lists every acceptable value. For DOM games the
 * primary start control must be gone while the game screen is still visible.
 */
export const START_PROOF = {
  'gnome-rangers': { hook: '__gr.state', values: ['playing'] },
  'shark-city-showdown': { hook: '__fcb.mode', values: ['play'] },
  'monster-league-arcade': { hook: '__mlf.mode', values: ['PICK', 'PRE_SNAP', 'LIVE'] },
  // Phaser games: the active scene name is the game's own state. A scene
  // change cannot be caused by idle animation on the title scene.
  'primordial-swamp': { phaser: '__psGame', values: ['CharacterSelectScene', 'MapScene', 'CombatScene'] },
  'nyan-noodle': { phaser: '__nyan', values: ['PrepScene', 'ServiceScene'] },
  'cat-herding': { hook: '__nesPlayer.state', values: ['running'] },
  '8bitspace': { hook: '__nesPlayer.state', values: ['running'] },
  pawfall: { hook: '__nesPlayer.state', values: ['running'] },
  'guild-and-greed': { hook: '__nesPlayer.state', values: ['running'] },
  'void-relic': { dom: true },
  astrolog: { dom: true },
  // Space Tycoon's Play button only opens the New Galaxy setup modal (the
  // button stays in the product chrome). The QA façade `window.__sft`
  // (installed with ?debug=1) reports the active Phaser scenes; gameplay is
  // GameHUDScene. See QA_SUFFIX below.
  'space-tycoon': { scene: '__sft', values: ['GameHUDScene'] },
};

/**
 * Query string appended to a game's URL for the audit only (never for the
 * game's own users). Space Tycoon installs its QA façade only with ?debug=1;
 * the smoke spec proves the game works without it.
 */
export const QA_SUFFIX = {
  'space-tycoon': '?debug=1',
};

/**
 * Read a START_PROOF hook inside a document. Returns the hook value, or null
 * when the hook is absent (wrong game, or the game has not loaded its hook
 * yet). Two-level dotted names only, e.g. `__fcb.mode`.
 */
export function readStartHook(doc, hook) {
  try {
    const [head, tail] = String(hook).split('.');
    const value = doc?.[head]?.[tail];
    return value === undefined ? null : value;
  } catch {
    return null;
  }
}

/**
 * Read a scene-list hook (`__sft.currentScene()` -> { active: [...] }).
 * Returns the active scene keys, or null when the façade is absent.
 */
export function readSceneHook(doc, headName) {
  try {
    const api = doc?.[headName];
    if (!api || typeof api.currentScene !== 'function') return null;
    const info = api.currentScene();
    return Array.isArray(info?.active) ? info.active.slice() : null;
  } catch {
    return null;
  }
}

/**
 * Judge a start. `after` is an observation object with:
 *   - `hook`: value of the game's hook after starting (when one exists)
 *   - `hookBefore`: same hook before starting
 *   - `startControlPresent`: whether the primary start control is still in the
 *     DOM after starting (DOM games only)
 *   - `screenVisible`: whether the game screen is visible after starting
 * A game with a hook passes only when the hook reports a play-state value.
 * A DOM game passes only when its start control is gone and the screen is
 * still there. Animation, text changes or pixel changes never count.
 */
export function startVerdict(slug, after) {
  const rule = START_PROOF[slug];
  if (!rule || !after) return { ok: false, why: rule ? 'no observation' : 'no start-proof rule for this game' };
  if (rule.hook) {
    if (after.hook == null) return { ok: false, why: `${rule.hook} hook not exposed (value ${after.hookBefore ?? 'null'} before start)` };
    if (!rule.values.includes(after.hook)) {
      return { ok: false, why: `${rule.hook} is ${JSON.stringify(after.hook)}, expected ${rule.values.join(' or ')}` };
    }
    return { ok: true, why: `${rule.hook} = ${after.hook}`, observed: after.hook };
  }
  if (rule.scene || rule.phaser) {
    const label = rule.scene ? `${rule.scene}.currentScene()` : `${rule.phaser}.scene`;
    if (!Array.isArray(after.scenes)) {
      return { ok: false, why: `${label} not exposed (before: ${JSON.stringify(after.scenesBefore ?? null)})` };
    }
    const hit = after.scenes.find((scene) => rule.values.includes(scene));
    if (!hit) {
      return { ok: false, why: `${label} active ${JSON.stringify(after.scenes)}, expected ${rule.values.join(' or ')}` };
    }
    return { ok: true, why: `${label} active includes ${hit}`, observed: hit };
  }
  if (after.startControlPresent !== false) return { ok: false, why: 'start control is still on the page' };
  if (after.screenVisible !== true) return { ok: false, why: 'game screen is not visible' };
  return { ok: true, why: 'start control dismissed and screen visible' };
}

/** Element whose on-screen area is the "game screen" for each presentation. */
export const SCREEN_SELECTORS = {
  direct: ['canvas#screen', 'canvas#gameCanvas', 'canvas#canvas', 'canvas', 'main', 'body'],
  cabinet: ['#crt-screen'],
};

/** Only these keys are valid viewports, modes and games (never inherited). */
export function ownValue(table, key) {
  return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;
}

const KNOWN_FLAGS = new Set(['base', 'out', 'only', 'modes', 'viewports']);

/**
 * Parse the audit CLI. Unknown flags and missing values throw. `--base` must
 * be an http(s) URL without credentials, query or fragment: the audit builds
 * every route by appending a path, so a query or hash would corrupt them and
 * would be a place a secret could hide.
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
    if (ownValue(VIEWPORTS, v) === undefined) throw new Error(`unknown viewport: ${v}`);
  }
  opts.base = normalizeBase(opts.base);
  return opts;
}

/** Validate and canonicalise the base URL used for every route. */
export function normalizeBase(raw) {
  let url;
  try {
    url = new URL(String(raw));
  } catch {
    throw new Error(`--base must be an http(s) URL without credentials, query or fragment, got ${redactUrl(raw)}`);
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || String(raw).includes('?') || String(raw).includes('#')) {
    throw new Error(`--base must be an http(s) URL without credentials, query or fragment, got ${redactUrl(raw)}`);
  }
  url.pathname = url.pathname.replace(/\/+$/, '');
  return url.toString().replace(/\/$/, '');
}

/**
 * Strip userinfo and the entire query/hash before a URL goes into a shareable
 * artifact. Signed CDN links and secret query keys are both common, so keys
 * are dropped too rather than just their values.
 */
export function redactUrl(raw) {
  const text = String(raw);
  try {
    const url = new URL(text);
    url.username = '';
    url.password = '';
    if (url.search) url.search = '';
    if (url.hash) url.hash = '';
    return url.toString();
  } catch {
    // Scheme-relative and extension-style URLs are still link-like; redact
    // them without losing the non-sensitive path (e.g. localhost/path).
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) || text.startsWith('//')) {
      return text.replace(/^(?:[a-z][a-z0-9+.-]*:)?\/\/[^/?#]*/i, (prefix) => `${prefix.split('//')[0]}//[redacted]`)
        .replace(/[?#].*$/, '[redacted]');
    }
    return '[unparseable URL]';
  }
}

/** Redact URL-like tokens embedded in a diagnostic message, keep plain text. */
export function redactDiagnostics(text) {
  return String(text ?? '').replace(/(?:[a-z][a-z0-9+.-]*:)?\/\/[^\s"'<>)]+/gi, (url) => redactUrl(url));
}

/** Shared-string tokens that look like credentials even without a scheme. */
const SECRET_TOKEN = /(?:\bbearer\s+[a-z0-9._~+/=-]{8,}|(?:gh[pousr]_|github_pat_|eyJ)[A-Za-z0-9._-]{10,}|\b[a-z0-9_-]*(?:token|secret|password|passwd|api[_-]?key|authorization)\s*[:=]\s*["']?(?:bearer\s+|basic\s+)?[^\s"'&,;]+|\b(?:token|secret|password|passwd|authorization)\s+[^\s"'&,;]{8,})/gi;

/**
 * The key name is kept for diagnostics; only the credential value goes.
 */
function maskSecret(match) {
  const sep = match.search(/[:=\s]/);
  const key = (sep >= 0 ? match.slice(0, sep) : match).trim();
  // The key name stays for diagnostics; the credential value never does. If
  // the match itself is a provider token (ghp_…, github_pat_…, etc.) keep
  // only a short prefix so the rest can never be reconstructed.
  const prefix = /^(?:gh[pousr]_|github_pat_|eyJ)/i.test(key) ? `${key.slice(0, 4)}...` : key;
  return `${prefix}: <redacted>`;
}

/**
 * Everything that leaves the process through a shareable artifact or the log
 * goes through this: URL-shaped tokens are redacted, then standalone
 * credential-shaped tokens (bearer values, provider tokens, key=value
 * secrets). Plain diagnostics survive unchanged.
 */
export function redactSecrets(text) {
  return redactDiagnostics(text).replace(SECRET_TOKEN, maskSecret);
}


/** Only allow an output directory whose path components contain no link. */
export function containedOutPath(root, relativeOut) {
  const segments = String(relativeOut).split(/[\\/]/).filter(Boolean);
  if (!segments.length || segments.includes('..') || segments.includes('.')) {
    throw new Error('--out must be a relative path inside the worktree');
  }
  let current = root;
  for (const segment of segments) {
    current = join(current, segment);
    let stat = null;
    try { stat = lstatSync(current); } catch { stat = null; }
    // lstat alone: a dangling link is still a link (existsSync would follow it).
    if (stat && stat.isSymbolicLink()) throw new Error(`--out passes through a symlink: ${segment}`);
    if (stat && !stat.isDirectory()) throw new Error(`--out component is not a directory: ${segment}`);
  }
  return current;
}

/**
 * Write bytes to a path that must be a direct child of a real directory. The
 * directory must already exist (fresh mkdir) and must not be a link, and the
 * file must not exist at all: a refusal rather than following anything.
 */
export function safeWrite(directory, name, content) {
  const dir = resolve(directory);
  if (!/^[A-Za-z0-9._-]+$/.test(name)) throw new Error(`unsafe output file name: ${name}`);
  const dirStat = lstatSync(dir);
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) throw new Error(`output directory is not a real directory: ${dir}`);
  if (dirname(join(dir, name)) !== dir) throw new Error(`output escapes directory: ${name}`);
  const target = join(dir, name);
  let exists = true;
  try { lstatSync(target); } catch { exists = false; }
  if (exists) throw new Error(`refusing to overwrite existing output: ${name}`);
  writeFileSync(target, content, { flag: 'wx' });
  return target;
}

/**
 * Skip transitive symlink resolution when a parent itself is under a linked
 * path; used only for a diagnostic message.
 */
export function realOrResolve(path) {
  try { return realpathSync(path); } catch { return resolve(path); }
}

/** Byte budget for a slug (unknown slug uses the small-game default). */
export function byteBudget(slug) {
  return ownValue(BYTE_BUDGETS, slug) ?? DEFAULT_BYTE_BUDGET;
}

/**
 * One consistent transfer-size metric: decoded body bytes from response.body()
 * for every response, whether or not it declared a content-length. Encoded
 * content-length and decoded body bytes must never be mixed.
 */
export function responseBytes(body, _declaredLength) {
  if (body == null || !Number.isFinite(Number(body.byteLength)) || Number(body.byteLength) <= 0) return 0;
  return Number(body.byteLength);
}

/** HTTP statuses that never carry a response body worth reading. */
export function bodylessStatus(status) {
  return status === 204 || status === 205 || status === 304 || (status >= 300 && status < 400) || (status >= 100 && status < 200);
}

/**
 * Decide what a response body read contributed. `outcome` is 'ok' (bytes
 * counted), 'empty' (no body: 204/redirect body etc., counted as 0) or
 * 'failed' (the read rejected: the byte count is incomplete and the case
 * must not pass on it). The first argument is the status; redirect responses
 * are recorded by response.url()/request.redirectedTo, so a 3xx has no body.
 */
export function bodyReadOutcome(status, outcome) {
  if (outcome === 'ok') return { bytes: true, incomplete: false };
  if (outcome === 'empty') return { bytes: false, incomplete: !bodylessStatus(status) };
  return { bytes: false, incomplete: true };
}

/**
 * True when a request failure is a transient host-network reset that is not
 * the site's fault (Chromium's net::ERR_NETWORK_CHANGED when the machine's
 * network route changes mid-request). The audit retries the initial page load
 * once for this specific code; a persistent failure still fails the case.
 */
export function isTransientNetworkReset(reason) {
  return typeof reason === 'string' && /net::ERR_NETWORK_CHANGED/.test(reason);
}

/**
 * True when a request failure is the expected abort of the document the audit
 * itself is replacing (the cabinet's first iframe load, taken over by the
 * QA-suffix navigation). `ignoreUrl` is that document's URL; anything else —
 * an aborted asset, a different frame's document — stays a failed request.
 */
export function isExpectedAbort({ reason, url, frameUrl, ignoreUrl }) {
  if (reason !== 'net::ERR_ABORTED' || !ignoreUrl) return false;
  return url === ignoreUrl || frameUrl === ignoreUrl;
}

/**
 * True when Chromium dropped a response body from its inspector cache before
 * the audit could read it (the page already consumed it). The declared
 * Content-Length is then the only byte count available.
 */
export function bodyEvicted(message) {
  return /(?:evicted from inspector cache|No data found for resource with given identifier)/i.test(String(message ?? ''));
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
  return `${bytes ?? 0} / ${budget} bytes (${ownValue(BYTE_BUDGETS, slug) ? 'game-specific' : 'default 1 MB'})`;
}

/**
 * True when the page scrolls sideways. One CSS pixel of slack avoids rounding
 * noise from fractional device-scale factors on emulated phones.
 */
export function hasSidewaysScroll(metrics) {
  return Number(metrics.scrollWidth) > Number(metrics.innerWidth) + 1;
}

/**
 * Share of the window covered by the VISIBLE part of the game screen. A
 * half-visible screen is 50%, not 100%: clip to the viewport and, when given,
 * to the containing cabinet frame.
 */
export function screenCoverage(screen, viewport, frameBox = null) {
  if (!screen || !screen.width || !screen.height || !viewport?.width || !viewport?.height) return 0;
  const x = screen.x ?? 0;
  const y = screen.y ?? 0;
  const left = Math.max(0, x, frameBox ? frameBox.x : 0);
  const top = Math.max(0, y, frameBox ? frameBox.y : 0);
  const right = Math.min(viewport.width, x + screen.width,
    frameBox ? frameBox.x + frameBox.width : viewport.width);
  const bottom = Math.min(viewport.height, y + screen.height,
    frameBox ? frameBox.y + frameBox.height : viewport.height);
  const width = Math.max(0, right - left);
  const height = Math.max(0, bottom - top);
  return Math.round(Math.min(width * height / (viewport.width * viewport.height), 1) * 10000) / 10000;
}

/**
 * Merge scroll observations taken before and after startup. A missing frame
 * metric is an unreadable frame, not "no overflow": treat it as a failure.
 */
export function mergeScroll(before, after, cabinet = false) {
  const merged = {
    top: before?.top ?? { scrollWidth: NaN, innerWidth: NaN },
    // A document that was readable before but is unreadable after starting
    // cannot be assumed to have no overflow: NaN makes anySidewaysScroll fail.
    topAfterStart: after?.top ?? { scrollWidth: NaN, innerWidth: NaN },
  };
  if (cabinet) {
    merged.frame = before?.frame ?? { scrollWidth: NaN, innerWidth: NaN };
    merged.frameAfterStart = after?.frame ?? { scrollWidth: NaN, innerWidth: NaN };
  }
  return merged;
}

/** Sideways scroll in any observed document (main page, frame, before/after). */
export function anySidewaysScroll(scroll) {
  return Object.values(scroll ?? {}).some((m) => m && (
    !Number.isFinite(Number(m.scrollWidth)) || !Number.isFinite(Number(m.innerWidth)) ||
    hasSidewaysScroll(m)
  ));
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

/**
 * Result of Playwright's hit-test at the control's centre: the element that
 * would actually receive the pointer. `confirmed` is false when the test
 * could not run; a blocked control (some other element on top) is reported
 * so the case fails as unreachable.
 */
export function clickBlockedBy(hit) {
  if (!hit) return 'hit-test unavailable';
  if (hit.inside === true) return null;
  return typeof hit.by === 'string' && hit.by ? `covered by ${hit.by}` : 'covered by another element';
}

/**
 * Compact failure summary used to set the process exit code.
 * `start` is the case's `{ok, why}` start verdict.
 */
export function summarize(cases) {
  const reasons = [];
  for (const c of cases) {
    const where = `${c.game}/${c.mode}/${c.viewport}`;
    if (c.consoleErrors?.length) reasons.push(`${where}: ${c.consoleErrors.length} console error(s)`);
    if (c.failedRequests?.length) reasons.push(`${where}: ${c.failedRequests.length} failed request(s)`);
    if (c.httpErrors?.length) reasons.push(`${where}: ${c.httpErrors.length} HTTP error(s)`);
    if (c.sidewaysScroll) reasons.push(`${where}: sideways scroll`);
    if (c.startControl?.reachable === false) reasons.push(`${where}: start control unreachable`);
    else if (c.startControl?.computedReachability === false) reasons.push(`${where}: start control unreachable`);
    if (c.startControl?.reachable === true && c.startControl.clicked === true && !c.start?.ok) {
      reasons.push(`${where}: game did not start (${c.start?.why ?? 'no start verdict'})`);
    }
    if (c.incompleteBodyReads > 0) reasons.push(`${where}: ${c.incompleteBodyReads} response body read(s) did not complete (byte count incomplete)`);
    if (c.error) reasons.push(`${where}: ${c.error}`);
  }
  return { ok: reasons.length === 0, reasons };
}

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Only embedded data images are allowed in the self-contained sheet. */
export function safeImageSrc(value) {
  const src = String(value ?? '');
  return /^data:image\/(png|jpeg|gif);base64,[a-z0-9+/\s]*={0,2}$/i.test(src) ? src : '';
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
