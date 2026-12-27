#!/usr/bin/env npx tsx
/**
 * Repeatable whole-site audit: every game, direct and in its cabinet, at
 * desktop and emulated phone viewports. Records failures, download size,
 * layout coverage and before/after screenshots, and writes a standalone
 * contact sheet. Exits 1 on console errors, failed/HTTP-error requests,
 * sideways scroll or an unreachable start control. Byte budgets are recorded
 * in the report but do not affect the exit code.
 *
 * No real phone is involved: phone results are Chromium emulation only.
 */
import { chromium, type Page, type BrowserContext } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SCREEN_SELECTORS, VIEWPORTS, AFTER_START_KEYS, canvasClickPositions, PRE_START_DISMISS, byteBudget,
  budgetLine, contactSheetHtml, hasSidewaysScroll, isReachable, parseArgs,
  screenCoverage, startSteps, summarize, sumBytes,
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

const OUT = resolve(ROOT, opts.out);
const SHOTS = join(OUT, 'screenshots');
mkdirSync(SHOTS, { recursive: true });

type Failure = { url?: string; message: string };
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
  scroll: { top?: { scrollWidth: number; innerWidth: number }; frame?: { scrollWidth: number; innerWidth: number } };
  startControl: { selector: string; box: { x: number; y: number; width: number; height: number } | null; reachable: boolean; clicked: boolean };
  startSteps: string[];
  clickedSteps: number;
  dismissed?: string;
  screenCoverage: number;
  before: string;
  after: string;
  error?: string;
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
    if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 400));
  });
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`.slice(0, 400)));
  page.on('requestfailed', (r) => {
    failedRequests.push(`${r.url()} (${r.failure()?.errorText ?? 'failed'})`);
  });
  page.on('response', (r) => {
    if (r.status() >= 400) httpErrors.push(`${r.url()} (HTTP ${r.status()})`);
    const length = Number(r.headers()['content-length']);
    if (Number.isFinite(length) && length > 0) {
      sizes.push(length);
    } else {
      // Chunked responses have no content-length; count the actual body.
      // Keep the promise: bytes() must not be read while it is still pending,
      // or chunked WASM/clip downloads are under-counted in the report.
      const task = r.body().then((body) => { sizes.push(body.byteLength); })
        .catch(() => {}).finally(() => { pending.delete(task); });
      pending.add(task);
    }
  });
  return {
    consoleErrors, failedRequests, httpErrors,
    /** Sum only finite byte counts; call after settle(). */
    bytes: () => sumBytes(sizes),
    settle: async () => {
      // New responses can arrive while we wait (lazy assets, audio CDNs).
      while (pending.size) await Promise.all([...pending]);
    },
  };
}

async function mainPageMetrics(page: Page) {
  return page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
}

async function frameMetrics(page: Page) {
  const frame = page.frames().find((f) => f !== page.mainFrame());
  if (!frame) return undefined;
  return frame.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  })).catch(() => undefined);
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
      const page = await context.newPage();
      const tracker = track(page);
      const path = `/${game.slug}/${game.smokePath ?? ''}`;
      const url = opts.base + (mode === 'cabinet' ? `/cabinet/?game=${game.slug}` : path);
      const slug = `${game.slug}-${mode}-${viewportName}`;
      const beforeFile = join(SHOTS, `${slug}-before.png`);
      const afterFile = join(SHOTS, `${slug}-after.png`);
      const steps = startSteps(game.slug, mode);
      const result: Case = {
        game: game.slug, mode: mode as Case['mode'], viewport: viewportName, url,
        loadMs: -1, bytes: 0, byteBudget: byteBudget(game.slug), overBudget: false,
        consoleErrors: [], failedRequests: [], httpErrors: [],
        sidewaysScroll: false, scroll: {},
        startControl: { selector: steps[0], box: null, reachable: false, clicked: false },
        startSteps: steps, clickedSteps: 0,
        screenCoverage: 0, before: beforeFile, after: afterFile,
      };
      console.log(`→ ${game.slug} / ${mode} / ${viewportName}`);
      const started = Date.now();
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
        result.startControl.box = box;
        result.startControl.reachable = isReachable(box, viewport, frameBox);
        result.scroll.top = await mainPageMetrics(page);
        if (mode === 'cabinet') result.scroll.frame = await frameMetrics(page);
        result.sidewaysScroll = hasSidewaysScroll(result.scroll.top) ||
          (result.scroll.frame ? hasSidewaysScroll(result.scroll.frame) : false);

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
        result.screenCoverage = screenCoverage(screenBox, viewport);

        await page.screenshot({ path: beforeFile, timeout: 60_000 });
        if (result.startControl.reachable) {
          for (let i = 0; i < steps.length; i++) {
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
          for (const position of canvasClickPositions(game.slug, await canvas.boundingBox({ timeout: 10_000 }).catch(() => null))) {
            await canvas.click({ position, timeout: 30_000 });
            await page.waitForTimeout(1200);
          }
          for (const key of AFTER_START_KEYS[game.slug] ?? []) {
            await page.keyboard.press(key);
          }
          await page.waitForTimeout(1800);
        }
        await page.screenshot({ path: afterFile, timeout: 60_000 });
      } catch (err) {
        result.error = err instanceof Error ? err.message.slice(0, 400) : String(err);
        // Always leave both shots in the sheet so a broken run is inspectable.
        await page.screenshot({ path: beforeFile, timeout: 30_000 }).catch(() => {});
        await page.screenshot({ path: afterFile, timeout: 30_000 }).catch(() => {});
      }
      // All chunked body reads must settle before bytes/budgets are frozen.
      await tracker.settle();
      result.consoleErrors = tracker.consoleErrors;
      result.failedRequests = tracker.failedRequests;
      result.httpErrors = tracker.httpErrors;
      result.bytes = tracker.bytes();
      result.overBudget = result.bytes > result.byteBudget;
      cases.push(result);
      console.log(`  ${result.error ? `FAIL ${result.error}` : `${result.bytes} bytes, ${result.loadMs} ms, ${Math.round(result.screenCoverage * 100)}% screen`}`);
      await context.close();
    }
  }
}
const { ok, reasons } = summarize(cases);
const rows: Array<{ label: string; before: string; after: string; detail: string }> = [];
for (const c of cases) {
  rows.push({
    label: `${c.game} · ${c.mode} · ${c.viewport}`,
    before: await thumbnail(c.before, encoder),
    after: await thumbnail(c.after, encoder),
    detail: `${budgetLine(c.game, c.bytes)} · load ${c.loadMs} ms · coverage ${Math.round(c.screenCoverage * 100)}% · start ${c.startControl.reachable ? 'reachable' : 'UNREACHABLE'}${c.error ? ` · ${c.error}` : ''}`,
  });
  console.log(`  sheet: ${c.game} ${c.mode} ${c.viewport}`);
}
await encoder.close();
await browser.close();

const report = {
  generatedAt: new Date().toISOString(),
  base: opts.base,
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
  reasons,
  cases,
};
writeFileSync(join(OUT, 'audit-report.json'), JSON.stringify(report, null, 2) + '\n');
writeFileSync(join(OUT, 'contact-sheet.html'), contactSheetHtml(rows, {
  base: opts.base,
  generatedAt: report.generatedAt,
  summary: `${cases.length} cases, ${ok ? 'all checks passed' : `${reasons.length} failure(s)`}; emulated phones only`,
}));
console.log(`\n${ok ? 'PASS' : 'FAIL'}: ${cases.length} case(s); report in ${OUT}`);
for (const reason of reasons) console.log(`  ✗ ${reason}`);
process.exit(ok ? 0 : 1);
