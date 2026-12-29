#!/usr/bin/env npx tsx
/**
 * Repeatable whole-site audit: every game, direct and in its cabinet, at
 * desktop and emulated phone viewports. Records failures, download size,
 * layout coverage and before/after screenshots, and writes a standalone
 * contact sheet.
 *
 * Exit code: 1 on console errors, failed/HTTP-error requests, sideways scroll
 * (before or after starting, in the page or the cabinet frame), an unreachable
 * or obstructed start control, a start that did not reach the game's declared
 * end state, or an incomplete response-body read. Byte budgets are recorded in
 * the report but do not affect the exit code.
 *
 * Artifacts: every URL, diagnostic and console line written to the report, the
 * sheet or stdout is redacted (URLs lose userinfo and their whole query and
 * fragment; standalone credential-shaped tokens are replaced). One response
 * metric: decoded bytes from response.body() for every response, with a
 * bounded observation window so a stalled stream cannot hang the matrix; a
 * body read that does not complete is reported, not silently counted as 0.
 * Output goes to a fresh directory whose every existing component is checked
 * with lstat (a dangling or live link is refused) and every file is created
 * with O_EXCL. No real phone is involved: phone results are Chromium emulation.
 */
import { createHash } from 'node:crypto';
import { chromium, type Page, type Frame, type BrowserContext } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AFTER_START_KEYS, CANVAS_WIDGET_STEPS, PRE_START_DISMISS, QA_SUFFIX, SCREEN_SELECTORS, START_PROOF, VIEWPORTS, anySidewaysScroll, bodyReadOutcome, bodylessStatus,
  budgetLine, byteBudget, canvasClickPositions, canvasClicksRequired, clickBlockedBy, contactSheetHtml,
  containedOutPath, findWidget, isExpectedAbort, isReachable, isTransientNetworkReset, mergeScroll, parseArgs, pendingWidgetSteps, redactSecrets, redactUrl, bodyEvicted,
  responseBytes, safeWrite, screenCoverage, startSteps, startVerdict, summarize, sumBytes, widgetCanvasPosition,
} from './audit-lib.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
type Game = { slug: string; title: string; smokePath?: string; kind?: string };
const { games } = JSON.parse(readFileSync(join(ROOT, 'games.json'), 'utf8')) as { games: Game[] };
const opts = parseArgs(process.argv.slice(2));
for (const slug of opts.only) {
  if (!games.some((g) => g.slug === slug)) throw new Error(`unknown --only game: ${slug}`);
}
const selected = games.filter((g) => !opts.only.length || opts.only.includes(g.slug));
if (!selected.length) throw new Error(`no games matched --only ${opts.only.join(',')}`);

// Validate every output path component (lstat: a dangling link is a link too),
// then create a brand-new private run directory. safeWrite() creates files
// with O_EXCL inside directories that are checked to be real directories.
const OUT_ROOT = containedOutPath(ROOT, opts.out);
if (existsSync(OUT_ROOT)) {
  const rootInfo = await import('node:fs').then((fs) => fs.lstatSync(OUT_ROOT));
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error(`--out root is not a real directory: ${opts.out}`);
} else {
  mkdirSync(OUT_ROOT, { recursive: true });
}
const OUT = mkdtempSync(join(OUT_ROOT, `run-${Date.now()}-`));
const SHOTS = join(OUT, 'screenshots');
mkdirSync(SHOTS);
const LOG: string[] = [];
function log(line: string) {
  const safe = redactSecrets(line);
  LOG.push(safe);
  console.log(safe);
}
const finish = (code: number) => {
  safeWrite(OUT, 'audit.log', LOG.join('\n') + '\n');
  process.exit(code);
};

type Scroll = Record<string, { scrollWidth: number; innerWidth: number } | undefined>;
type Box = { x: number; y: number; width: number; height: number };
type Case = {
  game: string;
  mode: 'direct' | 'cabinet';
  viewport: string;
  url: string;
  loadMs: number;
  bytes: number;
  byteBudget: number;
  overBudget: boolean;
  consoleErrors: string[];
  failedRequests: string[];
  httpErrors: string[];
  sidewaysScroll: boolean;
  scroll: Scroll;
  startControl: {
    selector: string; box: Box | null; reachable: boolean; clicked: boolean;
    /** Playwright hit-test at the control centre: what would receive the click. */
    hitTest: { inside: boolean; by?: string } | null;
    blockedBy: string | null;
    /** Reachable per geometry AND not covered by another element. */
    computedReachability: boolean;
  };
  startSteps: string[];
  clickedSteps: number;
  dismissed?: string;
  canvasPresses: number;
  startProved: boolean;
  start: { ok: boolean; why: string };
  startProofHook: string | null;
  screenCoverage: number;
  before: string;
  after: string;
  error?: string;
  incompleteBodyReads: number;
  /** True when a host network reset forced one reload of the page during load. */
  navigationRetry?: boolean;
  incompleteBodyLog?: string[];
  mediaWithoutDeclaredSize?: string[];
  /** Responses counted from transfer size (Content-Length / responseBodySize)
   *  instead of decoded body bytes, because Chromium evicted the body first. */
  encodedFallbackBytes?: { urls: number; bytes: number };
};

const cases: Case[] = [];
let browser = await chromium.launch({ headless: true });
/** Page used only to encode contact-sheet thumbnails; recreated after a relaunch. */
let encoder: Page | null = null;

/** Relaunch the shared browser after a renderer crash took it down. */
async function relaunchBrowser() {
  try { await browser.close(); } catch { /* already gone */ }
  browser = await chromium.launch({ headless: true });
  encoder = null;
}

/** The thumbnail encoder page, recreated on the current browser when needed. */
async function encoderPage(): Promise<Page | null> {
  if (encoder && !encoder.isClosed()) return encoder;
  encoder = await browser.newPage().catch(() => null);
  return encoder;
}

