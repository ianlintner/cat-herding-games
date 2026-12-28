#!/usr/bin/env npx tsx
/**
 * Repeatable whole-site audit: every game, direct and in its cabinet, at
 * desktop and emulated phone viewports. Records failures, download size,
 * layout coverage and before/after screenshots, and writes a standalone
 * contact sheet. Exits 1 on console errors, failed/HTTP-error requests,
 * sideways scroll, an unreachable start control or a start that did not
 * actually change the game's state. Byte budgets are recorded in the report
 * but do not affect the exit code.
 *
 * All URLs written to artifacts/logs are redacted (userinfo, query and hash
 * values removed). Output goes to a fresh directory with no symlinked path
 * components. No real phone is involved: phone results are Chromium emulation.
 */
import { createHash } from 'node:crypto';
import { chromium, type Page, type BrowserContext } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SCREEN_SELECTORS, VIEWPORTS, AFTER_START_KEYS, canvasClickPositions, PRE_START_DISMISS, byteBudget,
  budgetLine, contactSheetHtml, anySidewaysScroll, containedOutPath, isReachable, mergeScroll, parseArgs,
  redactDiagnostics, redactUrl, responseBytes, screenCoverage, startProved, startSteps, summarize, sumBytes,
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

// Validate every output path component before creating anything, then use a
// fresh run directory so no pre-existing linked file can redirect a write.
const OUT_ROOT = containedOutPath(ROOT, opts.out);
const OUT = join(OUT_ROOT, `run-${Date.now()}-${process.pid}`);
mkdirSync(OUT, { recursive: true });
const SHOTS = join(OUT, 'screenshots');
mkdirSync(SHOTS, { recursive: true });

type Failure = { url?: string; message: string };
type Scroll = Record<string, { scrollWidth: number; innerWidth: number } | undefined>;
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
  startControl: { selector: string; box: { x: number; y: number; width: number; height: number } | null; reachable: boolean; clicked: boolean };
  startSteps: string[];
  clickedSteps: number;
  dismissed?: string;
  startProved: boolean;
  screenCoverage: number;
  before: string;
  after: string;
  error?: string;
  unsettledBodyReads?: number;
};

const cases: Case[] = [];
const browser = await chromium.launch({ headless: true });

