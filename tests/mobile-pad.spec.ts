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

test('football cabinet maps the stick to WASD and A/B/C/Start to J/K/L/P', async ({ page }) => {
  await page.goto('/cabinet/?game=monster-league-arcade');
  await expect(page.locator('#pad-buttons [data-code]')).toHaveCount(3);
  // The cabinet loads its metadata asynchronously. A listener on the initial
  // about:blank window disappears when the game document replaces it.
  await page.waitForFunction(() => {
    const game = document.querySelector<HTMLIFrameElement>('#game-frame')?.contentDocument;
    return game?.location.pathname === '/monster-league-arcade/' && game.readyState === 'complete';
  }, null, { timeout: 30_000 });
  await recordKeys(page);
  const stick = await box(page, '#pad-stick');
  await touch(page, stick.x + stick.width * 0.1, stick.y + stick.height / 2); // left
  for (const code of ['KeyJ', 'KeyK', 'KeyL']) {
    const b = await box(page, `#pad-buttons [data-code=${code}]`);
    await touch(page, b.x + b.width / 2, b.y + b.height / 2);
  }
  const got = await keys(page);
  for (const k of ['KeyA/a/65', 'KeyJ/j/74', 'KeyK/k/75', 'KeyL/l/76']) expect(got).toContain(k);
  expect(got.some((k) => /^Key[WSD]\//.test(k)), 'a pure left push must not leak other directions').toBe(false);
  await page.screenshot({ path: 'test-results/pad-football-portrait.png' });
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