const MEDIA_TYPE = /^(?:audio|video)\//i;

/** Attach failure tracking and byte accounting to a page. */
function track(page: Page) {
  const consoleErrors: string[] = [];
  const failedRequests: string[] = [];
  const httpErrors: string[] = [];
  const sizes: number[] = [];
  let incompleteBodyReads = 0;
  const incompleteLog: string[] = [];
  const mediaMissingSize: string[] = [];
  // Count of responses whose byte size came from a header/transfer fallback
  // (encoded Content-Length or Chromium's responseBodySize) because the body
  // was evicted before it could be read as decoded bytes. Those bytes are
  // the downloaded transfer size, not decoded size; recorded so the report
  // never presents the sum as purely decoded.
  const encodedFallbackBytes: { urls: number; bytes: number } = { urls: 0, bytes: 0 };
  const pending = new Set<Promise<void>>();
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(redactSecrets(m.text()).slice(0, 400));
  });
  page.on('pageerror', (e) => consoleErrors.push(redactSecrets(`pageerror: ${e.message}`).slice(0, 400)));
  // Aborts are ignored only for the document that is being replaced: the
  // cabinet's own first iframe load is aborted when the QA-suffix navigation
  // takes it over. `ignoreAbortedUrl` holds that document's URL for the
  // duration of the navigation; every other ERR_ABORTED stays a failed request.
  let ignoreAbortedUrl: string | null = null;
  page.on('requestfailed', (r) => {
    const reason = r.failure()?.errorText ?? 'failed';
    const frameUrl = r.frame()?.url() ?? null;
    if (isExpectedAbort({ reason, url: r.url(), frameUrl, ignoreUrl: ignoreAbortedUrl })) return;
    failedRequests.push(`${redactUrl(r.url())} (${reason})`);
  });
  page.on('response', (r) => {
    if (r.status() >= 400) httpErrors.push(`${redactUrl(r.url())} (HTTP ${r.status()})`);
    // One metric for every response: decoded bytes from body(). A stalled or
    // failed read must neither hang the matrix nor pass as 0 bytes silently.
    const status = r.status();
    // Redirects (3xx) are recorded by their own redirect response; asking for
    // their body is meaningless and was the only source of "incomplete" on a
    // healthy build.
    if (status >= 300 && status < 400) return;
    // Media streams (Range requests such as audio/mpeg 206) never finish while
    // the page wants to keep playing; reading them to EOF hangs. Their size is
    // the declared Content-Length of the range, taken from headers alone.
    if (MEDIA_TYPE.test(r.headers()['content-type'] ?? '') || status === 206) {
      const declared = Number(r.headers()['content-length']);
      if (Number.isFinite(declared) && declared > 0) {
        sizes.push(declared);
        return;
      }
      // No declared size (chunked video stream): no byte count can be proven
      // without reading the whole stream, which the page is still playing.
      // Recorded as an informational note, not counted as a failure.
      mediaMissingSize.push(`${status} ${redactUrl(r.url())}`);
      return;
    }
    const declaredLength = Number(r.headers()['content-length']);
    const task = r.body()
      .then((body) => {
        const n = responseBytes(body, r.headers()['content-length']);
        const outcome = bodyReadOutcome(status, n > 0 ? 'ok' : 'empty');
        if (outcome.bytes) sizes.push(n);
        if (outcome.incomplete) incompleteBodyReads++;
      })
      .catch(async (err) => {
        // A redirect / bodyless response whose body could not be read is fine.
        if (bodylessStatus(status)) return;
        const message = err instanceof Error ? err.message : String(err);
        // The page can consume (or the browser evict) a large body before the
        // async read completes. The request's own transfer accounting still
        // reports the response body size Chromium received, over HTTP.
        const fallback = await r.request().sizes().then((s) => s.responseBodySize).catch(() => 0);
        if (Number.isFinite(fallback) && fallback > 0) {
          sizes.push(fallback);
          encodedFallbackBytes.urls++;
          encodedFallbackBytes.bytes += fallback;
          return;
        }
        // Chromium drops a response body from its inspector cache once the
        // page has consumed it: the protocol error is either "evicted from
        // inspector cache" or "No data found for resource with given
        // identifier". The declared Content-Length still counts the bytes
        // the page downloaded.
        if (bodyEvicted(message) && Number.isFinite(declaredLength) && declaredLength > 0) {
          sizes.push(declaredLength);
          encodedFallbackBytes.urls++;
          encodedFallbackBytes.bytes += declaredLength;
          return;
        }
        incompleteBodyReads++;
        incompleteLog.push(`HTTP ${status} ${redactUrl(r.url())}: ${redactSecrets(message).slice(0, 120)}`);
      })
      .finally(() => { pending.delete(task); });
    pending.add(task);
  });
  return {
    consoleErrors, failedRequests, httpErrors,
    bytes: () => sumBytes(sizes),
    incomplete: () => incompleteBodyReads,
    incompleteLog: () => incompleteLog.slice(0, 20),
    mediaMissingSize: () => mediaMissingSize.slice(0, 20),
    encodedFallback: () => ({ ...encodedFallbackBytes }),
    ignoreAborts: (url: string | null) => { ignoreAbortedUrl = url; },
    /** Discard what the first, host-reset navigation attempt recorded. */
    resetForRetry: () => {
      consoleErrors.length = 0;
      failedRequests.length = 0;
      httpErrors.length = 0;
      sizes.length = 0;
      incompleteBodyReads = 0;
      incompleteLog.length = 0;
      mediaMissingSize.length = 0;
      encodedFallbackBytes.urls = 0;
      encodedFallbackBytes.bytes = 0;
    },
    /** Wait for lazy bodies; time-bounded so one stalled stream cannot hang the matrix. */
    settle: async () => {
      const deadline = Date.now() + 20_000;
      while (pending.size && Date.now() < deadline) {
        await Promise.race([Promise.all([...pending]), new Promise((r) => setTimeout(r, Math.max(1, deadline - Date.now())))]);
      }
      return pending.size;
    },
  };
}

