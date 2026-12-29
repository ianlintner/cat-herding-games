import { expect, test, devices } from '@playwright/test';

// Phone-sized Cabinet Mode: the on-screen controller must appear, fit on screen
// next to a large CRT, and drive the game inside the iframe.
test.use({ ...devices['Pixel 7'] });

type Box = { x: number; y: number; width: number; height: number };

async function box(page: import('@playwright/test').Page, sel: string): Promise<Box> {
  const b = await page.locator(sel).boundingBox();
  if (!b) throw new Error(`${sel} not visible`);
  return b;
}

function inside(b: Box, vw: number, vh: number) {
  return b.x >= 0 && b.y >= 0 && b.x + b.width <= vw + 1 && b.y + b.height <= vh + 1;
}

function overlaps(a: Box, b: Box) {
  return a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1;
}

async function recordKeys(page: import('@playwright/test').Page) {
  await page.evaluate(() => {
    const w = (document.getElementById('game-frame') as HTMLIFrameElement).contentWindow as Window & {
      __padKeys?: string[];
    };
    w.__padKeys = [];
    w.addEventListener('keydown', (e) => w.__padKeys!.push(`${e.code}/${e.key}/${e.keyCode}`));
  });
}

async function keys(page: import('@playwright/test').Page): Promise<string[]> {
  return page.evaluate(
    () =>
      ((document.getElementById('game-frame') as HTMLIFrameElement).contentWindow as Window & { __padKeys: string[] })
        .__padKeys,
  );
}

async function touch(page: import('@playwright/test').Page, x: number, y: number, holdMs = 120) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await page.waitForTimeout(holdMs);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

for (const orientation of ['portrait', 'landscape'] as const) {
  test(`NES cabinet controller fits and drives the game (${orientation})`, async ({ page }) => {
    const vp = orientation === 'portrait' ? { width: 412, height: 839 } : { width: 839, height: 412 };
    await page.setViewportSize(vp);
    await page.goto('/cabinet/?game=8bitspace');
    await expect(page.locator('#pad')).toBeVisible();
    await expect(page.locator('#pad-buttons [data-code]')).toHaveCount(2);
    await expect(page.locator('#pad-meta [data-code]')).toHaveCount(2);
    await page.waitForFunction(() => {
      const w = (document.getElementById('game-frame') as HTMLIFrameElement).contentWindow as Window & {
        __nesPlayer?: { state: string };
      };
      return w?.__nesPlayer?.state === 'ready';
    });

    const screen = await box(page, '#cabinet-viewport');
    for (const sel of ['#cabinet-viewport', '#pad-stick', '#pad-buttons', '#pad-meta']) {
      expect(inside(await box(page, sel), vp.width, vp.height), `${sel} on screen`).toBe(true);
    }
    for (const sel of ['#pad-stick', '#pad-buttons', '#pad-meta']) {
      expect(overlaps(await box(page, sel), screen), `${sel} must not cover the CRT`).toBe(false);
    }
    // The CRT gets most of the width (portrait) or height (landscape).
    if (orientation === 'portrait') expect(screen.width).toBeGreaterThan(vp.width * 0.9);
    else expect(screen.height).toBeGreaterThan(vp.height * 0.75);

    await recordKeys(page);
    const start = await box(page, '#pad-meta [data-code=Enter]');
    await touch(page, start.x + start.width / 2, start.y + start.height / 2);
    const stick = await box(page, '#pad-stick');
    await touch(page, stick.x + stick.width * 0.85, stick.y + stick.height * 0.15, 250); // up-right
    const a = await box(page, '#pad-buttons [data-code=KeyX]');
    await touch(page, a.x + a.width / 2, a.y + a.height / 2);

    const got = await keys(page);
    expect(got).toContain('Enter/Enter/13');
    expect(got).toContain('ArrowUp/ArrowUp/38');
    expect(got).toContain('ArrowRight/ArrowRight/39');
    expect(got).toContain('KeyX/x/88');
    // Start on the pad boots the emulator.
    await page.waitForFunction(() => {
      const w = (document.getElementById('game-frame') as HTMLIFrameElement).contentWindow as Window & {
        __nesPlayer?: { state: string; frames: number };
      };
      return w?.__nesPlayer?.state === 'running' && w.__nesPlayer.frames > 30;
    });
    await page.screenshot({ path: `test-results/pad-8bitspace-${orientation}.png` });
  });
}

