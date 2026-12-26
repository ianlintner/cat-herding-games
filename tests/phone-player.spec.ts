import { expect, test } from '@playwright/test';

/**
 * GH-REFRESH acceptance coverage: one controller on phones, no scroll-away,
 * latched taps, audio controls and the landscape cabinet chrome.
 *
 * Every assertion runs against the real built bundle served by scripts/serve.ts.
 */
const NES_PLAYERS = ['cat-herding', 'pawfall', 'guild-and-greed'];
const PHONES = {
  portrait: { width: 390, height: 664 },
  landscape: { width: 750, height: 342 },
};

function touchCtx(browser: import('@playwright/test').Browser, viewport: { width: number; height: number }) {
  return browser.newContext({ viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
}

async function playerReady(page: import('@playwright/test').Page) {
  await page.waitForFunction(() => (window as any).__nesPlayer?.state === 'ready', null, { timeout: 30_000 });
}

async function startRom(page: import('@playwright/test').Page) {
  await playerReady(page);
  await page.locator('#start').click();
  await page.waitForFunction(() => (window as any).__nesPlayer?.state === 'running');
}

type Debug = {
  frames: number;
  buttonDowns: { button: string; frame: number }[];
  buttonUps: { button: string; frame: number }[];
  spriteY: (i: number) => number;
  audio: () => { volume: number; muted: boolean; gain: number | null; ctx: boolean };
};
const dbg = (page: import('@playwright/test').Page) => page.evaluate(() => {
  const d = (window as any).__nesPlayer as Debug;
  return {
    frames: d.frames,
    downs: d.buttonDowns.slice(),
    ups: d.buttonUps.slice(),
    audio: d.audio(),
    y: [0, 1, 2, 3, 4, 5].map((i) => d.spriteY(i)),
  };
});

async function touchAt(page: import('@playwright/test').Page, x: number, y: number, holdMs: number) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    if (holdMs) await page.waitForTimeout(holdMs);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await cdp.detach();
  }
}