async function mainPageMetrics(page: Page): Promise<{ scrollWidth: number; innerWidth: number }> {
  return page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
}

/** Measure the cabinet's #game-frame document, never an unrelated child frame. */
async function frameMetrics(page: Page) {
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue;
    const element = await frame.frameElement().catch(() => null);
    if (!element || await element.evaluate((el) => (el as Element).id).catch(() => '') !== 'game-frame') continue;
    return frame.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    })).catch(() => undefined);
  }
  return undefined;
}

/** Hash a screenshot so a canvas-only game's pixels can be compared. */
function shotHash(buffer: Buffer) {
  return createHash('sha256').update(buffer).digest('hex').slice(0, 16);
}

/** A single PNG buffer: bytes for the file, hash for the report. */
async function pngShot(page: Page, timeout: number): Promise<{ buffer: Buffer; hash: string } | null> {
  const buffer = await page.screenshot({ timeout }).catch(() => null);
  return buffer ? { buffer, hash: shotHash(buffer) } : null;
}

/** Write a screenshot into the run's fresh screenshot directory (O_EXCL). */
function saveShot(name: string, shot: { buffer: Buffer } | null) {
  if (shot) safeWrite(SHOTS, name, shot.buffer);
}

/** Fallback embedded image when the encoder page is gone: the raw PNG. */
function rawPngDataUrl(shotPath: string): string {
  if (!existsSync(shotPath)) return 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
  return `data:image/png;base64,${readFileSync(shotPath).toString('base64')}`;
}

/** Downscale a PNG buffer to an embedded JPEG for the standalone sheet. */
async function thumbnail(shotPath: string, encoderPage: Page | null): Promise<string> {
  if (!existsSync(shotPath)) return 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
  if (!encoderPage) return rawPngDataUrl(shotPath);
  const b64 = readFileSync(shotPath).toString('base64');
  return encoderPage.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const width = 320;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = Math.max(1, Math.round(width * img.naturalHeight / img.naturalWidth));
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.7);
  }, b64).catch(() => rawPngDataUrl(shotPath));
}

/** Read the declared end-state hook (`<head>.<tail>`, e.g. `__fcb.mode`). */
async function readHook(page: Page, cabinet: boolean, hook: string | null): Promise<unknown> {
  if (!hook) return null;
  const [head, tail] = hook.split('.');
  const read = (arg: { head: string; tail: string }) => {
    try {
      const w = window as any;
      const value = w[arg.head]?.[arg.tail];
      return value === undefined ? null : value;
    } catch { return null; }
  };
  if (!cabinet) return page.evaluate(read, { head, tail }).catch(() => null);
  const frame = await gameFrame(page);
  if (!frame) return null;
  return frame.evaluate(read, { head, tail }).catch(() => null);
}

/**
 * Read active scene keys from the page or the cabinet frame:
 *   - `__sft.currentScene().active` (Space Tycoon's QA façade)
 *   - a Phaser.Game on `window[head]` (`scene.getScenes(true)` keys)
 * Returns null when the hook is absent.
 */
async function readScenes(page: Page, cabinet: boolean, headName: string | null): Promise<string[] | null> {
  if (!headName) return null;
  const read = (arg: { head: string }) => {
    try {
      const api = (window as any)[arg.head];
      if (!api) return null;
      if (typeof api.currentScene === 'function') {
        const info = api.currentScene();
        return Array.isArray(info?.active) ? info.active.slice() : null;
      }
      if (api.scene && typeof api.scene.getScenes === 'function') {
        const active = api.scene.getScenes(true);
        return Array.isArray(active) ? active.map((s: any) => s?.scene?.key).filter(Boolean) : null;
      }
      return null;
    } catch { return null; }
  };
  if (!cabinet) return page.evaluate(read, { head: headName }).catch(() => null);
  const frame = await gameFrame(page);
  if (!frame) return null;
  return frame.evaluate(read, { head: headName }).catch(() => null);
}

/** The cabinet's #game-frame, never another child frame. */
async function gameFrame(page: Page) {
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue;
    const element = await frame.frameElement().catch(() => null);
    if (!element) continue;
    if (await element.evaluate((el) => (el as Element).id).catch(() => '') === 'game-frame') return frame;
  }
  return null;
}

/** True when a locator currently matches a visible element. */
async function isVisible(locator: ReturnType<Page['locator']>) {
  return locator.isVisible().catch(() => false);
}

/**
 * QA-listed canvas widgets (Space Tycoon's `__sft.list()`): the canvas is the
 * only pressable surface, so the audit maps a widget's internal-pixel bounds
 * onto the canvas' on-screen rect and presses that point with a real pointer
 * click, instead of guessing a canvas fraction that changes per viewport.
 */
type WidgetInfo = { testId: string; label?: string; bounds?: { x: number; y: number; width: number; height: number } };

async function listWidgets(doc: Page | Frame, api: string): Promise<WidgetInfo[]> {
  const list = await doc.evaluate((name) => {
    try {
      const a = (window as any)[name];
      if (!a || typeof a.list !== 'function') return [];
      const items = a.list();
      return Array.isArray(items)
        ? items.map((w: any) => ({ testId: w?.testId, label: w?.label, bounds: w?.bounds }))
        : [];
    } catch { return []; }
  }, api).catch(() => []);
  return Array.isArray(list) ? (list as WidgetInfo[]) : [];
}