test('football keeps its own touch deck; the hub pad stays hidden', async ({ page, browser }) => {
  // The game ships a portrait/landscape touch deck of its own. Adding the hub
  // pad underneath it left only a sliver of the game-select menu visible, so
  // games.json no longer declares `controls` for this game.
  const ctx = await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true });
  page = await ctx.newPage();
  await page.goto('/cabinet/?game=monster-league-arcade');
  await expect(page.locator('#pad')).toBeHidden();
  const frame = page.frameLocator('#game-frame');
  await frame.getByText('Play Football', { exact: false }).first().click();
  await page.waitForFunction(() => window.frames[0]?.location.pathname.includes('/football/'), null, { timeout: 20_000 });
  const kickoff = frame.getByText('KICK OFF', { exact: false }).first();
  await kickoff.waitFor({ timeout: 30_000 });
  await kickoff.click();
  await expect.poll(() => page.evaluate(() => (window.frames[0] as any).__mlf?.mode ?? null), { timeout: 30_000 }).toBe('PICK');
  const gotIt = frame.getByRole('button', { name: /GOT IT/i });
  if (await gotIt.count()) await gotIt.first().click();
  await expect(frame.locator('[data-testid=touch-controls]')).toBeVisible();
  // Contextual buttons appear as a play develops; C (hike) is always available.
  await expect(frame.locator('[data-testid=touch-C]')).toBeVisible();
  for (const id of ['touch-A', 'touch-up', 'touch-left', 'touch-START']) {
    await expect(frame.locator(`[data-testid=${id}]`)).toHaveCount(1);
  }
  const c = frame.locator('[data-testid=touch-C]');
  const cBox = await c.boundingBox();
  if (cBox) {
    await touch(page, cBox.x + cBox.width / 2, cBox.y + cBox.height / 2);
  } // Otherwise the game auto-advanced past PICK during assertions.
  await expect.poll(() => page.evaluate(() => (window.frames[0] as any).__mlf?.mode ?? null), { timeout: 10_000 }).toBe('PRE_SNAP');
  // Second bare C hikes the ball: the game is genuinely being played, not just
  // sitting in a menu.
  const c2 = await c.boundingBox();
  expect(c2, 'own C button stays touchable').toBeTruthy();
  await touch(page, c2!.x + c2!.width / 2, c2!.y + c2!.height / 2);
  await expect.poll(() => page.evaluate(() => (window.frames[0] as any).__mlf?.mode ?? null), { timeout: 10_000 }).toBe('LIVE');
  await expect.poll(() => page.evaluate(() => (window.frames[0] as any).__mlf?.actors?.length ?? 0), { timeout: 10_000 }).toBeGreaterThanOrEqual(14);
  await ctx.close();
});

test('the Shark City footer explains running and resets when switching games', async ({ page }) => {
  await page.goto('/cabinet/?game=shark-city-showdown');
  const hint = page.locator('#tap-hint');
  await expect(hint).toBeVisible();
  await expect(hint).toHaveText(/run.*double-tap.*hold.*left or right/i);
  // The screen's shadow otherwise darkens the letters even though they are visible.
  await expect(hint, 'hint paints above the game screen').toHaveCSS('z-index', /^[1-9]\d*$/);
  await expect(page.locator('#pad')).toBeHidden();
  await page.locator('#cab-switcher').selectOption('astrolog');
  await expect(hint).toBeVisible();
  await expect(hint).toHaveText('Tap the screen to play');
});