// ---------------------------------------------------------------- item 1
for (const orientation of ['portrait', 'landscape'] as const) {
  test(`monster league: only its own touch controls play football (${orientation})`, async ({ browser }) => {
    const ctx = await touchCtx(browser, PHONES[orientation]);
    const page = await ctx.newPage();
    await page.goto('/cabinet/?game=monster-league-arcade', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#pad')).toBeHidden(); // hub controller removed
    const frame = page.frameLocator('#game-frame');
    await frame.getByText('Play Football', { exact: false }).first().click();
    await page.waitForFunction(() => window.frames[0]?.location.pathname.includes('/football/'), null, { timeout: 20_000 });
    const kickoff = frame.getByText('KICK OFF', { exact: false }).first();
    await kickoff.waitFor({ timeout: 30_000 });
    await kickoff.click();
    await expect.poll(() => page.evaluate(() => (window.frames[0] as any).__mlf?.mode ?? null), { timeout: 30_000 }).toBe('PICK');
    // The game reveals its own pad once the play-selection card is dismissed.
    const gotIt = frame.getByRole('button', { name: /GOT IT/i });
    if (await gotIt.count()) await gotIt.first().click();
    await expect(frame.locator('[data-testid=touch-controls]')).toBeVisible();
    // A real touch on its own C button confirms the play: PICK -> PRE_SNAP,
    // then a second bare C hikes the ball into a live down.
    const c = frame.locator('[data-testid=touch-C]');
    const mlState = () => page.evaluate(() => {
      const g = (window.frames[0] as any).__mlf;
      return { mode: g?.mode ?? null, phase: g?.phase ?? null, down: g?.down ?? null,
        los: g?.los ?? null, clock: g?.session?.clock ?? null, actors: g?.actors?.length ?? 0 };
    });
    const hike = async () => {
      const box = await c.boundingBox();
      expect(box, 'own C button is touchable').toBeTruthy();
      await touchAt(page, box!.x + box!.width / 2, box!.y + box!.height / 2, 100);
    };
    await hike();
    await expect.poll(mlState, { timeout: 10_000 }).toMatchObject({ mode: 'PRE_SNAP' });
    await hike();
    await expect.poll(async () => (await mlState()).mode, { timeout: 10_000 }).toBe('LIVE');
    const played = await mlState();
    expect(played.actors, 'a full 14-player formation is on the field').toBeGreaterThanOrEqual(14);
    expect(played.down, 'the down was snapped').toBe(1);
    expect(played.los, 'the line of scrimmage is set').toBeGreaterThanOrEqual(0);
    expect(played.clock, 'the game clock is running').toBeGreaterThan(0);
    // The live down advances on its own: the game clock must tick down.
    await expect.poll(async () => (await mlState()).clock, { timeout: 20_000 }).toBeLessThan(played.clock);
    await page.screenshot({ path: `test-results/ml-own-controls-${orientation}.png` });
    await ctx.close();
  });
}

// ---------------------------------------------------------------- item 2
for (const [width, height] of [[1366, 768], [1440, 900], [1920, 1080]]) {
  test(`direct NES: scroll keys swallowed and whole screen visible at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    for (const slug of NES_PLAYERS) {
      await page.goto(`/${slug}/`, { waitUntil: 'domcontentloaded' });
      await startRom(page);
      const before = await page.evaluate(() => ({ y: scrollY, h: document.documentElement.scrollHeight }));
      for (const key of ['Space', 'PageUp', 'PageDown', 'Home', 'End']) await page.keyboard.press(key);
      await page.waitForTimeout(150);
      expect(await page.evaluate(() => scrollY), `${slug}: page did not move`).toBe(before.y);
      expect(await page.evaluate(() => document.documentElement.scrollHeight), `${slug}: no page scroll`).toBeLessThanOrEqual(height);
      const box = (await page.locator('#screen').boundingBox())!;
      expect(box.y, `${slug}: screen top on screen`).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height, `${slug}: screen bottom on screen`).toBeLessThanOrEqual(height);
      expect(box.width % 256, `${slug}: integer scale`).toBe(0);
    }
  });
}

// ---------------------------------------------------------------- item 3
for (const orientation of ['portrait', 'landscape'] as const) {
  test(`cabinet phones: compact safe-area chrome (${orientation})`, async ({ browser }) => {
    const ctx = await touchCtx(browser, PHONES[orientation]);
    const page = await ctx.newPage();
    await page.goto('/cabinet/?game=cat-herding', { waitUntil: 'domcontentloaded' });
    await expect.poll(() => page.evaluate(() => (window as any).__cabinetReady ?? false)).toBe('cat-herding');
    const header = (await page.locator('.cab-topbar').boundingBox())!;
    expect(header.height, 'cabinet header fits').toBeLessThanOrEqual(orientation === 'landscape' ? 36 : 60);
    const hint = page.locator('#tap-hint');
    if (orientation === 'landscape') await expect(hint).toBeHidden();
    const insets = await page.evaluate(() => {
      const wrap = document.querySelector('.cabinet-stage-wrap') as HTMLElement;
      const cs = getComputedStyle(wrap);
      return [cs.paddingLeft, cs.paddingRight, cs.paddingTop];
    });
    for (const v of insets) expect(v, 'safe-area padding resolves').toMatch(/px$/);
    const screen = (await page.locator('#crt-screen').boundingBox())!;
    expect(screen.height, 'screen uses the available phone height').toBeGreaterThan(PHONES[orientation].height * 0.4);
    await page.screenshot({ path: `test-results/chrome-${orientation}.png` });
    await ctx.close();
  });
}

// ---------------------------------------------------------------- item 4
test('a 5 ms touch on A reaches the ROM; release follows blur and pointer cancel', async ({ browser }) => {
  const ctx = await touchCtx(browser, PHONES.portrait);
  const page = await ctx.newPage();
  await page.goto('/cat-herding/', { waitUntil: 'domcontentloaded' });
  await startRom(page);
  const a = page.locator('#touch [data-btn=A]');
  const box = (await a.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  const before = await dbg(page);
  await touchAt(page, x, y, 5); // shorter than one NTSC frame (16.7 ms)
  await page.waitForTimeout(200);
  const after = await dbg(page);
  expect(after.downs.slice(before.downs.length).some((e) => e.button === 'A'), '5 ms tap produced buttonDown(A)').toBe(true);
  expect(after.ups.some((e) => e.button === 'A'), 'tap released').toBe(true);
  // Blur while held must release every button.
  await page.evaluate(() => {
    const el = document.querySelector('#touch [data-btn=UP]') as HTMLElement;
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 77 }));
    window.dispatchEvent(new Event('blur'));
  });
  await page.waitForTimeout(120);
  const blurred = await dbg(page);
  expect(blurred.ups.slice(after.ups.length).some((e) => e.button === 'UP'), 'blur releases held direction').toBe(true);
  // pointercancel is handled by the same release path as pointerup.
  await page.evaluate(() => {
    const el = document.querySelector('#touch [data-btn=B]') as HTMLElement;
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 78 }));
    el.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 78 }));
  });
  await page.waitForTimeout(120);
  expect((await dbg(page)).ups.some((e) => e.button === 'B'), 'pointercancel releases B').toBe(true);
  await ctx.close();
});

test('blur releases a physically held gamepad button and keeps it released', async ({ page }) => {
  await page.addInitScript(() => {
    let pressed = true;
    (window as any).__setPad = (v: boolean) => { pressed = v; };
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => [{ connected: true, buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: i === 1 && pressed })), axes: [0, 0] }],
    });
  });
  await page.goto('/cat-herding/', { waitUntil: 'domcontentloaded' });
  await startRom(page);
  await expect.poll(async () => (await dbg(page)).downs.some((e) => e.button === 'A'), { timeout: 5_000 }).toBe(true);
  const beforeBlur = await dbg(page);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect.poll(async () => (await dbg(page)).ups.length, { timeout: 5_000 }).toBeGreaterThan(beforeBlur.ups.length);
  const released = await dbg(page);
  // Many emulated frames later the still-physically-held pad must not re-press.
  await page.waitForTimeout(400);
  expect((await dbg(page)).downs.length, 'no new buttonDown while blurred').toBe(released.downs.length);
  await page.evaluate(() => { (window as any).__setPad(false); window.dispatchEvent(new Event('focus')); });
  await page.waitForTimeout(120);
  const focused = await dbg(page);
  await page.evaluate(() => (window as any).__setPad(true));
  await expect.poll(async () => (await dbg(page)).downs.length, { timeout: 5_000 }).toBeGreaterThan(focused.downs.length);
});

test('game keys still work after tabbing to the back link', async ({ page }) => {
  await page.goto('/cat-herding/', { waitUntil: 'domcontentloaded' });
  await startRom(page);
  await page.locator('a.back').first().focus();
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('A');
  const before = (await dbg(page)).downs.length;
  await page.keyboard.press('x');
  await page.waitForTimeout(120);
  expect((await dbg(page)).downs.slice(before).some((e) => e.button === 'A'), 'X plays the ROM with a link focused').toBe(true);
});

// ---------------------------------------------------------------- item 5
test('mute + volume: 60% default, keyboard and touch reachable, remembered across games', async ({ browser }) => {
  const ctx = await touchCtx(browser, PHONES.portrait);
  const page = await ctx.newPage();
  await page.goto('/cat-herding/', { waitUntil: 'domcontentloaded' });
  await startRom(page);
  expect((await dbg(page)).audio.volume).toBe(0.6);
  expect((await dbg(page)).audio.muted).toBe(false);
  expect(await page.locator('#volume').inputValue()).toBe('60');
  const mute = page.locator('#mute');
  expect((await mute.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await mute.focus(); // keyboard reachable
  await page.keyboard.press('Enter');
  expect((await dbg(page)).audio.muted).toBe(true);
  await expect.poll(async () => (await dbg(page)).audio.gain ?? 1, { timeout: 3_000 }).toBeLessThan(0.01);
  await page.locator('#volume').focus();
  expect(await page.evaluate(() => document.activeElement?.id)).toBe('volume');
  await page.locator('#volume').fill('25');
  expect((await dbg(page)).audio.volume).toBeCloseTo(0.25, 2);
  expect((await dbg(page)).audio.muted, 'moving the slider unmutes').toBe(false);
  // Persistence is per-origin localStorage, shared by every NES game.
  await page.goto('/pawfall/', { waitUntil: 'domcontentloaded' });
  await startRom(page);
  expect((await dbg(page)).audio.volume).toBeCloseTo(0.25, 2);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await startRom(page);
  expect((await dbg(page)).audio.volume).toBeCloseTo(0.25, 2);
  await ctx.close();
});

// ---------------------------------------------------------------- item 6
test('touch targets are thumb-sized and the D-pad accepts sliding', async ({ browser }) => {
  const ctx = await touchCtx(browser, PHONES.portrait);
  const page = await ctx.newPage();
  await page.goto('/cat-herding/', { waitUntil: 'domcontentloaded' });
  await startRom(page);
  for (const sel of ['#touch [data-btn=START]', '#touch [data-btn=SELECT]']) {
    const box = (await page.locator(sel).boundingBox())!;
    expect(box.width, `${sel} width`).toBeGreaterThanOrEqual(44);
    expect(box.height, `${sel} height`).toBeGreaterThanOrEqual(44);
  }
  const up = (await page.locator('#touch [data-btn=UP]').boundingBox())!;
  const right = (await page.locator('#touch [data-btn=RIGHT]').boundingBox())!;
  const before = (await dbg(page)).downs.length;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: up.x + up.width / 2, y: up.y + up.height / 2 }] });
  await page.waitForTimeout(80);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: right.x + right.width / 2, y: right.y + right.height / 2 }] });
  await page.waitForTimeout(80);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
  await page.waitForTimeout(150);
  const recent = (await dbg(page)).downs.slice(before).map((e) => e.button);
  expect(recent, 'slide presses UP then RIGHT').toEqual(expect.arrayContaining(['UP', 'RIGHT']));

  await page.goto('/cabinet/?game=cat-herding', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#pad-meta')).toBeVisible();
  for (const b of await page.locator('#pad-meta [data-code]').all()) {
    const box = (await b.boundingBox())!;
    expect(box.height, 'cabinet Start/Select height').toBeGreaterThanOrEqual(44);
    expect(box.width, 'cabinet Start/Select width').toBeGreaterThanOrEqual(44);
  }
  await ctx.close();
});

// ---------------------------------------------------------------- item 8
test('touch on A makes the cat in Cat Herding leave the ground', async ({ browser }) => {
  const ctx = await touchCtx(browser, PHONES.landscape);
  const page = await ctx.newPage();
  await page.goto('/cat-herding/', { waitUntil: 'domcontentloaded' });
  await startRom(page);
  // Five distinct Start taps skip the stage intro into live gameplay.
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Enter');
    await page.waitForTimeout(800);
  }
  // Wait for the cat to settle on the ground (sprite row stops moving).
  await expect.poll(async () => (await dbg(page)).y[0], { timeout: 20_000 }).toBeGreaterThan(165);
  await page.waitForTimeout(800);
  const ground = (await dbg(page)).y[0];
  await page.evaluate(() => {
    const d = (window as any).__nesPlayer;
    (window as any).__samples = [];
    (window as any).__timer = setInterval(() => (window as any).__samples.push(d.spriteY(0)), 16);
  });
  const a = page.locator('#touch [data-btn=A]');
  const box = (await a.boundingBox())!;
  await touchAt(page, box.x + box.width / 2, box.y + box.height / 2, 90);
  await page.waitForTimeout(650);
  const samples = await page.evaluate(() => {
    clearInterval((window as any).__timer);
    return (window as any).__samples as number[];
  });
  expect(Math.min(...samples), `cat jumped above ground row ${ground}`).toBeLessThan(ground - 5);
  await page.screenshot({ path: 'test-results/cat-touch-jump.png' });
  await ctx.close();
});

// ---------------------------------------------------------------- screenshots
test('acceptance screenshots: four games, two orientations, cabinet and direct', async ({ browser }) => {
  const games = [...NES_PLAYERS, 'monster-league-arcade'];
  for (const [orientation, viewport] of Object.entries(PHONES)) {
    const ctx = await touchCtx(browser, viewport);
    const page = await ctx.newPage();
    for (const game of games) {
      for (const kind of ['cabinet', 'direct'] as const) {
        const url = kind === 'cabinet' ? `/cabinet/?game=${game}` : `/${game}/`;
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        if (kind === 'cabinet') {
          await expect.poll(() => page.evaluate(() => (window as any).__cabinetReady ?? false), { timeout: 30_000 }).toBe(game);
        } else if (NES_PLAYERS.includes(game)) {
          await playerReady(page);
        } else {
          // Monster League is a canvas bundle, not a jsnes player: wait for the
          // document and its hub markup instead of a fixed 500 ms sleep.
          await page.waitForLoadState('load');
          await expect.poll(() => page.evaluate(() => document.body.innerText.length), { timeout: 30_000 }).toBeGreaterThan(50);
        }
        await page.waitForTimeout(500);
        const path = `test-results/${kind}-${game}-${orientation}.png`;
        await page.screenshot({ path });
        expect(await page.locator('body').count()).toBe(1);
      }
    }
    await ctx.close();
  }
});
