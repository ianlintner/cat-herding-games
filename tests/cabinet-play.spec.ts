import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const meta = JSON.parse(readFileSync(join(ROOT, 'site/cabinet/games-meta.json'), 'utf8'));
const games: { slug: string; title: string }[] = meta.games;

const NES = new Set(['cat-herding', '8bitspace', 'pawfall', 'guild-and-greed']);
const WIDE = new Set(['nyan-noodle', 'primordial-swamp', 'shark-city-showdown']);
const PAGE = new Set(['monster-league-arcade', 'space-tycoon', 'astrolog']);
const SIZES = [
  { width: 1366, height: 768 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
];

async function frameBox(page: import('@playwright/test').Page) {
  const box = await page.locator('#crt-screen').boundingBox();
  if (!box) throw new Error('#crt-screen is not visible');
  return box;
}

test.describe('cabinet Play view (desktop)', () => {
  for (const { width, height } of SIZES) {
    test(`screen fills the window without page scroll at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      for (const game of games) {
        await page.goto(`/cabinet/?game=${game.slug}`, { waitUntil: 'domcontentloaded' });
        await expect(page.locator('body')).toHaveClass(/play-view/);
        const box = await frameBox(page);
        const vp = page.viewportSize()!;
        const scroll = await page.evaluate(() => ({
          w: document.documentElement.scrollWidth,
          h: document.documentElement.scrollHeight,
        }));
        expect(scroll.w, `${game.slug}: no horizontal page scroll`).toBeLessThanOrEqual(vp.width);
        expect(scroll.h, `${game.slug}: no vertical page scroll`).toBeLessThanOrEqual(vp.height);
        if (NES.has(game.slug)) {
          expect(box.height, `${game.slug}: NES screen height >= 78% of window`).toBeGreaterThanOrEqual(vp.height * 0.78);
          expect(box.width / box.height, `${game.slug}: NES 256:240 shape`).toBeCloseTo(256 / 240, 2);
        } else if (WIDE.has(game.slug)) {
          const stage = await page.locator('#cabinet-viewport').boundingBox();
          expect(box.height, `${game.slug}: wide screen height >= 78% of window`).toBeGreaterThanOrEqual(vp.height * 0.78);
          expect(box.width, `${game.slug}: wide screen width >= 85% of stage`).toBeGreaterThanOrEqual(stage!.width * 0.85);
          expect(box.width / box.height, `${game.slug}: 16:9 shape`).toBeCloseTo(16 / 9, 2);
        } else {
          expect(PAGE.has(game.slug), `${game.slug}: known page-style game`).toBe(true);
          expect(box.height, `${game.slug}: page-style screen is tall`).toBeGreaterThan(vp.height * 0.6);
        }
      }
    });
  }

  test('view choice persists and keeps focus inside the game', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    await page.goto('/cabinet/?game=cat-herding', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('body')).toHaveClass(/play-view/);
    await page.locator('#btn-view').click();
    await expect(page.locator('body')).toHaveClass(/full-cab/);
    const focused = () =>
      page.evaluate(() => {
        const frame = document.getElementById('game-frame') as HTMLIFrameElement;
        return document.activeElement === frame;
      });
    expect(await focused(), 'full-cab keeps focus on the game iframe').toBe(true);
    await page.locator('#btn-view').click();
    await expect(page.locator('body')).toHaveClass(/play-view/);
    expect(await focused(), 'play keeps focus on the game iframe').toBe(true);
    await page.reload();
    await expect(page.locator('body')).toHaveClass(/play-view/);
  });

  test('info rail collapses under 1500px with the NES key legend', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    await page.goto('/cabinet/?game=cat-herding', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('body')).toHaveClass(/rail-collapsed/);
    await expect(page.locator('#rail-toggle')).toBeVisible();
    await page.locator('#rail-toggle').click();
    await expect(page.locator('#cab-legend')).toBeVisible();
    for (const text of ['Arrows', 'X', 'A', 'Z', 'B', 'Enter', 'Start', 'Shift', 'Select']) {
      await expect(page.locator('#cab-legend')).toContainText(text);
    }
    await page.reload();
    await expect(page.locator('body')).toHaveClass(/rail-open/);
    await expect(page.locator('#cab-legend')).toBeVisible();
  });

  test('rail can be closed again and remembers the choice', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    await page.goto('/cabinet/?game=cat-herding', { waitUntil: 'domcontentloaded' });
    await page.locator('#rail-toggle').click();
    await expect(page.locator('body')).toHaveClass(/rail-open/);
    await expect(page.locator('#rail-close')).toBeVisible();
    await page.locator('#rail-close').click();
    await expect(page.locator('body')).toHaveClass(/rail-collapsed/);
    await expect(page.locator('#rail-toggle')).toBeVisible();
    await page.reload();
    await expect(page.locator('body')).toHaveClass(/rail-collapsed/);
    await expect(page.locator('body')).not.toHaveClass(/rail-open/);
  });

  test('touch layout at desktop width uses the full viewport, not Play sizing', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: SIZES[0], hasTouch: true, isMobile: false });
    const page = await ctx.newPage();
    await page.goto('/cabinet/?game=cat-herding', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('body')).toHaveClass(/touch-ui/);
    const screen = await frameBox(page);
    const viewport = await page.locator('.cabinet-viewport').boundingBox();
    expect(screen.x, 'touch CRT starts at the viewport edge').toBeLessThanOrEqual(viewport!.x + 4);
    expect(screen.width, 'touch CRT fills the viewport width').toBeGreaterThan(viewport!.width - 8);
    await ctx.close();
  });

  test('full-cab round trip restores the Play screen geometry after reload', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    await page.goto('/cabinet/?game=cat-herding', { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => localStorage.setItem('chg-view', 'full-cab'));
    await page.reload();
    await expect(page.locator('body')).toHaveClass(/full-cab/);
    await page.locator('#btn-view').click();
    await expect(page.locator('body')).toHaveClass(/play-view/);
    await expect.poll(async () => (await frameBox(page)).height).toBeGreaterThanOrEqual(SIZES[0].height * 0.78);
    await expect(page.locator('#play-marquee')).toBeVisible();
    await expect(page.locator('.play-deck')).toBeVisible();
  });

  test('closed rail can be reopened on a wide desktop', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto('/cabinet/?game=cat-herding', { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => localStorage.setItem('chg-rail', 'closed'));
    await page.reload();
    await expect(page.locator('body')).toHaveClass(/rail-collapsed/);
    await expect(page.locator('#rail-toggle')).toBeVisible();
    await page.locator('#rail-toggle').click();
    await expect(page.locator('body')).toHaveClass(/rail-open/);
    await expect(page.locator('#cab-legend')).toBeVisible();
  });

  test('screenshots of all 10 games at 1366x768', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    for (const game of games) {
      await page.goto(`/cabinet/?game=${game.slug}`, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('body')).toHaveClass(/play-view/);
      await page.waitForTimeout(900);
      await page.screenshot({ path: `test-results/cabinet-play-${game.slug}-1366x768.png` });
    }
  });
});