test('Shark City keeps the run gesture clear of its touch controls when the phone turns', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto('/cabinet/?game=shark-city-showdown');
  const frame = page.frameLocator('#game-frame');
  const screen = frame.locator('body');
  await expect(screen).toHaveAttribute('data-screen', 'title', { timeout: 90_000 });
  await frame.locator('#canvas').tap();
  await expect(screen).toHaveAttribute('data-screen', 'select', { timeout: 10_000 });
  await frame.locator('[data-btn=start]').tap();
  await expect(screen).toHaveAttribute('data-screen', 'play', { timeout: 15_000 });

  const hint = page.locator('#tap-hint');
  for (const size of [{ width: 844, height: 390 }, { width: 390, height: 844 }, { width: 750, height: 342 }]) {
    await page.setViewportSize(size);
    await expect(hint).toBeVisible();
    await expect(hint).toHaveText(/run.*double-tap.*hold.*left or right/i);
    await expect(page.locator('#pad')).toBeHidden();
    const footer = await box(page, '#tap-hint');
    expect(inside(footer, size.width, size.height)).toBe(true);
    // The hint belongs outside the playable area, not on top of it.
    expect(overlaps(footer, await box(page, '#game-frame'))).toBe(false);
    for (const control of ['#pad', '#btns', '[data-btn=pause]']) {
      const target = frame.locator(control);
      await expect(target).toBeVisible();
      const bounds = (await target.boundingBox())!;
      expect(inside(bounds, size.width, size.height), control).toBe(true);
      expect(overlaps(footer, bounds), control).toBe(false);
    }
  }
  await frame.locator('[data-btn=pause]').tap();
  await expect(screen).toHaveAttribute('data-screen', 'pause');
  await page.locator('#cab-switcher').selectOption('astrolog');
  await expect(hint).toHaveText('Tap the screen to play');
  await expect(hint).toBeHidden(); // Generic prompts still yield the landscape space.
});

test('tap-driven games get a full-height screen and no controller', async ({ page }) => {
  await page.goto('/cabinet/?game=astrolog');
  await expect(page.locator('#tap-hint')).toBeVisible();
  await expect(page.locator('#pad')).toBeHidden();
  const vp = page.viewportSize()!;
  expect((await box(page, '#cabinet-viewport')).height).toBeGreaterThan(vp.height * 0.8);
});

for (const orientation of ['portrait', 'landscape'] as const) {
  test(`direct NES page fills a phone screen with a thumb-sized pad (${orientation})`, async ({ page }) => {
    const vp = orientation === 'portrait' ? { width: 412, height: 839 } : { width: 839, height: 412 };
    await page.setViewportSize(vp);
    await page.goto('/8bitspace/');
    await page.waitForFunction(() => document.body.classList.contains('touch-direct'));
    const canvas = await box(page, '#screen');
    if (orientation === 'portrait') expect(canvas.width).toBeGreaterThan(vp.width * 0.9);
    else expect(canvas.height).toBeGreaterThan(vp.height * 0.85);
    for (const sel of ['#screen', '#touch .dpad', '#touch .ab', '#touch .meta']) {
      expect(inside(await box(page, sel), vp.width, vp.height), `${sel} on screen`).toBe(true);
    }
    for (const sel of ['#touch .dpad', '#touch .ab', '#touch .meta']) {
      expect(overlaps(await box(page, sel), canvas), `${sel} must not cover the game`).toBe(false);
    }
    await page.screenshot({ path: `test-results/direct-8bitspace-${orientation}.png` });
  });
}

test('controller can be hidden and remembers the choice', async ({ page }) => {
  await page.goto('/cabinet/?game=8bitspace');
  await expect(page.locator('#pad')).toBeVisible();
  await page.locator('#btn-pad').tap();
  await expect(page.locator('#pad')).toBeHidden();
  await page.reload();
  await expect(page.locator('#pad')).toBeHidden();
  await page.locator('#btn-pad').tap();
  await expect(page.locator('#pad')).toBeVisible();
});