/** The game document for this case: the page itself, or the cabinet frame. */
async function gameDoc(page: Page, cabinet: boolean): Promise<Page | Frame | null> {
  if (!cabinet) return page;
  return gameFrame(page);
}

/** Backing-store size and CSS size of the game canvas inside its document. */
async function canvasSizeIn(doc: Page | Frame) {
  return doc.evaluate(() => {
    const el = document.querySelector('canvas');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { internalWidth: el.width, internalHeight: el.height, cssWidth: r.width, cssHeight: r.height };
  }).catch(() => null);
}

const encoder0: Page | null = await browser.newPage().catch(() => null);
encoder = encoder0;
for (const game of selected) {
  for (const mode of opts.modes) {
    for (const viewportName of opts.viewports) {
      const viewport = VIEWPORTS[viewportName as keyof typeof VIEWPORTS];
      // A crashed renderer can take the shared browser down with it. A case
      // must never lose the rest of the matrix: if the browser is gone, relaunch
      // and record the crash as this case's error before continuing.
      let caseError: string | null = null;
      let context: BrowserContext | null = null;
      try {
        if (!browser.isConnected()) await relaunchBrowser();
        context = await browser.newContext({
          viewport: { width: viewport.width, height: viewport.height },
          isMobile: viewport.isMobile,
          hasTouch: viewport.hasTouch,
          deviceScaleFactor: 1,
        });
      } catch (err) {
        caseError = redactSecrets(`browser context unavailable: ${err instanceof Error ? err.message : String(err)}`).slice(0, 400);
        log(`  ✗ ${caseError}`);
      }
      const page = context ? await context.newPage().catch(() => null) : null;
      if (!page) {
        // No page: the case is recorded as an error and the matrix continues.
        log(`→ ${game.slug} / ${mode} / ${viewportName}\n  FAIL ${caseError ?? 'browser page unavailable'}`);
        const failed: Case = {
          game: game.slug, mode: mode as Case['mode'], viewport: viewportName,
          url: redactUrl(`${opts.base}${mode === 'cabinet' ? `/cabinet/${game.slug}/` : `/${game.slug}/${game.smokePath ?? ''}${QA_SUFFIX[game.slug] ?? ''}`}`),
          loadMs: -1, bytes: 0, byteBudget: byteBudget(game.slug), overBudget: false,
          consoleErrors: [], failedRequests: [], httpErrors: [],
          sidewaysScroll: false, scroll: {},
          startControl: { selector: startSteps(game.slug, mode)[0], box: null, reachable: false, clicked: false, hitTest: null, blockedBy: null, computedReachability: false },
          startSteps: startSteps(game.slug, mode), clickedSteps: 0, canvasPresses: 0,
          startProved: false, start: { ok: false, why: caseError ?? 'browser page unavailable' }, startProofHook: null,
          screenCoverage: 0,
          before: `screenshots/${game.slug}-${mode}-${viewportName}-before.png`,
          after: `screenshots/${game.slug}-${mode}-${viewportName}-after.png`,
          error: caseError ?? 'browser page unavailable', incompleteBodyReads: 0,
        };
        cases.push(failed);
        if (context) await context.close().catch(() => {});
        continue;
      }
      // Shark City exposes gameplay state only when telemetry is opted in,
      // as in the smoke spec's title -> select -> play assertions.
      await context!.addInitScript(() => { (window as any).__fcbTelemetry = true; });
      const ranger = game.slug === 'gnome-rangers';
      // The first frame after a click can block the main thread in software WebGL.
      // Keep Playwright's visibility, stability and hit-target checks in force.
      const clickTimeout = ranger ? 120_000 : 30_000;
      if (ranger) {
        await context!.addInitScript(() => { (window as any).__grTelemetry = true; });
      }
      const tracker = track(page);
      const path = `/${game.slug}/${game.smokePath ?? ''}`;
      const directPath = `${path}${QA_SUFFIX[game.slug] ?? ''}`;
      const url = `${opts.base}${mode === 'cabinet' ? `/cabinet/${game.slug}/` : directPath}`;
      const slug = `${game.slug}-${mode}-${viewportName}`;
      const beforeName = `${slug}-before.png`;
      const afterName = `${slug}-after.png`;
      const steps = startSteps(game.slug, mode);
      const rule: { hook: string | null; scene: string | null } = { hook: null, scene: null };
      const result: Case = {
        game: game.slug, mode: mode as Case['mode'], viewport: viewportName,
        url: redactUrl(url),
        loadMs: -1, bytes: 0, byteBudget: byteBudget(game.slug), overBudget: false,
        consoleErrors: [], failedRequests: [], httpErrors: [],
        sidewaysScroll: false, scroll: {},
        startControl: {
          selector: steps[0], box: null, reachable: false, clicked: false,
          hitTest: null, blockedBy: null, computedReachability: false,
        },
        startSteps: steps, clickedSteps: 0, canvasPresses: 0,
        startProved: false, start: { ok: false, why: 'not attempted' }, startProofHook: null,
        screenCoverage: 0,
        before: `screenshots/${beforeName}`, after: `screenshots/${afterName}`,
        incompleteBodyReads: 0,
      };
      log(`→ ${game.slug} / ${mode} / ${viewportName}`);
      const started = Date.now();
      let beforeShot: { buffer: Buffer; hash: string } | null = null;
      let afterShot: { buffer: Buffer; hash: string } | null = null;
      let beforeCaptured = false;
      let afterCaptured = false;
      const handleAt = (selector: string) => mode === 'cabinet'
        ? page.frameLocator('#game-frame').locator(selector).first()
        : page.locator(selector).first();
      try {
        // A host network-route reset (net::ERR_NETWORK_CHANGED) aborts the
        // load for reasons that have nothing to do with the site. Retry the
        // initial navigation once for that code only; anything else, or a
        // second failure, is recorded as the case's error as before.
        let response;
        for (let attempt = 0; ; attempt++) {
          try {
            response = await page.goto(url, { waitUntil: 'load', timeout: 180_000 });
            break;
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            if (attempt === 0 && isTransientNetworkReset(message)) {
              log('  ↻ host network reset during navigation; retrying once');
              result.navigationRetry = true;
              tracker.resetForRetry();
              await page.waitForTimeout(1500);
              continue;
            }
            throw err;
          }
        }
        if (!response || response.status() >= 400) {
          throw new Error(`navigation HTTP ${response?.status() ?? 'no response'}`);
        }
        // A host route reset can also hit a sub-resource mid-load (a wasm/pck/
        // video fetch). If the page's own load saw one, reload the document
        // once; the transient failures belong to the discarded attempt.
        if (tracker.failedRequests.some(isTransientNetworkReset)) {
          log('  ↻ host network reset during page load; reloading once');
          result.navigationRetry = true;
          tracker.resetForRetry();
          const reloaded = await page.goto(url, { waitUntil: 'load', timeout: 180_000 });
          if (!reloaded || reloaded.status() >= 400) {
            throw new Error(`navigation HTTP ${reloaded?.status() ?? 'no response'}`);
          }
        }
        result.loadMs = Date.now() - started;
        // Proof hook: the game's declared end state, read before and after input.
        const proofRule = (START_PROOF as Record<string, { hook?: string; scene?: string; phaser?: string; values?: unknown[] }>)[game.slug];
        rule.hook = proofRule?.hook ?? null;
        rule.scene = proofRule?.scene ?? proofRule?.phaser ?? null;
        result.startProofHook = rule.hook ?? (proofRule?.scene ? `${proofRule.scene}.currentScene()` : proofRule?.phaser ? `${proofRule.phaser}.scene` : null);
        // The cabinet always loads /<slug>/ in its iframe. A game that needs
        // its QA façade (QA_SUFFIX, e.g. Space Tycoon's ?debug=1) has its frame
        // navigated to the same URL with the query appended, so the game's
        // own state hook is available to the start proof. The cabinet assigns
        // frameEl.src only after its metadata fetch resolves, so wait for the
        // cabinet to report the game ready first — otherwise the cabinet would
        // overwrite our QA navigation with the plain URL and the façade (and
        // therefore the start proof) would never load. Pending response-body
        // reads from the first document settle before that document is
        // replaced, so its images are still counted and are not evicted.
        if (mode === 'cabinet' && QA_SUFFIX[game.slug]) {
          // Both waits are real preconditions: a failure here must say so,
          // not surface later as a missing widget in another step.
          await page.waitForFunction(
            (slug) => (window as any).__cabinetReady === slug,
            game.slug,
            { timeout: 120_000 },
          ).catch((err) => { throw new Error(`cabinet did not report ready before QA navigation: ${err instanceof Error ? err.message : err}`); });
          await tracker.settle();
          const frame = await gameFrame(page);
          if (!frame) throw new Error('cabinet #game-frame missing for QA suffix navigation');
          const plainFrameUrl = frame.url();
          // The cabinet's own first iframe load is aborted when we replace it
          // with the QA-suffix URL; only that document's aborts are this
          // navigation, not a failed request.
          tracker.ignoreAborts(plainFrameUrl);
          try {
            await frame.goto(`${opts.base}/${game.slug}/${QA_SUFFIX[game.slug]}`, { waitUntil: 'load', timeout: 180_000 })
              .catch((err) => { throw new Error(`QA suffix navigation of #game-frame failed: ${err instanceof Error ? err.message : err}`); });
            await page.waitForLoadState('networkidle', { timeout: 60_000 }).catch(() => {});
          } finally {
            tracker.ignoreAborts(null);
          }
        }
        // Several pages lazy-load the game frame only when scrolled to it.
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        await page.waitForTimeout(800);
        const dismiss = PRE_START_DISMISS[`${game.slug}:${viewportName}`];
        if (dismiss) {
          const dismissHandle = handleAt(dismiss);
          if (await isVisible(dismissHandle)) {
            await dismissHandle.click({ timeout: clickTimeout });
            result.dismissed = dismiss;
            await page.waitForTimeout(1000);
          }
        }
        // The title canvas exists under the loader. Wait until the real menu accepts
        // input, including after explicitly opting in at the phone controller prompt.
        if (ranger) {
          const doc = await gameDoc(page, mode === 'cabinet');
          if (!doc) throw new Error('Gnome Rangers cabinet frame missing');
          await doc.waitForFunction(() => (window as any).__godotReady && (window as any).__gr?.state === 'title',
            null, { timeout: 240_000 });
        }
        const widgetSpec = CANVAS_WIDGET_STEPS[game.slug] as
          | { api: string; steps: Array<{ testId: string; waitScene: string }> }
          | undefined;
        const frameBox = mode === 'cabinet'
          ? await page.locator('#game-frame').boundingBox().catch(() => null)
          : null;
        if (mode === 'cabinet' && !frameBox) throw new Error('cabinet #game-frame has no box');
        const gameCanvas = mode === 'cabinet'
          ? page.frameLocator('#game-frame').locator('canvas').first()
          : page.locator('canvas').first();
        // A game whose first control is a canvas widget (Space Tycoon's
        // `__sft.list()`) is driven through that widget list: the canvas
        // relayouts per viewport, so a fixed canvas fraction lands on the
        // wrong button at some sizes. Everything else uses the declared
        // selector for its first control.
        const widgetSteps = widgetSpec ? widgetSpec.steps : [];
        const handle = widgetSpec ? gameCanvas : handleAt(steps[0]);
        if (!widgetSpec) {
          // The control may be far above the lazy-loaded frame: bring it into
          // view before waiting for visibility, then again before measuring.
          await handle.scrollIntoViewIfNeeded({ timeout: 15_000 }).catch(() => {});
          await handle.waitFor({ state: 'visible', timeout: 120_000 });
        }
        // Let the game settle: CDN audio and Godot/WASM boot after first paint.
        await page.waitForLoadState('networkidle', { timeout: 60_000 }).catch(() => {});
        await page.waitForTimeout(1200);
        await handle.scrollIntoViewIfNeeded({ timeout: 10_000 }).catch(() => {});
        let box = ranger ? await handle.boundingBox({ timeout: 90_000 })
          : await handle.boundingBox({ timeout: 10_000 }).catch(() => null);
        let widgetPoint: { x: number; y: number } | null = null;
        let pendingWidgets: Array<{ testId: string; waitScene: string }> = widgetSteps;
        if (widgetSpec) {
          // Wait for the QA façade and the first widget still to be pressed
          // (a cabinet embed auto-skips the title menu, so the pending list
          // can start at a later step). The façade is only installed on the
          // QA-suffixed URL, so its absence is a real "no start proof
          // available" failure, not a pass.
          const doc = await gameDoc(page, mode === 'cabinet');
          if (!doc) throw new Error('cabinet #game-frame missing for widget steps');
          await page.waitForTimeout(500);
          const until = Date.now() + 30_000;
          let widgets: WidgetInfo[] = [];
          let pending = widgetSteps;
          while (Date.now() < until) {
            widgets = await listWidgets(doc, widgetSpec.api);
            pending = pendingWidgetSteps(widgetSteps, await readScenes(page, mode === 'cabinet', rule.scene));
            const firstPending = pending[0]?.testId;
            if (firstPending && findWidget(widgets, firstPending)) break;
            await page.waitForTimeout(500);
          }
          const firstPending = pending[0]?.testId;
          const widget = findWidget(widgets, firstPending);
          if (!widget) {
            throw new Error(`${widgetSpec.api}.list() has no ${firstPending} widget (scene: ${JSON.stringify(await readScenes(page, mode === 'cabinet', rule.scene))})`);
          }
          pendingWidgets = pending;
          const size = await canvasSizeIn(doc);
          widgetPoint = widgetCanvasPosition(widget, size);
          if (!widgetPoint || !size || !box) throw new Error('canvas widget has no measurable canvas box');
          const sx = size.cssWidth / size.internalWidth;
          const sy = size.cssHeight / size.internalHeight;
          const wb = widget.bounds!;
          box = {
            x: box.x + (wb.x ?? 0) * sx,
            y: box.y + (wb.y ?? 0) * sy,
            width: (wb.width ?? 0) * sx,
            height: (wb.height ?? 0) * sy,
          };
        }
        result.startControl.box = box;
        const geometric = isReachable(box, viewport, frameBox);
        // Hit-test the control's centre with the frame's own elementFromPoint
        // (coordinates are relative to the control's own document). Inside
        // the cabinet the frame scrolls independently, so scroll the control
        // into view first and then use its in-frame box.
        let hit: { inside: boolean; by?: string } | null = null;
        if (box && widgetPoint) {
          hit = await gameCanvas.evaluate((el, point) => {
            const r = el.getBoundingClientRect();
            const target = el.ownerDocument.elementFromPoint(r.left + point.x, r.top + point.y);
            if (!target) return { inside: false, by: 'nothing' };
            if (target === el || el.contains(target)) return { inside: true };
            const cls = typeof target.className === 'string' && target.className.trim()
              ? `.${target.className.trim().split(/\s+/).join('.')}` : '';
            return { inside: false, by: `${target.tagName.toLowerCase()}${target.id ? `#${target.id}` : ''}${cls}` };
          }, widgetPoint).catch(() => null);
        } else if (box) {
          hit = await handle.evaluate((el) => {
            const r = el.getBoundingClientRect();
            const target = el.ownerDocument.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            if (!target) return { inside: false, by: 'nothing' };
            if (target === el || el.contains(target)) return { inside: true };
            const cls = typeof target.className === 'string' && target.className.trim()
              ? `.${target.className.trim().split(/\s+/).join('.')}` : '';
            return { inside: false, by: `${target.tagName.toLowerCase()}${target.id ? `#${target.id}` : ''}${cls}` };
          }).catch(() => null);
        }
        result.startControl.hitTest = hit;
        result.startControl.blockedBy = geometric ? clickBlockedBy(hit) : null;
        result.startControl.reachable = geometric;
        result.startControl.computedReachability = geometric && result.startControl.blockedBy === null;
        const scrollBefore: Scroll = { top: await mainPageMetrics(page) };
        if (mode === 'cabinet') {
          scrollBefore.frame = await frameMetrics(page);
          if (!scrollBefore.frame) throw new Error('cabinet #game-frame metrics unreadable');
        }

        // The CRT screen is a top-frame element in cabinets; direct pages use
        // the first visible canvas, falling back to DOM game roots.
        const candidates = mode === 'cabinet' ? SCREEN_SELECTORS.cabinet
          : ranger ? ['canvas#canvas'] : SCREEN_SELECTORS.direct;
        let screenBox: Box | null = null;
        let screenLocator = null;
        for (const candidate of candidates) {
          const loc = page.locator(candidate).first();
          const b = await loc.boundingBox({ timeout: ranger ? 90_000 : 5000 }).catch(() => null);
          if (b && b.width > 0 && b.height > 0) { screenBox = b; screenLocator = loc; break; }
        }
        result.screenCoverage = screenCoverage(screenBox, viewport, frameBox);

        const hookBefore = await readHook(page, mode === 'cabinet', rule.hook);
        const scenesBefore = await readScenes(page, mode === 'cabinet', rule.scene);
        beforeShot = await pngShot(page, 60_000);
        if (beforeShot) { saveShot(beforeName, beforeShot); beforeCaptured = true; }
        if (!result.startControl.computedReachability) {
          throw new Error(result.startControl.blockedBy
            ? `start control unreachable: ${result.startControl.blockedBy}`
            : 'start control unreachable');
        }
        if (widgetSpec) {
          // Press each QA-listed canvas widget at its own mapped position,
          // waiting for the scene each press must open. A missing widget or a
          // scene that never opens is a failure, never a silent skip.
          for (const step of pendingWidgets) {
            const doc = await gameDoc(page, mode === 'cabinet');
            if (!doc) throw new Error('cabinet #game-frame missing for widget step');
            const widget = findWidget(await listWidgets(doc, widgetSpec.api), step.testId);
            if (!widget) throw new Error(`${widgetSpec.api}.list() has no ${step.testId} widget`);
            const size = await canvasSizeIn(doc);
            const point = widgetCanvasPosition(widget, size);
            if (!point) throw new Error('canvas widget has no measurable canvas box');
            await gameCanvas.click({ position: point, timeout: 30_000 });
            result.canvasPresses++;
            const until = Date.now() + 15_000;
            let scenes = await readScenes(page, mode === 'cabinet', rule.scene);
            while (!(Array.isArray(scenes) && scenes.includes(step.waitScene)) && Date.now() < until) {
              await page.waitForTimeout(500);
              scenes = await readScenes(page, mode === 'cabinet', rule.scene);
            }
            if (!(Array.isArray(scenes) && scenes.includes(step.waitScene))) {
              throw new Error(`pressing ${step.testId} did not reach ${step.waitScene} (active: ${JSON.stringify(scenes)})`);
            }
          }
          result.startControl.clicked = true;
        } else {
          for (let i = 0; i < steps.length; i++) {
            // No DOM fallback: a click Playwright cannot deliver (covered,
            // off-screen, timing out) is a blocked start control, not a pass.
            await handleAt(steps[i]).click({ timeout: clickTimeout });
            result.clickedSteps++;
            if (i + 1 < steps.length) {
              await handleAt(steps[i + 1]).waitFor({ state: 'visible', timeout: 120_000 });
              await page.waitForLoadState('networkidle', { timeout: 60_000 }).catch(() => {});
            }
          }
          result.startControl.clicked = true;
          const canvas = gameCanvas;
          const canvasBox = await canvas.boundingBox({ timeout: 10_000 }).catch(() => null);
          const positions = canvasClickPositions(game.slug, canvasBox);
          if (canvasClicksRequired(game.slug) && !positions.length) {
            throw new Error('canvas menu steps required but the canvas has no measurable box');
          }
          for (const position of positions) {
            await canvas.click({ position, timeout: 30_000 });
            result.canvasPresses++;
            await page.waitForTimeout(1200);
          }
        }
        for (const key of AFTER_START_KEYS[game.slug] ?? []) {
          await page.keyboard.press(key);
        }
        await page.waitForTimeout(1800);
        afterShot = await pngShot(page, 60_000);
        if (afterShot) { saveShot(afterName, afterShot); afterCaptured = true; }
        // Judge the end state: the declared hook value (or, for DOM games, the
        // start control being gone while the screen is still visible).
        let verdict;
        if (rule.hook) {
          // The game may report the end state a moment after the click (the
          // NES players reach `running` once the ROM's first frame slices in).
          const want = ((START_PROOF as Record<string, { values?: unknown[] }>)[game.slug]?.values ?? []) as unknown[];
          let hookAfter = await readHook(page, mode === 'cabinet', rule.hook);
          const until = Date.now() + 15_000;
          while (!(want.length ? want.includes(hookAfter) : hookAfter !== hookBefore) && Date.now() < until) {
            await page.waitForTimeout(500);
            hookAfter = await readHook(page, mode === 'cabinet', rule.hook);
          }
          verdict = startVerdict(game.slug, { hook: hookAfter, hookBefore });
        } else if (rule.scene) {
          let scenes = await readScenes(page, mode === 'cabinet', rule.scene);
          const want = ((START_PROOF as Record<string, { values?: string[] }>)[game.slug]?.values ?? []);
          const until = Date.now() + 15_000;
          while (!(Array.isArray(scenes) && scenes.some((scene) => want.includes(scene))) && Date.now() < until) {
            await page.waitForTimeout(500);
            scenes = await readScenes(page, mode === 'cabinet', rule.scene);
          }
          verdict = startVerdict(game.slug, { scenes, scenesBefore });
        } else {
          const primaryGone = !(await isVisible(handle));
          const screenVisible = screenLocator
            ? await isVisible(screenLocator)
            : Boolean(screenBox);
          verdict = startVerdict(game.slug, { startControlPresent: !primaryGone, screenVisible });
        }
        result.start = { ok: verdict.ok, why: verdict.why };
        result.startProved = verdict.ok;
        result.startProved = result.startProved && Boolean(beforeShot || afterShot);
        // Layout can change once a game starts (menus, fullscreen canvases).
        const scrollAfter: Scroll = { top: await mainPageMetrics(page).catch(() => undefined) };
        if (mode === 'cabinet') scrollAfter.frame = await frameMetrics(page);
        result.scroll = mergeScroll(scrollBefore, scrollAfter, mode === 'cabinet');
        result.sidewaysScroll = anySidewaysScroll(result.scroll);
      } catch (err) {
        result.error = redactSecrets(err instanceof Error ? err.message : String(err)).slice(0, 400);
        result.scroll = mergeScroll(
          { top: await mainPageMetrics(page).catch(() => ({ scrollWidth: NaN, innerWidth: NaN })) },
          {}, mode === 'cabinet',
        );
        result.sidewaysScroll = anySidewaysScroll(result.scroll);
        // Never overwrite an already captured "before"; a before that was never
        // captured is labelled by the missing file.
        if (!beforeCaptured) {
          beforeShot = await pngShot(page, 30_000).catch(() => null);
          if (beforeShot) saveShot(beforeName, beforeShot);
        }
        if (!afterCaptured) {
          const failureShot = await pngShot(page, 30_000).catch(() => null);
          if (failureShot) { saveShot(`${slug}-failure.png`, failureShot); result.after = `screenshots/${slug}-failure.png`; }
        }
        result.start = { ok: false, why: result.error ?? "error" };
        result.startProved = false;
      }
      // Body reads are bounded; a stalled stream cannot hang the next case.
      // The page is closed after this case, so a read still pending at the
      // deadline is a stalled stream: counted, never silently 0 bytes.
      // A dead browser invents nothing: settle only fails if the page is gone,
      // and then the byte count is incomplete rather than silently zero.
      let stillPending = 0;
      try {
        stillPending = await tracker.settle();
      } catch (err) {
        result.error ??= redactSecrets(`byte accounting interrupted: ${err instanceof Error ? err.message : String(err)}`).slice(0, 400);
        stillPending = 1;
      }
      result.consoleErrors = tracker.consoleErrors;
      result.failedRequests = tracker.failedRequests;
      result.httpErrors = tracker.httpErrors;
      result.bytes = tracker.bytes();
      result.incompleteBodyReads = tracker.incomplete() + stillPending;
      if (tracker.incompleteLog().length || stillPending) {
        result.incompleteBodyLog = [
          ...tracker.incompleteLog(),
          ...(stillPending ? [`${stillPending} body read(s) still pending after 20s`] : []),
        ];
      }
      if (tracker.mediaMissingSize().length) result.mediaWithoutDeclaredSize = tracker.mediaMissingSize();
      if (tracker.encodedFallback().urls > 0) result.encodedFallbackBytes = tracker.encodedFallback();
      // An incomplete byte sum cannot justify an over-budget verdict.
      result.overBudget = result.incompleteBodyReads === 0 && result.bytes > result.byteBudget;
      cases.push(result);
      log(result.error
        ? `  FAIL ${result.error}`
        : `  ${result.bytes} bytes, ${result.loadMs} ms, ${Math.round(result.screenCoverage * 100)}% screen, start ${result.start.ok ? 'verified' : `UNVERIFIED (${result.start.why})`}${result.incompleteBodyReads ? `, ${result.incompleteBodyReads} incomplete body read(s)` : ''}`);
      await context?.close().catch((err) => {
        // A crashed renderer can already have torn its context down; that is
        // not a reason to lose the rest of the matrix (the case's own error
        // is recorded; the next iteration opens a fresh context).
        log(`  context close failed after case: ${redactSecrets(err instanceof Error ? err.message : String(err)).slice(0, 200)}`);
      });
    }
  }
}
const { ok, reasons } = summarize(cases);
const rows: Array<{ label: string; before: string; after: string; detail: string }> = [];
const sheetEncoder = await encoderPage();
for (const c of cases) {
  const afterLabel = c.startProved ? 'after' : 'after (start not verified)';
  rows.push({
    label: `${c.game} · ${c.mode} · ${c.viewport}`,
    before: await thumbnail(join(OUT, c.before), sheetEncoder),
    after: await thumbnail(join(OUT, c.after), sheetEncoder),
    detail: `${budgetLine(c.game, c.bytes)} · load ${c.loadMs} ms · coverage ${Math.round(c.screenCoverage * 100)}% · start ${c.startControl.computedReachability ? 'reachable' : 'UNREACHABLE'}${c.startProved ? '' : ' · unverified'}${c.error ? ` · ${redactSecrets(c.error)}` : ''} · after: ${afterLabel}`,
  });
  log(`  sheet: ${c.game} ${c.mode} ${c.viewport}`);
}
await encoder?.close().catch(() => {});
await browser.close().catch(() => {});

const report = {
  generatedAt: new Date().toISOString(),
  base: redactUrl(opts.base),
  viewports: VIEWPORTS,
  note: 'Phone viewports are Chromium emulation; not tested on a real phone.',
  bytesMetric: 'decoded body bytes from response.body() for every response, except responses whose body Chromium evicted before the read: those are counted from the declared Content-Length or Chromium responseBodySize (transfer size, not decoded). Cases that used that fallback list it in encodedFallbackBytes; media streams are counted from their range Content-Length.',
  budgetPolicy: 'informational: over-budget games are recorded but do not change the exit code',
  budgets: Object.fromEntries(selected.map((g) => {
    const observed = cases.filter((c) => c.game === g.slug && c.incompleteBodyReads === 0).map((c) => c.bytes);
    return [g.slug, {
      bytesBudget: byteBudget(g.slug),
      observedMaxBytes: observed.length ? Math.max(...observed) : null,
      overBudget: observed.some((b) => b > byteBudget(g.slug)),
    }];
  })),
  ok,
  reasons: reasons.map(redactSecrets),
  cases,
};
safeWrite(OUT, 'audit-report.json', JSON.stringify(report, null, 2) + '\n');
safeWrite(OUT, 'contact-sheet.html', contactSheetHtml(rows, {
  base: redactUrl(opts.base),
  generatedAt: report.generatedAt,
  summary: `${cases.length} cases, ${ok ? 'all checks passed' : `${reasons.length} failure(s)`}; emulated phones only`,
}));
log(`\n${ok ? 'PASS' : 'FAIL'}: ${cases.length} case(s); report in ${OUT}`);
for (const reason of reasons) log(`  ✗ ${redactSecrets(reason)}`);
finish(ok ? 0 : 1);
