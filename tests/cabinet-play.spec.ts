import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const meta = JSON.parse(readFileSync(join(ROOT, 'site/cabinet/games-meta.json'), 'utf8'));
const games: { slug: string; title: string }[] = meta.games;

const NES = new Set(['cat-herding', '8bitspace', 'pawfall', 'guild-and-greed']);
// Void Relic is a DOM/SVG roguelike with a 16:9 layout, not a tall page game.
const WIDE = new Set(['nyan-noodle', 'primordial-swamp', 'shark-city-showdown', 'void-relic']);
const PAGE = new Set(['monster-league-arcade', 'space-tycoon', 'astrolog']);
const SIZES = [
  { width: 1366, height: 768 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
];

async function openGame(page: import('@playwright/test').Page, slug: string) {
  await page.goto(`/cabinet/?game=${slug}`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('body')).toHaveClass(/play-view/);
  // Wait for the metadata fetch and the correct iframe src, not just DOM ready.
  await expect
    .poll(() => page.evaluate(() => (window as any).__cabinetReady ?? false), { timeout: 30000 })
    .toBe(slug);
  await expect(page.locator('#game-frame')).toHaveAttribute('src', `/${slug}/`);
  await expect.poll(() => page.locator('#cabinet-viewport').getAttribute('data-play-sized')).toBe('1');
}

async function frameBox(page: import('@playwright/test').Page) {
  const box = await page.locator('#crt-screen').boundingBox();
  if (!box) throw new Error('#crt-screen is not visible');
  return box;
}

// The iframe must fill the CRT exactly (no default 300x150 box, no border) in
// every layout, including the <=960px and touch fallbacks.
async function expectGameFillsScreen(page: import('@playwright/test').Page, label: string) {
  const screen = await frameBox(page);
  const inner = await page.evaluate(() => {
    const frame = document.getElementById('game-frame') as HTMLIFrameElement;
    const rect = frame.getBoundingClientRect();
    const cs = getComputedStyle(frame);
    return {
      w: rect.width,
      h: rect.height,
      border: Math.max(
        parseFloat(cs.borderTopWidth),
        parseFloat(cs.borderRightWidth),
        parseFloat(cs.borderBottomWidth),
        parseFloat(cs.borderLeftWidth),
      ),
    };
  });
  expect(inner.border, `${label}: iframe has no border`).toBe(0);
  expect(inner.w, `${label}: iframe width matches #crt-screen`).toBeCloseTo(screen.width, 0);
  expect(inner.h, `${label}: iframe height matches #crt-screen`).toBeCloseTo(screen.height, 0);
  expect(screen.width, `${label}: screen has real size`).toBeGreaterThan(150);
  expect(screen.height, `${label}: screen has real size`).toBeGreaterThan(150);
}

test.describe('cabinet Play view (desktop)', () => {
  for (const { width, height } of SIZES) {
    test(`screen fills the window without page scroll at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      for (const game of games) {
        await openGame(page, game.slug);
        const box = await frameBox(page);
        const vp = page.viewportSize()!;
        const scroll = await page.evaluate(() => ({
          w: document.documentElement.scrollWidth,
          h: document.documentElement.scrollHeight,
        }));
        expect(scroll.w, `${game.slug}: no horizontal page scroll`).toBeLessThanOrEqual(vp.width);
        expect(scroll.h, `${game.slug}: no vertical page scroll`).toBeLessThanOrEqual(vp.height);
        const stage = await page.locator('#cabinet-viewport').boundingBox();
        expect(box.x, `${game.slug}: screen inside the stage`).toBeGreaterThanOrEqual(stage!.x - 2);
        expect(box.y, `${game.slug}: screen inside the stage`).toBeGreaterThanOrEqual(stage!.y - 2);
        expect(box.x + box.width, `${game.slug}: right edge inside stage`).toBeLessThanOrEqual(stage!.x + stage!.width + 2);
        expect(box.y + box.height, `${game.slug}: bottom edge inside stage`).toBeLessThanOrEqual(stage!.y + stage!.height + 2);
        // The whole stage (bezels, marquee, deck) must stay inside the window,
        // not just the document scroll box.
        expect(stage!.x, `${game.slug}: stage starts on screen`).toBeGreaterThanOrEqual(-2);
        expect(stage!.y, `${game.slug}: stage top on screen`).toBeGreaterThanOrEqual(-2);
        expect(stage!.x + stage!.width, `${game.slug}: stage right edge on screen`).toBeLessThanOrEqual(vp.width + 2);
        expect(stage!.y + stage!.height, `${game.slug}: stage bottom edge on screen`).toBeLessThanOrEqual(vp.height + 2);
        if (NES.has(game.slug)) {
          expect(box.height, `${game.slug}: NES screen height >= 78% of window`).toBeGreaterThanOrEqual(vp.height * 0.78);
          expect(box.width / box.height, `${game.slug}: NES 256:240 shape`).toBeCloseTo(256 / 240, 2);
        } else if (WIDE.has(game.slug)) {
          // Card criterion: 85% of stage width OR 78% of window height.
          const wide = box.width >= stage!.width * 0.85 || box.height >= vp.height * 0.78;
          expect(wide, `${game.slug}: wide screen fills width or height`).toBe(true);
          expect(box.width / box.height, `${game.slug}: 16:9 shape`).toBeCloseTo(16 / 9, 2);
        } else {
          expect(PAGE.has(game.slug), `${game.slug}: known page-style game`).toBe(true);
          expect(box.height, `${game.slug}: page-style screen is tall`).toBeGreaterThan(vp.height * 0.6);
        }
        await expectGameFillsScreen(page, `${game.slug} at ${width}x${height}`);
      }
    });
  }

  test('view choice persists and keeps focus inside the game', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    await openGame(page, 'cat-herding');
    const focused = () =>
      page.evaluate(() => {
        const frame = document.getElementById('game-frame') as HTMLIFrameElement;
        return document.activeElement === frame;
      });
    expect(await focused(), 'play starts with focus on the game iframe').toBe(true);
    await page.locator('#btn-view').click();
    await expect(page.locator('body')).toHaveClass(/full-cab/);
    expect(await focused(), 'full-cab keeps focus on the game iframe').toBe(true);
    await page.locator('#btn-view').click();
    await expect(page.locator('body')).toHaveClass(/play-view/);
    expect(await focused(), 'play keeps focus on the game iframe').toBe(true);
    await page.reload();
    await expect(page.locator('body')).toHaveClass(/play-view/);
  });

  test('keyboard events reach the game after switching views', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    await openGame(page, 'cat-herding');
    // Verify a real keydown lands in the iframe after both view switches.
    const probe = async () => {
      await page.evaluate(() => {
        const win = (document.getElementById('game-frame') as HTMLIFrameElement).contentWindow as any;
        if (!win.__cabinetKeysInstalled) {
          win.__cabinetKeysInstalled = true;
          win.__cabinetKeys = [];
          win.addEventListener('keydown', (e: KeyboardEvent) => win.__cabinetKeys.push(e.code));
        } else {
          win.__cabinetKeys.length = 0;
        }
      });
      await page.keyboard.press('Enter');
      await page.keyboard.press('KeyZ');
      return page.evaluate(() => {
        const win = (document.getElementById('game-frame') as HTMLIFrameElement).contentWindow as any;
        return win.__cabinetKeys as string[];
      });
    };
    expect(await probe()).toEqual(['Enter', 'KeyZ']);
    await page.locator('#btn-view').click();
    await expect(page.locator('body')).toHaveClass(/full-cab/);
    expect(await probe(), 'keys reach the game after switching to Full Cab').toEqual(['Enter', 'KeyZ']);
    await page.locator('#btn-view').click();
    await expect(page.locator('body')).toHaveClass(/play-view/);
    expect(await probe(), 'keys reach the game after returning to Play').toEqual(['Enter', 'KeyZ']);
  });

  test('gamepad input reaches the game after switching views', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    // A standard-mapping gamepad every frame sees through navigator.getGamepads
    // (addInitScript runs in the iframe too, with its own copy of the object).
    await page.addInitScript(() => {
      (window as any).__fakePad = {
        index: 0,
        id: 'cabinet-test-pad',
        connected: true,
        mapping: 'standard',
        axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
      };
      navigator.getGamepads = () => [(window as any).__fakePad, null, null, null];
    });
    await openGame(page, 'cat-herding');
    await page.keyboard.press('Enter'); // start the NES game
    await expect
      .poll(() =>
        page.evaluate(
          () => ((document.getElementById('game-frame') as HTMLIFrameElement).contentWindow as any).__nesPlayer?.state,
        ),
      )
      .toBe('running');
    // Record the NES controller calls the player makes, so we assert the gamepad
    // actually drives the emulator rather than only that focus is on the iframe.
    await page.evaluate(() => {
      const win = (document.getElementById('game-frame') as HTMLIFrameElement).contentWindow as any;
      win.__cabPadButtons = [];
      const proto = win.jsnes.Controller.prototype;
      const orig = proto.buttonDown;
      proto.buttonDown = function (key: number) {
        win.__cabPadButtons.push(key);
        return orig.call(this, key);
      };
    });
    const padStart = async () => {
      await page.evaluate(() => {
        const win = (document.getElementById('game-frame') as HTMLIFrameElement).contentWindow as any;
        win.__cabPadButtons.length = 0;
        win.__fakePad.buttons[9].pressed = true; // standard mapping START
      });
      await page.waitForTimeout(200);
      await page.evaluate(() => {
        const win = (document.getElementById('game-frame') as HTMLIFrameElement).contentWindow as any;
        win.__fakePad.buttons[9].pressed = false;
      });
      await page.waitForTimeout(200);
      return page.evaluate(
        () =>
          ((document.getElementById('game-frame') as HTMLIFrameElement).contentWindow as any).__cabPadButtons as number[],
      );
    };
    expect(await padStart(), 'gamepad START reaches the NES in Play').toContain(3);
    await page.locator('#btn-view').click();
    await expect(page.locator('body')).toHaveClass(/full-cab/);
    expect(await padStart(), 'gamepad START reaches the NES in Full Cab').toContain(3);
    await page.locator('#btn-view').click();
    await expect(page.locator('body')).toHaveClass(/play-view/);
    expect(await padStart(), 'gamepad START reaches the NES after returning to Play').toContain(3);
  });

  test('info rail collapses under 1500px with the NES key legend', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    await openGame(page, 'cat-herding');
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

  test('non-NES legends show configured keyboard bindings', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    await openGame(page, 'cat-herding');
    await page.evaluate(() => localStorage.setItem('chg-rail', 'open'));
    const legend = page.locator('#cab-legend');
    // Read the rendered <dt>key</dt><dd>action</dd> pairs so a row can only
    // pass by pairing the right key with the right action.
    const pairs = () =>
      page.evaluate(() => {
        const dl = document.getElementById('cab-legend')!;
        const dts = Array.from(dl.querySelectorAll('dt')).map((e) => e.textContent ?? '');
        const dds = Array.from(dl.querySelectorAll('dd')).map((e) => e.textContent ?? '');
        return dts.map((k, i) => [k, dds[i] ?? ''] as [string, string]);
      });

    // Monster League: configured controls (games-meta.json) → real keys.
    await openGame(page, 'monster-league-arcade');
    expect(await pairs()).toEqual([
      ['W S A D', 'Move'],
      ['J', 'A'],
      ['K', 'B'],
      ['L', 'C'],
      ['P', 'Start'],
    ]);

    // Primordial Swamp: CombatScene.bindActionKeys() binds exactly 1-4 with
    // A/D/S/F alternates; Enter starts/dismisses the title & how-to popups;
    // M mutes globally; menus/map are pointer-driven (the NAVIGATION key map
    // is never wired up, so no arrow/WASD "Navigate" row may appear).
    await openGame(page, 'primordial-swamp');
    expect(await pairs()).toEqual([
      ['1 / A', 'Attack'],
      ['2 / D', 'Defend'],
      ['3 / S', 'Ability'],
      ['4 / F', 'Flee'],
      ['Enter', 'Start / dismiss'],
      ['M', 'Mute'],
      ['Mouse / touch', 'Menus & map'],
    ]);
    const swampKeys = (await pairs()).map(([k]) => k).join(' | ');
    expect(swampKeys, 'no unwired navigation row').not.toMatch(/arrow|nav/i);

    await openGame(page, 'shark-city-showdown');
    expect(await pairs()).toEqual([
      ['W A S D', 'Move'],
      ['J', 'Attack'],
      ['K', 'Jump'],
      ['L', 'Special'],
      ['Enter', 'Start'],
    ]);

    // Nyan Noodle: ServiceScene adds SPACE, W, 1-6; ESC opens the Paused
    // overlay (audio/pause.ts) offering resume + audio settings.
    await openGame(page, 'nyan-noodle');
    expect(await pairs()).toEqual([
      ['Space / W', 'Heat broth'],
      ['Space', 'Stop noodles / Serve'],
      ['1 – 6', 'Add topping'],
      ['Esc', 'Pause / audio'],
    ]);

    await openGame(page, 'space-tycoon');
    expect(await pairs()).toEqual([['Mouse / touch', 'Tap, drag or click to play']]);
    await expect(legend, 'pointer-driven games get guidance').toContainText('Mouse / touch');
  });

  test('opening the rail keeps the cabinet stage full height', async ({ page }) => {
    for (const size of [{ width: 1366, height: 768 }, { width: 1000, height: 768 }]) {
      await page.setViewportSize(size);
      await page.goto('/cabinet/?game=cat-herding', { waitUntil: 'domcontentloaded' });
      await page.evaluate(() => localStorage.setItem('chg-rail', 'closed'));
      await openGame(page, 'cat-herding');
      const stageBefore = await page.locator('.cabinet-viewport').boundingBox();
      await page.locator('#rail-toggle').click();
      await expect(page.locator('#cab-info')).toBeVisible();
      await expect(page.locator('#rail-toggle')).toBeHidden();
      const stageAfter = await page.locator('.cabinet-viewport').boundingBox();
      const info = await page.locator('#cab-info').boundingBox();
      expect(stageAfter!.height, 'stage does not collapse when the rail opens').toBeGreaterThan(stageBefore!.height - 4);
      expect(info!.width, 'info stays a narrow right-hand rail').toBeLessThanOrEqual(300);
      expect(info!.x, 'info sits beside the stage, not below it').toBeGreaterThanOrEqual(stageAfter!.x + stageAfter!.width - 4);
    }
  });

  test('rail can be closed again and remembers the choice', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    await openGame(page, 'cat-herding');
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
    await expect.poll(() => page.evaluate(() => (window as any).__cabinetReady ?? false)).toBe('cat-herding');
    const screen = await frameBox(page);
    const viewport = await page.locator('.cabinet-viewport').boundingBox();
    expect(screen.x, 'touch CRT starts at the viewport edge').toBeLessThanOrEqual(viewport!.x + 4);
    expect(screen.width, 'touch CRT fills the viewport width').toBeGreaterThan(viewport!.width - 8);
    await expectGameFillsScreen(page, 'touch at 1366x768');
    await ctx.close();
  });

  // Phones (< 961px or touch) keep the edge-to-edge screen: the iframe fills
  // #crt-screen, and a saved Full Cab choice changes nothing.
  const PHONES = [
    { name: 'phone portrait', viewport: { width: 390, height: 664 } },
    { name: 'phone landscape', viewport: { width: 750, height: 342 } },
  ];
  for (const { name, viewport } of PHONES) {
    test(`${name}: game iframe fills the CRT whatever view is saved`, async ({ browser }) => {
      const ctx = await browser.newContext({ viewport, hasTouch: true, isMobile: true });
      const page = await ctx.newPage();
      await page.goto('/cabinet/?game=nyan-noodle', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('body')).toHaveClass(/touch-ui/);
      await expect.poll(() => page.evaluate(() => (window as any).__cabinetReady ?? false)).toBe('nyan-noodle');
      await expectGameFillsScreen(page, `${name} (default)`);
      const before = await frameBox(page);
      await page.evaluate(() => localStorage.setItem('chg-view', 'full-cab'));
      await page.reload();
      await expect.poll(() => page.evaluate(() => (window as any).__cabinetReady ?? false)).toBe('nyan-noodle');
      await expect(page.locator('body')).not.toHaveClass(/full-cab/);
      await expect(page.locator('body')).not.toHaveClass(/play-view/);
      await expectGameFillsScreen(page, `${name} (saved Full Cab)`);
      const after = await frameBox(page);
      expect(after.width, `${name}: saved Full Cab leaves the screen width alone`).toBeCloseTo(before.width, 0);
      expect(after.height, `${name}: saved Full Cab leaves the screen height alone`).toBeCloseTo(before.height, 0);
      await ctx.close();
    });
  }

  test('narrow desktop keeps the edge-to-edge screen whatever view is saved', async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 600 });
    await page.goto('/cabinet/?game=cat-herding', { waitUntil: 'domcontentloaded' });
    await expect.poll(() => page.evaluate(() => (window as any).__cabinetReady ?? false)).toBe('cat-herding');
    const stage = await page.locator('.cabinet-viewport').boundingBox();
    const before = await frameBox(page);
    expect(before.width, 'NES screen fills the narrow stage').toBeGreaterThan(stage!.width - 8);
    await expectGameFillsScreen(page, 'narrow 800x600 (default)');
    // Below 961px the view toggle is hidden and Play/Full Cab do not exist;
    // a saved Full Cab choice must never shrink the edge-to-edge screen, and
    // the view classes must not leak into this fallback layout.
    await expect(page.locator('body')).not.toHaveClass(/play-view/);
    await page.evaluate(() => localStorage.setItem('chg-view', 'full-cab'));
    await page.reload();
    await expect.poll(() => page.evaluate(() => (window as any).__cabinetReady ?? false)).toBe('cat-herding');
    await expect(page.locator('body')).not.toHaveClass(/full-cab/);
    await expect(page.locator('body')).not.toHaveClass(/play-view/);
    const after = await frameBox(page);
    expect(after.width, 'Full Cab does not shrink the narrow screen').toBeGreaterThan(stage!.width - 8);
    expect(after.height, 'fallback screen geometry is identical to the default view').toBeCloseTo(before.height, 0);
    await expectGameFillsScreen(page, 'narrow 800x600 (saved Full Cab)');
  });

  test('full-cab round trip restores the Play screen geometry after reload', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    await openGame(page, 'cat-herding');
    await page.evaluate(() => localStorage.setItem('chg-view', 'full-cab'));
    await page.reload();
    await expect(page.locator('body')).toHaveClass(/full-cab/);
    await page.locator('#btn-view').click();
    await expect(page.locator('body')).toHaveClass(/play-view/);
    await expect.poll(async () => (await frameBox(page)).height).toBeGreaterThanOrEqual(SIZES[0].height * 0.78);
    await expect(page.locator('#play-marquee')).toBeVisible();
    await expect(page.locator('.play-deck')).toBeVisible();
  });

  test('closed rail can be reopened and closed again on a wide desktop', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await openGame(page, 'cat-herding');
    await page.evaluate(() => localStorage.setItem('chg-rail', 'closed'));
    await page.reload();
    await expect(page.locator('body')).toHaveClass(/rail-collapsed/);
    await expect(page.locator('#rail-toggle')).toBeVisible();
    await page.locator('#rail-toggle').click();
    await expect(page.locator('body')).toHaveClass(/rail-open/);
    await expect(page.locator('#cab-legend')).toBeVisible();
    await expect(page.locator('#rail-close')).toBeVisible();
    await page.locator('#rail-close').click();
    await expect(page.locator('body')).not.toHaveClass(/rail-open/);
  });

  test('Void Relic is playable by tapping cards in the cabinet and on a phone', async ({ page }) => {
    for (const viewport of [{ width: 1366, height: 768 }, { width: 390, height: 844 }]) {
      await page.setViewportSize({ width: 1366, height: 768 });
      await openGame(page, 'void-relic');
      // Phone layout is applied after load, as in the existing viewport tests.
      await page.setViewportSize(viewport);
      await expect(page.locator('#game-frame')).toBeVisible();
      const frame = page.frameLocator('#game-frame');
      await expect(frame.getByRole('button', { name: 'New Run', exact: true })).toBeVisible();
      await frame.getByRole('button', { name: 'New Run', exact: true }).click();
      await frame.locator('button.map-node.reachable').first().click();
      await expect(frame.getByRole('button', { name: /End Turn/ })).toBeVisible();
      // The cabinet iframe is same-origin, so the game's own scoped key is visible.
      const frameKeys = await frame.locator('body').evaluate(() => Object.keys(localStorage));
      expect(frameKeys, `save in ${viewport.width}x${viewport.height}`).toContain('void-relic.save.v1');
    }
  });

  test('before/after screenshots of all 11 games at 1366x768', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    for (const game of games) {
      await openGame(page, game.slug);
      await page.waitForTimeout(900);
      await page.screenshot({ path: `test-results/cabinet-play-${game.slug}-1366x768-after.png` });
      await page.locator('#btn-view').click();
      await expect(page.locator('body')).toHaveClass(/full-cab/);
      await page.waitForTimeout(400);
      await page.screenshot({ path: `test-results/cabinet-fullcab-${game.slug}-1366x768-before.png` });
      await page.locator('#btn-view').click();
      await expect(page.locator('body')).toHaveClass(/play-view/);
    }
  });
});