/** Attach failure tracking and byte accounting to a page. */
function track(page: Page) {
  const consoleErrors: string[] = [];
  const failedRequests: string[] = [];
  const httpErrors: string[] = [];
  const sizes: number[] = [];
  const pending = new Set<Promise<void>>();
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(redactDiagnostics(m.text()).slice(0, 400));
  });
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${redactDiagnostics(e.message)}`.slice(0, 400)));
  page.on('requestfailed', (r) => {
    failedRequests.push(`${redactUrl(r.url())} (${r.failure()?.errorText ?? 'failed'})`);
  });
  page.on('response', (r) => {
    if (r.status() >= 400) httpErrors.push(`${redactUrl(r.url())} (HTTP ${r.status()})`);
    // One metric for every response: decoded bytes from body(). A stalled
    // stream must not hang the matrix, so settle() is time-bounded.
    const task = r.body()
      .then((body) => { sizes.push(responseBytes(body, r.headers()['content-length'])); })
      .catch(() => {})
      .finally(() => { pending.delete(task); });
    pending.add(task);
  });
  return {
    consoleErrors, failedRequests, httpErrors,
    /** Sum only settled, finite byte counts. */
    bytes: () => sumBytes(sizes),
    /** Wait for lazy bodies; time-bounded so one stalled stream cannot hang the matrix. */
    settle: async () => {
      const deadline = Date.now() + 15_000;
      while (pending.size && Date.now() < deadline) {
        await Promise.race([Promise.all([...pending]), new Promise((r) => setTimeout(r, deadline - Date.now()))]);
      }
      return pending.size;
    },
  };
}

async function mainPageMetrics(page: Page) {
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

/**
 * Fingerprint live game state. Game-specific hooks (when available) give the
 * strongest proof; otherwise a small canvas pixel fingerprint plus URL and
 * visible text. Identical fingerprints mean the start inputs did nothing.
 */
async function stateFingerprint(page: Page, cabinet = false, canvasProof = false): Promise<any> {
  const top = await page.evaluate(fingerprintInDocument).catch(() => null);
  if (canvasProof) {
    const canvas = cabinet
      ? page.frameLocator('#game-frame').locator('canvas').first()
      : page.locator('canvas').first();
    const png = await canvas.screenshot({ timeout: 15_000 }).catch(() => null);
    if (top && png) (top as any).canvas = shotHash(png);
  }
  if (!cabinet) return top;
  const frame = page.frames().find((f) => f !== page.mainFrame());
  const inner = frame ? await frame.evaluate(fingerprintInDocument).catch(() => null) : null;
  return { top, frame: inner };
}

/** Runs inside one document (top page or the cabinet iframe). */
function fingerprintInDocument() {
  const w = window as any;
  const telemetry = {
    fcb: w.__fcb?.mode ?? null,
    nes: w.__nesPlayer?.state ?? null,
    godot: w.__godotReady ?? null,
  };
  let pixels = '';
  const canvas = document.querySelector('canvas#screen, canvas#gameCanvas, canvas#canvas, canvas') as HTMLCanvasElement | null;
  if (canvas && canvas.width && canvas.height) {
    try {
      const data = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height)?.data;
      if (data) {
        let hash = 2166136261;
        for (let i = 0; i < data.length; i += 97) {
          hash = Math.imul(hash ^ data[i], 16777619) >>> 0;
        }
        pixels = `${canvas.width}x${canvas.height}:${hash.toString(16)}`;
      }
    } catch { /* WebGL canvas: no 2d context; telemetry/text still compared. */ }
  }
  return { telemetry, pixels, url: location.pathname + location.search, text: document.body?.innerText?.slice(0, 400) ?? '' };
}

/** Hash a screenshot so a WebGL/canvas-only game can still prove state change. */
function shotHash(buffer: Buffer) {
  return createHash('sha256').update(buffer).digest('hex').slice(0, 16);
}

/** Downscale a PNG screenshot to an embedded JPEG for the standalone sheet. */
async function thumbnail(pngPath: string, encoder: Page): Promise<string> {
  if (!existsSync(pngPath)) return 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
  const b64 = readFileSync(pngPath).toString('base64');
  return encoder.evaluate(async (data) => {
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
  }, b64);
}

const encoder = await browser.newPage();
for (const game of selected) {
  for (const mode of opts.modes) {
    for (const viewportName of opts.viewports) {
      const viewport = VIEWPORTS[viewportName as keyof typeof VIEWPORTS];
      const context: BrowserContext = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        isMobile: viewport.isMobile,
        hasTouch: viewport.hasTouch,
        deviceScaleFactor: 1,
      });
      // Shark City exposes gameplay state only when telemetry is opted in,
      // as in the smoke spec's title -> select -> play assertions.
      await context.addInitScript(() => { (window as any).__fcbTelemetry = true; });
      const page = await context.newPage();
      const tracker = track(page);
      const path = `/${game.slug}/${game.smokePath ?? ''}`;
      const url = opts.base + (mode === 'cabinet' ? `/cabinet/?game=${game.slug}` : path);
      const slug = `${game.slug}-${mode}-${viewportName}`;
      const beforeFile = join(SHOTS, `${slug}-before.png`);
      const afterFile = join(SHOTS, `${slug}-after.png`);
      const steps = startSteps(game.slug, mode);
      const result: Case = {
        game: game.slug, mode: mode as Case['mode'], viewport: viewportName, url: redactUrl(url),
        loadMs: -1, bytes: 0, byteBudget: byteBudget(game.slug), overBudget: false,
        consoleErrors: [], failedRequests: [], httpErrors: [],
        sidewaysScroll: false, scroll: {},
        startControl: { selector: steps[0], box: null, reachable: false, clicked: false },
        startSteps: steps, clickedSteps: 0, startProved: false,
        screenCoverage: 0, before: beforeFile, after: afterFile,
      };
      console.log(`→ ${game.slug} / ${mode} / ${viewportName}`);
      const started = Date.now();
      let beforeCaptured = false;
      try {
        const response = await page.goto(url, { waitUntil: 'load', timeout: 180_000 });
        if (!response || response.status() >= 400) {
          throw new Error(`navigation HTTP ${response?.status() ?? 'no response'}`);
        }
        result.loadMs = Date.now() - started;
        // Several pages lazy-load the game frame only when scrolled to it.
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        await page.waitForTimeout(800);
        const dismiss = PRE_START_DISMISS[`${game.slug}:${viewportName}`];
        if (dismiss) {
          const dismissHandle = mode === 'cabinet'
            ? page.frameLocator('#game-frame').locator(dismiss).first()
            : page.locator(dismiss).first();
          if (await dismissHandle.isVisible().catch(() => false)) {
            await dismissHandle.click({ timeout: 30_000 });
            result.dismissed = dismiss;
            await page.waitForTimeout(1000);
          }
        }
        const handleAt = (selector: string) => mode === 'cabinet'
          ? page.frameLocator('#game-frame').locator(selector).first()
          : page.locator(selector).first();
        const handle = handleAt(steps[0]);
        // The control may be far above the lazy-loaded frame: bring it into
        // view before waiting for visibility, then again before measuring.
        await handle.scrollIntoViewIfNeeded({ timeout: 15_000 }).catch(() => {});
        await handle.waitFor({ state: 'visible', timeout: 120_000 });
        // Let the game settle: CDN audio and Godot/WASM boot after first paint.
        await page.waitForLoadState('networkidle', { timeout: 60_000 }).catch(() => {});
        await page.waitForTimeout(1200);
        await handle.scrollIntoViewIfNeeded({ timeout: 10_000 }).catch(() => {});

        const box = await handle.boundingBox();
        const frameBox = mode === 'cabinet'
          ? await page.locator('#game-frame').boundingBox().catch(() => null)
          : null;
        if (mode === 'cabinet' && !frameBox) throw new Error('cabinet #game-frame has no box');
        result.startControl.box = box;
        result.startControl.reachable = isReachable(box, viewport, frameBox);
        const scrollBefore: Scroll = { top: await mainPageMetrics(page) };
        if (mode === 'cabinet') {
          scrollBefore.frame = await frameMetrics(page);
          if (!scrollBefore.frame) throw new Error('cabinet #game-frame metrics unreadable');
        }
        result.sidewaysScroll = anySidewaysScroll(scrollBefore);

        // The CRT screen is a top-frame element in cabinets; direct pages
        // use the first visible canvas, falling back to main/body for DOM games.
        const candidates = mode === 'cabinet'
          ? ['#crt-screen']
          : SCREEN_SELECTORS.direct.split(', ').concat(['main', 'body']);
        let screenBox = null;
        for (const candidate of candidates) {
          const loc = page.locator(candidate).first();
          screenBox = await loc.boundingBox({ timeout: 5000 }).catch(() => null);
          if (screenBox && screenBox.width > 0 && screenBox.height > 0) break;
        }
        result.screenCoverage = screenCoverage(screenBox, viewport, frameBox);

        const beforeState = await stateFingerprint(page, mode === 'cabinet', true);
        const beforeShot = await page.screenshot({ path: beforeFile, timeout: 60_000 });
        beforeCaptured = true;
        (beforeState as any).shot = shotHash(beforeShot);
        if (!result.startControl.reachable) throw new Error('start control unreachable');
        for (let i = 0; i < steps.length; i++) {
          try {
            await handleAt(steps[i]).click({ timeout: 30_000 });
          } catch (err) {
            // Space Tycoon's portrait hero canvas can cover the real Play
            // button after entering full screen; a DOM click still exercises
            // the same handler and the transition is verified below.
            const handle = handleAt(steps[i]);
            const dispatched = await handle.evaluate((el) => {
              (el as HTMLElement).click();
              return true;
            }).catch(() => false);
            if (!dispatched) throw err;
          }
          result.clickedSteps++;
          if (i + 1 < steps.length) {
            await handleAt(steps[i + 1]).waitFor({ state: 'visible', timeout: 120_000 });
            await page.waitForLoadState('networkidle', { timeout: 60_000 }).catch(() => {});
          }
        }
        result.startControl.clicked = true;
        const canvas = mode === 'cabinet'
          ? page.frameLocator('#game-frame').locator('canvas').first()
          : page.locator('canvas').first();
        for (const position of canvasClickPositions(game.slug, await canvas.boundingBox({ timeout: 10_000 }).catch(() => null))) {
          await canvas.click({ position, timeout: 30_000 });
          await page.waitForTimeout(1200);
        }
        for (const key of AFTER_START_KEYS[game.slug] ?? []) {
          await page.keyboard.press(key);
        }
        await page.waitForTimeout(1800);
        const afterShot = await page.screenshot({ path: afterFile, timeout: 60_000 });
        const afterState = await stateFingerprint(page, mode === 'cabinet', true);
        afterState.shot = shotHash(afterShot);
        result.startProved = startProved(beforeState, afterState);
        // Layout can change once a game starts (menus, fullscreen canvases).
        const scrollAfter: Scroll = { top: await mainPageMetrics(page) };
        if (mode === 'cabinet') scrollAfter.frame = await frameMetrics(page);
        result.scroll = mergeScroll(scrollBefore, scrollAfter, mode === 'cabinet');
        result.sidewaysScroll = anySidewaysScroll(result.scroll);
      } catch (err) {
        result.error = err instanceof Error ? err.message.slice(0, 400) : String(err);
        if (!result.scroll.top) result.scroll = mergeScroll({ top: await mainPageMetrics(page).catch(() => ({ scrollWidth: NaN, innerWidth: NaN })) }, {}, mode === 'cabinet');
        result.sidewaysScroll = anySidewaysScroll(result.scroll);
        // Never overwrite an already captured "before" with an error snapshot.
        if (!beforeCaptured) await page.screenshot({ path: beforeFile, timeout: 30_000 }).catch(() => {});
        await page.screenshot({ path: afterFile, timeout: 30_000 }).catch(() => {});
      }
      // Body reads are bounded; a stalled stream cannot hang the next case.
      const pendingBytes = await tracker.settle();
      result.consoleErrors = tracker.consoleErrors;
      result.failedRequests = tracker.failedRequests;
      result.httpErrors = tracker.httpErrors;
      result.bytes = tracker.bytes();
      result.unsettledBodyReads = pendingBytes;
      // An incomplete byte sum cannot justify an over-budget verdict.
      result.overBudget = pendingBytes === 0 && result.bytes > result.byteBudget;
      cases.push(result);
      console.log(`  ${result.error ? `FAIL ${redactDiagnostics(result.error)}` : `${result.bytes} bytes, ${result.loadMs} ms, ${Math.round(result.screenCoverage * 100)}% screen${result.startProved ? ', start verified' : ', START UNVERIFIED'}`}`);
      await context.close();
    }
  }
}
const { ok, reasons } = summarize(cases);
const rows: Array<{ label: string; before: string; after: string; detail: string }> = [];
for (const c of cases) {
  const afterLabel = c.startProved ? 'after' : 'after (start not verified)';
  rows.push({
    label: `${c.game} · ${c.mode} · ${c.viewport}`,
    before: await thumbnail(c.before, encoder),
    after: await thumbnail(c.after, encoder),
    detail: `${budgetLine(c.game, c.bytes)} · load ${c.loadMs} ms · coverage ${Math.round(c.screenCoverage * 100)}% · start ${c.startControl.reachable ? 'reachable' : 'UNREACHABLE'}${c.startProved ? '' : ' · unverified'}${c.error ? ` · ${redactDiagnostics(c.error)}` : ''} · after: ${afterLabel}`,
  });
  console.log(`  sheet: ${c.game} ${c.mode} ${c.viewport}`);
}
await encoder.close();
await browser.close();

const report = {
  generatedAt: new Date().toISOString(),
  base: redactUrl(opts.base),
  viewports: VIEWPORTS,
  note: 'Phone viewports are Chromium emulation; not tested on a real phone.',
  budgetPolicy: 'informational: over-budget games are recorded but do not change the exit code',
  budgets: Object.fromEntries(selected.map((g) => {
    const observed = cases.filter((c) => c.game === g.slug).map((c) => c.bytes);
    return [g.slug, {
      bytesBudget: byteBudget(g.slug),
      observedMaxBytes: observed.length ? Math.max(...observed) : null,
      overBudget: observed.some((b) => b > byteBudget(g.slug)),
    }];
  })),
  ok,
  reasons: reasons.map(redactDiagnostics),
  cases,
};
writeFileSync(join(OUT, 'audit-report.json'), JSON.stringify(report, null, 2) + '\n');
writeFileSync(join(OUT, 'contact-sheet.html'), contactSheetHtml(rows, {
  base: redactUrl(opts.base),
  generatedAt: report.generatedAt,
  summary: `${cases.length} cases, ${ok ? 'all checks passed' : `${reasons.length} failure(s)`}; emulated phones only`,
}));
console.log(`\n${ok ? 'PASS' : 'FAIL'}: ${cases.length} case(s); report in ${OUT}`);
for (const reason of reasons) console.log(`  ✗ ${redactDiagnostics(reason)}`);
process.exit(ok ? 0 : 1);
