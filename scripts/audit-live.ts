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
import { chromium, type Page, type BrowserContext } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AFTER_START_KEYS, PRE_START_DISMISS, SCREEN_SELECTORS, START_PROOF, VIEWPORTS, anySidewaysScroll, bodyReadOutcome,
  budgetLine, byteBudget, canvasClickPositions, canvasClicksRequired, clickBlockedBy, contactSheetHtml,
  containedOutPath, isReachable, mergeScroll, parseArgs, redactSecrets, redactUrl,
  responseBytes, safeWrite, screenCoverage, startSteps, startVerdict, summarize, sumBytes,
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
};

const cases: Case[] = [];
const browser = await chromium.launch({ headless: true });

/** Attach failure tracking and byte accounting to a page. */
function track(page: Page) {
  const consoleErrors: string[] = [];
  const failedRequests: string[] = [];
  const httpErrors: string[] = [];
  const sizes: number[] = [];
  let incompleteBodyReads = 0;
  const pending = new Set<Promise<void>>();
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(redactSecrets(m.text()).slice(0, 400));
  });
  page.on('pageerror', (e) => consoleErrors.push(redactSecrets(`pageerror: ${e.message}`).slice(0, 400)));
  page.on('requestfailed', (r) => {
    failedRequests.push(`${redactUrl(r.url())} (${r.failure()?.errorText ?? 'failed'})`);
  });
  page.on('response', (r) => {
    if (r.status() >= 400) httpErrors.push(`${redactUrl(r.url())} (HTTP ${r.status()})`);
    // One metric for every response: decoded bytes from body(). A stalled or
    // failed read must neither hang the matrix nor pass as 0 bytes silently.
    const status = r.status();
    const task = r.body()
      .then((body) => {
        const n = responseBytes(body, r.headers()['content-length']);
        const outcome = bodyReadOutcome(status, n > 0 ? 'ok' : 'empty');
        if (outcome.bytes) sizes.push(n);
        if (outcome.incomplete) incompleteBodyReads++;
      })
      .catch(() => { incompleteBodyReads++; })
      .finally(() => { pending.delete(task); });
    pending.add(task);
  });
  return {
    consoleErrors, failedRequests, httpErrors,
    bytes: () => sumBytes(sizes),
    incomplete: () => incompleteBodyReads,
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

/** Downscale a PNG buffer to an embedded JPEG for the standalone sheet. */
async function thumbnail(shotPath: string, encoder: Page): Promise<string> {
  if (!existsSync(shotPath)) return 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
  const b64 = readFileSync(shotPath).toString('base64');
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
      const url = `${opts.base}${mode === 'cabinet' ? `/cabinet/${game.slug}/` : path}`;
      const slug = `${game.slug}-${mode}-${viewportName}`;
      const beforeName = `${slug}-before.png`;
      const afterName = `${slug}-after.png`;
      const steps = startSteps(game.slug, mode);
      const rule: { hook: string | null } = { hook: null };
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
          const dismissHandle = handleAt(dismiss);
          if (await isVisible(dismissHandle)) {
            await dismissHandle.click({ timeout: 30_000 });
            result.dismissed = dismiss;
            await page.waitForTimeout(1000);
          }
        }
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
        const geometric = isReachable(box, viewport, frameBox);
        // Hit-test the control's centre in its own document: elementFromPoint
        // sees overlays that geometry cannot. The cabinet frame is same-origin.
        // The cabinet iframe is same-origin, so the top-document point works
        // for both modes. frameBox is in the top document, box is the
        // element's own viewport box: add them.
        const hit = box
          ? await handle.evaluate((el, centre) => {
              const top = el.ownerDocument.elementFromPoint(centre.x, centre.y)
                ?? document.elementFromPoint(centre.x, centre.y);
              if (!top) return { inside: false, by: 'nothing' };
              const inside = top === el || el.contains(top) || el.contains(top.ownerDocument?.body ?? top);
              return inside ? { inside: true } : { inside: false, by: `${top.tagName.toLowerCase()}${top.id ? `#${top.id}` : ''}${typeof top.className === 'string' && top.className.trim() ? `.${top.className.trim().split(/\s+/).join('.')}` : ''}` };
            }, {
              x: box.x + box.width / 2,
              y: box.y + box.height / 2,
            }).catch(() => null)
          : null;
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
        const candidates = mode === 'cabinet' ? SCREEN_SELECTORS.cabinet : SCREEN_SELECTORS.direct;
        let screenBox: Box | null = null;
        let screenLocator = null;
        for (const candidate of candidates) {
          const loc = page.locator(candidate).first();
          const b = await loc.boundingBox({ timeout: 5000 }).catch(() => null);
          if (b && b.width > 0 && b.height > 0) { screenBox = b; screenLocator = loc; break; }
        }
        result.screenCoverage = screenCoverage(screenBox, viewport, frameBox);

        // Proof hook: the game's declared end state, read before and after input.
        const proofRule = (START_PROOF as Record<string, { hook?: string }>)[game.slug];
        rule.hook = proofRule?.hook ?? null;
        result.startProofHook = rule.hook;
        const hookBefore = await readHook(page, mode === 'cabinet', rule.hook);
        beforeShot = await pngShot(page, 60_000);
        if (beforeShot) { saveShot(beforeName, beforeShot); beforeCaptured = true; }
        if (!result.startControl.computedReachability) {
          throw new Error(result.startControl.blockedBy
            ? `start control unreachable: ${result.startControl.blockedBy}`
            : 'start control unreachable');
        }
        for (let i = 0; i < steps.length; i++) {
          // No DOM fallback: a click Playwright cannot deliver (covered,
          // off-screen, timing out) is a blocked start control, not a pass.
          await handleAt(steps[i]).click({ timeout: 30_000 });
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
          const hookAfter = await readHook(page, mode === 'cabinet', rule.hook);
          verdict = startVerdict(game.slug, { hook: hookAfter, hookBefore });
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
      const stillPending = await tracker.settle();
      result.consoleErrors = tracker.consoleErrors;
      result.failedRequests = tracker.failedRequests;
      result.httpErrors = tracker.httpErrors;
      result.bytes = tracker.bytes();
      result.incompleteBodyReads = tracker.incomplete() + stillPending;
      // An incomplete byte sum cannot justify an over-budget verdict.
      result.overBudget = result.incompleteBodyReads === 0 && result.bytes > result.byteBudget;
      cases.push(result);
      log(result.error
        ? `  FAIL ${result.error}`
        : `  ${result.bytes} bytes, ${result.loadMs} ms, ${Math.round(result.screenCoverage * 100)}% screen, start ${result.start.ok ? 'verified' : `UNVERIFIED (${result.start.why})`}${result.incompleteBodyReads ? `, ${result.incompleteBodyReads} incomplete body read(s)` : ''}`);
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
    before: await thumbnail(join(OUT, c.before), encoder),
    after: await thumbnail(join(OUT, c.after), encoder),
    detail: `${budgetLine(c.game, c.bytes)} · load ${c.loadMs} ms · coverage ${Math.round(c.screenCoverage * 100)}% · start ${c.startControl.computedReachability ? 'reachable' : 'UNREACHABLE'}${c.startProved ? '' : ' · unverified'}${c.error ? ` · ${redactSecrets(c.error)}` : ''} · after: ${afterLabel}`,
  });
  log(`  sheet: ${c.game} ${c.mode} ${c.viewport}`);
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
