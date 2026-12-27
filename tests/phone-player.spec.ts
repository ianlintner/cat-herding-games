import { expect, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Progress and screenshots are always written under test-results/ (relative to
// the repo, and ignored by git). CI runs as an unprivileged user with no
// writable /home/lane, so the lane evidence share is only used when
// EVIDENCE_DIR explicitly points at one.
const LOCAL_EVIDENCE = 'test-results/phone-player';

function evidenceDir(): string {
  return process.env.EVIDENCE_DIR?.trim() || LOCAL_EVIDENCE;
}

function writeEvidence(dir: string, name: string, data: Buffer | string) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), data);
}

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
    // Assert the hub pad AFTER the iframe is ready: before load the game has no
    // layout yet, so a hidden pad then proves nothing.
    await expect.poll(() => page.evaluate(() => (window as any).__cabinetReady ?? false), { timeout: 30_000 }).toBe('monster-league-arcade');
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
    await expect(page.locator('#pad'), 'hub pad stays hidden during play').toBeHidden();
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
      // Every scroll key must actually be canceled while the ROM runs, not
      // merely land on a page that happens not to scroll.
      const canceled = await page.evaluate(() => (window as any).__nesPlayer.canceledKeys.map((k: any) => k.code));
      for (const key of ['Space', 'PageUp', 'PageDown', 'Home', 'End']) {
        expect(canceled, `${slug}: ${key} keydown canceled`).toContain(key);
      }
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
    await page.goto('/cabinet/?game=cat-herding&pad=1', { waitUntil: 'domcontentloaded' });
    // Emulate a 26 px notch: env(safe-area-inset-*) is not settable by
    // Playwright, so the CSS reads an overridable --safe-top variable.
    await page.evaluate(() => document.documentElement.style.setProperty('--safe-top', '26px'));
    await expect.poll(() => page.evaluate(() => (window as any).__cabinetReady ?? false)).toBe('cat-herding');
    // Turn the pad off: touch UI stays active, but the no-pad footer case is
    // exercised (the footer must vanish in landscape).
    await page.locator('#btn-pad').click();
    await expect(page.locator('#pad')).toBeHidden();
    const header = (await page.locator('.cab-topbar').boundingBox())!;
    const nav = (await page.locator('.cab-topbar .nav-btn').boundingBox())!;
    expect(nav.y, 'navigation starts below the notch').toBeGreaterThanOrEqual(26);
    // Landscape: 36 px header + the 44 px audio row (44 px thumb-sized mute
    // and volume controls are kept rather than shrinking them to fit 36 px).
    const budget = orientation === 'landscape' ? 26 + 36 + 48 : 26 + 60;
    expect(header.height, 'header is slim apart from the safe area').toBeLessThanOrEqual(budget);
    // Landscape drops the footer hint even in the no-pad layout.
    const hint = page.locator('#tap-hint');
    if (orientation === 'landscape') await expect(hint, 'landscape drops the footer hint').toBeHidden();
    const insets = await page.evaluate(() => {
      const bar = document.querySelector('.cab-topbar') as HTMLElement;
      const wrap = document.querySelector('.cabinet-stage-wrap') as HTMLElement;
      return [getComputedStyle(bar).paddingTop, getComputedStyle(wrap).paddingLeft, getComputedStyle(wrap).paddingBottom];
    });
    expect(parseFloat(insets[0]), 'top safe area is nonzero').toBeGreaterThan(0);
    for (const v of insets) expect(v, 'safe-area padding resolves').toMatch(/px$/);
    const screen = (await page.locator('#crt-screen').boundingBox())!;
    expect(screen.height, 'screen uses the available phone height').toBeGreaterThan(PHONES[orientation].height * 0.4);
    await page.screenshot({ path: `test-results/chrome-${orientation}.png` });
    await ctx.close();
  });
}

// The footer hint really exists on a no-layout game, and still disappears in
// landscape (testing it only where CSS already hides it proves nothing).
test('cabinet footer hint: visible in portrait, gone in landscape', async ({ browser }) => {
  for (const orientation of ['portrait', 'landscape'] as const) {
    const ctx = await touchCtx(browser, PHONES[orientation]);
    const page = await ctx.newPage();
    await page.goto('/cabinet/?game=monster-league-arcade&pad=1', { waitUntil: 'domcontentloaded' });
    await expect.poll(() => page.evaluate(() => (window as any).__cabinetReady ?? false), { timeout: 30_000 }).toBe('monster-league-arcade');
    // Monster League has no hub layout, so its pad is absent and the hint is the
    // only footer — exactly the case the card's landscape rule targets.
    await expect(page.locator('#pad')).toBeHidden();
    const hint = page.locator('#tap-hint');
    if (orientation === 'portrait') await expect(hint).toBeVisible();
    else await expect(hint).toBeHidden();
    await ctx.close();
  }
});

// ---------------------------------------------------------------- item 4
test('modifiers never leave a game key stuck down (keyup always releases)', async ({ page }) => {
  await page.goto('/cat-herding/', { waitUntil: 'domcontentloaded' });
  await startRom(page);
  for (const mod of ['Control', 'Alt', 'Meta']) {
    const before = await dbg(page);
    await page.keyboard.down('ArrowRight');
    await expect.poll(async () => (await dbg(page)).downs.length, { timeout: 5_000 }).toBeGreaterThan(before.downs.length);
    await page.keyboard.down(mod);
    await page.keyboard.up('ArrowRight'); // released while the modifier is held
    await page.keyboard.up(mod);
    await expect.poll(async () => (await dbg(page)).ups.slice(before.ups.length).filter((e) => e.button === 'RIGHT').length, {
      timeout: 2_000, message: `${mod}: RIGHT released`,
    }).toBeGreaterThan(0);
    // Only one release, and no re-press afterwards (a stuck key would keep
    // RIGHT down with no further press or release events).
    await page.waitForTimeout(200);
    const now = await dbg(page);
    expect(now.ups.slice(before.ups.length).filter((e) => e.button === 'RIGHT').length, `${mod}: released exactly once`).toBe(1);
    expect(now.downs.slice(before.downs.length).filter((e) => e.button === 'RIGHT').length, `${mod}: never re-pressed`).toBe(1);
  }
});

// Player-owned keys keep their browser default cancelled on keyup too: no
// scroll on Space/PageUp/Home/End and no link activation on Enter/Space, even
// though the release is never gated on modifiers.
test('player-owned keys cancel the browser default on keyup as well', async ({ page }) => {
  await page.goto('/cat-herding/', { waitUntil: 'domcontentloaded' });
  await startRom(page);
  const canceled = await page.evaluate(() => {
    const fire = (type: string, code: string, extra: Record<string, boolean> = {}) => {
      const ev = new KeyboardEvent(type, { code, key: code, bubbles: true, cancelable: true, ...extra });
      document.dispatchEvent(ev);
      return ev.defaultPrevented;
    };
    const out: Record<string, boolean> = {};
    for (const code of ['ArrowRight', 'KeyX', 'Enter', 'ShiftLeft', 'Space', 'Home', 'End']) {
      fire('keydown', code);
      out['keyup:' + code] = fire('keyup', code);
    }
    // A modifier-held release still reaches the game and is still cancelled.
    out['keyup:ArrowLeft+Ctrl'] = fire('keyup', 'ArrowLeft', { ctrlKey: true });
    return out;
  });
  for (const k of ['ArrowRight', 'KeyX', 'Enter', 'ShiftLeft', 'Space', 'Home', 'End', 'ArrowLeft+Ctrl']) {
    expect(canceled['keyup:' + k], `keyup ${k} cancelled`).toBe(true);
  }
});

// A tap made before the ROM is running must not be replayed on the first frame,
// and a tap while running must be held for at least one emulated frame.
test('a pre-start key tap is not replayed by the frame latch', async ({ page }) => {
  await page.goto('/cat-herding/', { waitUntil: 'domcontentloaded' });
  await playerReady(page);
  // Press AND release while the ROM is still 'ready' (not running).
  await page.keyboard.down('x');
  await page.keyboard.up('x');
  await expect.poll(() => page.evaluate(() => (window as any).__nesPlayer?.state)).toBe('ready');
  const ready = await dbg(page);
  expect(ready.downs.some((e) => e.button === 'A'), 'a ready-state press never reaches the ROM').toBe(false);
  expect(ready.ups.some((e) => e.button === 'A'), 'a ready-state release never reaches the ROM').toBe(false);
  await page.locator('#start').click();
  await page.waitForFunction(() => (window as any).__nesPlayer?.state === 'running');
  await page.waitForFunction(() => (window as any).__nesPlayer?.frames > 8);
  const d = await dbg(page);
  expect(d.downs.some((e) => e.button === 'A'), 'no stale A press on the first frames after start').toBe(false);
  expect(d.ups.some((e) => e.button === 'A'), 'no stale A release on the first frames after start').toBe(false);
  // A tap while running still reaches the ROM and is held >= 1 emulated frame.
  const before = d.downs.length;
  await page.keyboard.down('x');
  await page.keyboard.up('x');
  await page.waitForTimeout(150);
  const after = await dbg(page);
  const tapDown = after.downs.slice(before).find((e) => e.button === 'A');
  expect(tapDown, 'running tap reaches the ROM').toBeTruthy();
  const tapUp = after.ups.find((e) => e.button === 'A' && tapDown && e.frame > tapDown.frame);
  expect(tapUp, 'running tap is held for at least one emulated frame').toBeTruthy();
});

// On a slow connection the page is up well before the ROM. Starting in that
// moment must not be ignored: the game begins as soon as the ROM is in.
for (const how of ['Enter key', 'Start button', 'touch button'] as const) {
  test(`starting with the ${how} while the ROM still loads begins once it is in`, async ({ browser }) => {
    const ctx = await touchCtx(browser, PHONES.portrait);
    const page = await ctx.newPage();
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/*.nes', async (route) => {
      await held;
      await route.continue();
    });
    await page.goto('/cat-herding/', { waitUntil: 'load' });
    const state = () => page.evaluate(() => (window as any).__nesPlayer?.state);
    expect(await state()).toBe('loading');
    if (how === 'Enter key') await page.keyboard.press('Enter');
    else if (how === 'Start button') await page.locator('#start').tap();
    else await page.locator('#touch [data-btn=START]').tap();
    expect(await state(), 'nothing runs without the ROM').toBe('loading');
    release();
    await expect.poll(state, { timeout: 10_000 }).toBe('running');
    await expect.poll(async () => (await dbg(page)).frames, { timeout: 5_000 }).toBeGreaterThan(5);
    const d = await dbg(page);
    expect(d.downs, 'the start press is not passed on to the game').toEqual([]);
    expect(d.audio.ctx, 'sound was set up by the press').toBe(true);
    await ctx.close();
  });
}

// A button held across start must reach the ROM straight away: the press
// happened in the ready state (so it was not latched), but the finger/key is
// still down when the emulator starts, so resume() syncs the held state.
test('a key held across start is applied on resume', async ({ page }) => {
  await page.goto('/cat-herding/', { waitUntil: 'domcontentloaded' });
  await playerReady(page);
  await page.keyboard.down('x'); // X = A, still held when Start is pressed
  await expect.poll(() => page.evaluate(() => (window as any).__nesPlayer?.state)).toBe('ready');
  expect((await dbg(page)).downs.some((e) => e.button === 'A'), 'ready-state press is not latched').toBe(false);
  await page.keyboard.press('Enter'); // Enter starts from the ready state
  await page.waitForFunction(() => (window as any).__nesPlayer?.state === 'running');
  await expect.poll(async () => (await dbg(page)).downs.some((e) => e.button === 'A'), { timeout: 2_000 }).toBe(true);
  const first = (await dbg(page)).downs.find((e) => e.button === 'A')!;
  expect(first.frame, 'held A reaches the ROM before many frames elapse').toBeLessThanOrEqual(2);
  await page.keyboard.up('x');
  await expect.poll(async () => (await dbg(page)).ups.some((e) => e.button === 'A'), { timeout: 2_000 }).toBe(true);
});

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
  const tapDown = after.downs.slice(before.downs.length).find((e) => e.button === 'A');
  const tapUp = after.ups.slice(before.ups.length).find((e) => e.button === 'A');
  expect(tapDown, '5 ms tap produced buttonDown(A)').toBeTruthy();
  expect(tapUp, 'tap released').toBeTruthy();
  // The latch must span at least one emulated frame: the release is recorded
  // only after nes.frame() has seen the press.
  expect(tapUp!.frame, 'buttonA stayed down for a full frame').toBeGreaterThan(tapDown!.frame);
  // Both Shift keys map to SELECT; releasing one must not lift the other.
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.down('ShiftRight');
  await page.waitForTimeout(120);
  const selectDowns = (await dbg(page)).downs.filter((e) => e.button === 'SELECT').length;
  const upsBeforeShift = (await dbg(page)).ups.length;
  await page.keyboard.up('ShiftLeft');
  await page.waitForTimeout(120);
  expect((await dbg(page)).ups.length, 'one Shift still held keeps SELECT down').toBe(upsBeforeShift);
  await page.keyboard.up('ShiftRight');
  await page.waitForTimeout(120);
  expect((await dbg(page)).ups.length, 'last Shift release lifts SELECT').toBeGreaterThan(upsBeforeShift);
  expect((await dbg(page)).downs.filter((e) => e.button === 'SELECT').length, 'SELECT pressed once for two Shifts').toBe(selectDowns);
  // Two pointers on one touch button: lifting one must not release the button.
  await page.evaluate(() => {
    const el = document.querySelector('#touch [data-btn=A]') as HTMLElement;
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 91 }));
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 92 }));
  });
  const twoDowns = (await dbg(page)).downs.filter((e) => e.button === 'A').length;
  const twoUpsBefore = (await dbg(page)).ups.length;
  const highlighted = () => page.evaluate(() => document.querySelector('#touch [data-btn=A]')!.classList.contains('down'));
  expect(await highlighted(), 'A highlight is on while two pointers hold it').toBe(true);
  await page.evaluate(() => {
    const el = document.querySelector('#touch [data-btn=A]') as HTMLElement;
    el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 91 }));
  });
  await page.waitForTimeout(120);
  expect((await dbg(page)).downs.filter((e) => e.button === 'A').length, 'second pointer keeps A held').toBe(twoDowns);
  // A premature release would show up as a buttonUp, not a new press.
  expect((await dbg(page)).ups.slice(twoUpsBefore).filter((e) => e.button === 'A').length, 'no buttonUp while the second pointer holds A').toBe(0);
  expect(await highlighted(), 'A highlight stays on while the second pointer holds it').toBe(true);
  await page.evaluate(() => {
    const el = document.querySelector('#touch [data-btn=A]') as HTMLElement;
    el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 92 }));
  });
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

// Held directional input must not survive a game switch in the cabinet.
test('cabinet game switch releases held pad input before the next ROM', async ({ browser }) => {
  const ctx = await touchCtx(browser, PHONES.portrait);
  const page = await ctx.newPage();
  await page.goto('/cabinet/?game=cat-herding', { waitUntil: 'domcontentloaded' });
  await expect.poll(() => page.evaluate(() => (window as any).__cabinetReady ?? false)).toBe('cat-herding');
  const frameDowns = () => page.evaluate(() => ((window.frames[0] as any).__nesPlayer?.buttonDowns ?? []).length);
  const stick = page.locator('#pad-stick');
  const box = (await stick.boundingBox())!;
  // The pad only sends key events once the ROM is running; boot it from the
  // hub Start button like a player would, then hold the stick up.
  await page.locator('#pad-meta [data-code=Enter]').click();
  await expect.poll(() => page.evaluate(() => (window.frames[0] as any).__nesPlayer?.state ?? null), { timeout: 30_000 }).toBe('running');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + 12 }] });
  await expect.poll(frameDowns, { timeout: 10_000 }).toBeGreaterThan(0);
  await page.evaluate(() => {
    const select = document.getElementById('cab-switcher') as HTMLSelectElement;
    const option = Array.from(select.options).find((o) => o.value === 'pawfall');
    if (option) { select.value = option.value; select.dispatchEvent(new Event('change', { bubbles: true })); }
  });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
  await expect.poll(() => page.evaluate(() => (window as any).__cabinetReady ?? false)).toBe('pawfall');
  await expect.poll(async () => page.evaluate(() => (window.frames[0] as any).__nesPlayer?.state ?? null), { timeout: 30_000 }).toBe('ready');
  expect(await page.evaluate(() => {
    const doc = (document.getElementById('game-frame') as HTMLIFrameElement).contentDocument!;
    const d = (window.frames[0] as any).__nesPlayer;
    return { downs: d.buttonDowns.length, release: d.buttonUps.length, state: d.state, hasPad: !!doc };
  })).toMatchObject({ downs: 0 });
  await ctx.close();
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

test('direct page: using the audio controls with a mouse leaves the keys to the game', async ({ page }) => {
  await page.goto('/cat-herding/', { waitUntil: 'domcontentloaded' });
  await startRom(page);
  const downs = async () => (await dbg(page)).downs.map((e) => e.button);
  await page.locator('#mute').click();
  expect((await dbg(page)).audio.muted).toBe(true);
  await page.keyboard.press('ArrowRight');
  await expect.poll(downs, { message: 'arrow plays the game after Mute' }).toEqual(['RIGHT']);
  await page.keyboard.press('Enter');
  await expect.poll(downs, { message: 'Enter is START, not Mute again' }).toEqual(['RIGHT', 'START']);
  expect((await dbg(page)).audio.muted, 'Enter did not press Mute').toBe(true);

  const box = (await page.locator('#volume').boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  const volume = await page.locator('#volume').inputValue();
  expect(Number(volume), 'the drag moved the slider').toBeLessThan(40);
  await page.keyboard.press('ArrowLeft');
  await expect.poll(downs, { message: 'arrow plays the game after a drag' }).toEqual(['RIGHT', 'START', 'LEFT']);
  expect(await page.locator('#volume').inputValue(), 'and leaves the volume alone').toBe(volume);

  // With Tab focus each control keeps its own keys, and only those.
  await page.locator('#volume').focus();
  await page.keyboard.press('ArrowRight');
  expect(Number(await page.locator('#volume').inputValue())).toBe(Number(volume) + 1);
  await page.keyboard.press('x');
  await expect.poll(downs, { message: 'X still plays with the slider focused' }).toEqual(['RIGHT', 'START', 'LEFT', 'A']);
});

// ---------------------------------------------------------------- item 5b
test('native audio controls keep Space/Home/End and start from saved mute level', async ({ page }) => {
  await page.goto('/cat-herding/', { waitUntil: 'domcontentloaded' });
  await playerReady(page);
  // Set muted BEFORE starting the ROM: gain must be initialized to silence.
  await page.locator('#mute').focus();
  await page.keyboard.press('Space');
  expect((await dbg(page)).audio.muted, 'Space activates the focused mute button').toBe(true);
  await page.locator('#volume').focus();
  await page.keyboard.press('Home');
  expect(await page.locator('#volume').inputValue(), 'Home moves the focused slider').toBe('0');
  await page.keyboard.press('End');
  expect(await page.locator('#volume').inputValue(), 'End moves the focused slider').toBe('100');
  await page.locator('#volume').fill('60');
  await page.locator('#mute').click(); // muted again
  await page.locator('#start').click();
  await page.waitForFunction(() => (window as any).__nesPlayer.state === 'running');
  expect((await dbg(page)).audio.gain, 'gain starts muted instead of ramping from 1').toBeLessThan(0.01);
  await page.locator('#mute').focus();
  await page.keyboard.press('Space');
  expect((await dbg(page)).audio.muted, 'Space unmutes while the ROM runs').toBe(false);
  await expect.poll(async () => (await dbg(page)).audio.gain ?? 0, { timeout: 3000 }).toBeGreaterThan(0.4);
});

test('cabinet has working NES audio controls mirrored into the iframe', async ({ browser }) => {
  const ctx = await touchCtx(browser, PHONES.landscape);
  const page = await ctx.newPage();
  await page.goto('/cabinet/?game=cat-herding', { waitUntil: 'domcontentloaded' });
  await expect.poll(() => page.evaluate(() => (window as any).__cabinetReady ?? false)).toBe('cat-herding');
  const player = () => page.evaluate(() => {
    const d = (window.frames[0] as any).__nesPlayer;
    return d ? { audio: d.audio(), state: d.state } : null;
  });
  await expect.poll(player, { timeout: 30_000 }).not.toBeNull();
  await expect(page.locator('#cab-audio')).toBeVisible();
  const mute = page.locator('#cab-mute');
  // Same >= 44 px thumb-sized contract as the in-player controls and the pad:
  // the landscape header grows by this one 44 px row to hold them, which is
  // the accepted trade-off against the 36 px header budget.
  expect((await mute.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect((await page.locator('#cab-volume').boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // The audio overlay must not cover the controller: nothing under it, and a
  // tap in the top of the A button still reaches the pad instead of the slider.
  const covered = await page.evaluate(() => {
    const audio = document.querySelector('#cab-audio')!.getBoundingClientRect();
    const hits = ['#pad-buttons', '#pad-stick', '#pad-meta', '#crt-screen'].filter((sel) => {
      const b = document.querySelector(sel)!.getBoundingClientRect();
      const ox = Math.min(audio.right, b.right) - Math.max(audio.left, b.left);
      const oy = Math.min(audio.bottom, b.bottom) - Math.max(audio.top, b.top);
      return ox > 0 && oy > 0;
    });
    const a = document.querySelector('#pad-buttons [data-code=KeyX]')!.getBoundingClientRect();
    const hit = document.elementFromPoint(a.right - a.width / 2, a.top + 8);
    return { hits, aTop: Math.round(a.top), aBottom: Math.round(a.bottom), audioBottom: Math.round(audio.bottom),
      hitIsPad: !!hit && !!hit.closest('#pad-buttons [data-code=KeyX]') };
  });
  expect(covered.hits, 'audio bar does not overlap the controller or CRT').toEqual([]);
  expect(covered.hitIsPad, 'top of the A button is reachable (not under the audio bar)').toBe(true);
  // Prove it with a real touch on the top of A while the audio bar is showing:
  // the top of the button sits above the overlay, so the tap must reach the
  // game and leave it running.
  const aBox = (await page.locator('#pad-buttons [data-code=KeyX]').boundingBox())!;
  const aTopTap = () => touchAt(page, aBox.x + aBox.width / 2, aBox.y + 8, 60);
  const frameState = () => page.evaluate(() => ((window.frames[0] as any).__nesPlayer?.state ?? null));
  const frameDowns = () => page.evaluate(() => ((window.frames[0] as any).__nesPlayer?.buttonDowns ?? []).filter((e: any) => e.button === 'A').length);
  await expect.poll(frameState, { timeout: 10_000 }).toBe('ready');
  const volBefore = await page.locator('#cab-volume').inputValue();
  await aTopTap(); // hits the pad's A, not the slider that is 10 px away
  await page.waitForTimeout(150);
  expect(await page.locator('#cab-volume').inputValue(), 'tap on A did not move the volume slider').toBe(volBefore);
  await page.locator('#pad-meta [data-code=Enter]').click(); // hub Start boots the ROM
  await expect.poll(frameState, { timeout: 10_000 }).toBe('running');
  await aTopTap();
  await expect.poll(frameDowns, { timeout: 5_000 }).toBeGreaterThan(0);
  await page.locator('#cab-volume').fill('30');
  await expect.poll(async () => (await player())?.audio.volume, { timeout: 5000 }).toBeCloseTo(0.3, 2);
  await mute.focus();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await player())?.audio.muted, { timeout: 5000 }).toBe(true);
  // The iframe reports back: a change made in the player updates the cabinet.
  await page.evaluate(() => {
    const doc = (document.getElementById('game-frame') as HTMLIFrameElement).contentDocument!;
    const slider = doc.getElementById('volume') as HTMLInputElement;
    slider.value = '45';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect.poll(async () => page.locator('#cab-volume').inputValue(), { timeout: 5000 }).toBe('45');
  // The player's own bar stays hidden inside the cabinet iframe.
  expect(await page.evaluate(() => {
    const doc = (document.getElementById('game-frame') as HTMLIFrameElement).contentDocument;
    return !!doc && !!doc.querySelector('.audio-bar') &&
      getComputedStyle(doc.querySelector('.audio-bar')!).display === 'none';
  }), 'player audio bar hidden in cabinet').toBe(true);
  // Switching to a non-NES game removes the cabinet audio control.
  const nonNes = await page.evaluate(() => {
    const select = document.getElementById('cab-switcher') as HTMLSelectElement;
    const option = Array.from(select.options).find((o) => o.value === 'monster-league-arcade');
    if (!option) return null;
    select.value = option.value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return option.value;
  });
  if (nonNes) {
    await expect.poll(() => page.evaluate(() => (window as any).__cabinetReady ?? false)).toBe(nonNes);
    await expect(page.locator('#cab-audio')).toBeHidden();
  }
  await ctx.close();
});

// Upright, the header is one row. The sound controls must not push anything off
// the right edge or squeeze the game list down to its arrow.
for (const width of [320, 360, 390, 412]) {
  test(`upright cabinet header fits its controls and the game name at ${width} px`, async ({ browser }) => {
    const ctx = await touchCtx(browser, { width, height: 700 });
    const page = await ctx.newPage();
    for (const slug of ['cat-herding', 'guild-and-greed']) {
      await page.goto(`/cabinet/?game=${slug}`, { waitUntil: 'domcontentloaded' });
      await expect.poll(() => page.evaluate(() => (window as any).__cabinetReady ?? false)).toBe(slug);
      const boxes = await page.evaluate(() =>
        ['.nav-btn', '#cab-switcher', '#btn-pad', '#btn-full', '#cab-mute', '#cab-volume'].map((sel) => {
          const r = document.querySelector(sel)!.getBoundingClientRect();
          return { sel, left: r.left, right: r.right, width: r.width };
        }));
      let edge = 0;
      for (const b of boxes) {
        expect(b.left, `${slug}: ${b.sel} starts after the control before it`).toBeGreaterThanOrEqual(edge);
        expect(b.right, `${slug}: ${b.sel} ends on screen`).toBeLessThanOrEqual(width);
        edge = b.right;
      }
      expect(boxes[1].width, `${slug}: the game list has room for a name`).toBeGreaterThanOrEqual(width < 360 ? 60 : 84);
      expect(boxes[5].width, `${slug}: the volume slider can be dragged`).toBeGreaterThanOrEqual(44);
      await expect(page.getByRole('link', { name: 'Arcade Floor' })).toBeVisible();
    }
    await ctx.close();
  });
}

test('direct page sideways: the audio bar covers neither the game nor the buttons', async ({ browser }) => {
  for (const viewport of [PHONES.landscape, { width: 667, height: 375 }, { width: 844, height: 390 }, { width: 915, height: 412 }]) {
    const ctx = await touchCtx(browser, viewport);
    const page = await ctx.newPage();
    await page.goto('/cat-herding/', { waitUntil: 'load' });
    await playerReady(page);
    const layout = await page.evaluate(() => {
      const rect = (el: Element) => el.getBoundingClientRect();
      const bar = rect(document.querySelector('.audio-bar')!);
      const covered = [document.querySelector('#stage')!, ...document.querySelectorAll('#touch [data-btn]')].filter((el) => {
        const b = rect(el);
        return Math.min(bar.right, b.right) > Math.max(bar.left, b.left) &&
          Math.min(bar.bottom, b.bottom) > Math.max(bar.top, b.top);
      }).map((el) => el.id || el.getAttribute('data-btn'));
      return {
        covered,
        right: bar.right,
        mute: { w: rect(document.querySelector('#mute')!).width, h: rect(document.querySelector('#mute')!).height },
        slider: rect(document.querySelector('#volume')!).width,
      };
    });
    const at = `${viewport.width}x${viewport.height}`;
    expect(layout.covered, `${at}: nothing under the audio bar`).toEqual([]);
    expect(layout.right, `${at}: audio bar on screen`).toBeLessThanOrEqual(viewport.width);
    expect(Math.min(layout.mute.w, layout.mute.h), `${at}: mute is thumb-sized`).toBeGreaterThanOrEqual(44);
    expect(layout.slider, `${at}: slider can be dragged`).toBeGreaterThanOrEqual(36);
    await ctx.close();
  }
});

// The game fills the window, so the key list and the credits are one click away
// instead of below it. The licence and origin links have to stay reachable.
for (const kind of ['desktop', 'phone'] as const) {
  test(`direct page (${kind}): controls and credits open over the paused game`, async ({ browser }) => {
    const ctx = kind === 'phone'
      ? await touchCtx(browser, PHONES.portrait)
      : await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const page = await ctx.newPage();
    for (const slug of [...NES_PLAYERS, '8bitspace']) {
      await page.goto(`/${slug}/`, { waitUntil: 'domcontentloaded' });
      await startRom(page);
      const state = () => page.evaluate(() => (window as any).__nesPlayer.state);
      const open = page.getByRole('button', { name: 'Controls and credits' });
      const box = (await open.boundingBox())!;
      expect(box.height, `${slug}: button is thumb-sized`).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width, `${slug}: button is on screen`).toBeLessThanOrEqual(page.viewportSize()!.width);
      await expect(page.locator('.legend')).toBeHidden();
      await open.click();
      await expect(page.locator('.legend')).toBeVisible();
      await expect(page.locator('.legend')).toContainText('Arrow keys');
      for (const href of ['LICENSE-jsnes.txt', 'PROVENANCE.json']) {
        await expect(page.locator(`#help a[href="${href}"]`), `${slug}: ${href}`).toBeVisible();
      }
      await expect(page.locator('#controls-h'), `${slug}: opens at the top`).toBeInViewport({ ratio: 1 });
      await expect(page.locator('#help button'), `${slug}: Close is always in reach`).toBeInViewport({ ratio: 1 });
      if (slug === 'guild-and-greed') await page.screenshot({ path: `test-results/help-${kind}.png` });
      expect(await state()).toBe('paused');
      const before = await dbg(page);
      await page.keyboard.press('x');
      await page.keyboard.press('Enter'); // Close has focus
      await expect(page.locator('#help')).toBeHidden();
      await expect.poll(state, { message: `${slug}: the game goes on` }).toBe('running');
      expect((await dbg(page)).downs, `${slug}: keys used in the panel are not played`).toEqual(before.downs);
      await open.click();
      await expect(page.locator('#help')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('#help')).toBeHidden();
      await expect.poll(state, { message: `${slug}: Escape closes it too` }).toBe('running');
    }
    await ctx.close();
  });
}

test('direct page upright: title and WIP badge both show in full', async ({ browser }) => {
  const ctx = await touchCtx(browser, PHONES.portrait);
  const page = await ctx.newPage();
  for (const slug of [...NES_PLAYERS, '8bitspace']) {
    await page.goto(`/${slug}/`, { waitUntil: 'load' });
    const head = await page.evaluate(() => {
      const h1 = document.querySelector('.bar h1')!;
      const title = document.querySelector('#game-title') as HTMLElement;
      const badge = document.querySelector('#game-label')!;
      return {
        titleCut: title.scrollWidth > title.clientWidth + 1 && getComputedStyle(title).display !== 'inline',
        badgeRight: badge.getBoundingClientRect().right,
        h1Right: h1.getBoundingClientRect().right,
        lines: Math.round(h1.getBoundingClientRect().height),
      };
    });
    expect(head.badgeRight, `${slug}: badge is not cut off`).toBeLessThanOrEqual(head.h1Right + 0.5);
    expect(head.titleCut, `${slug}: title is not shortened`).toBe(false);
    expect(head.lines, `${slug}: header stays on one line`).toBeLessThan(34);
  }
  await ctx.close();
});

// Sideways on a phone with a notch the header moves down by the inset. The audio
// controls must stay thumb-sized and clear of the controller and the game there.
test('landscape audio controls stay clear of the game and the pad below a notch', async ({ browser }) => {
  const ctx = await touchCtx(browser, PHONES.landscape);
  const page = await ctx.newPage();
  await page.goto('/cabinet/?game=cat-herding', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => document.documentElement.style.setProperty('--safe-top', '26px'));
  await expect.poll(() => page.evaluate(() => (window as any).__cabinetReady ?? false)).toBe('cat-herding');
  await expect(page.locator('#pad')).toBeVisible();
  const layout = await page.evaluate(() => {
    const rect = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
    const audio = rect('#cab-audio');
    const parts = ['#pad-buttons', '#pad-stick', '#pad-meta', '#crt-screen'];
    return {
      overlaps: parts.filter((sel) => {
        const b = rect(sel);
        return Math.min(audio.right, b.right) > Math.max(audio.left, b.left) &&
          Math.min(audio.bottom, b.bottom) > Math.max(audio.top, b.top);
      }),
      offScreen: ['#cab-audio', ...parts].filter((sel) => {
        const b = rect(sel);
        return b.left < 0 || b.top < 26 || b.right > innerWidth + 1 || b.bottom > innerHeight + 1;
      }),
      mute: rect('#cab-mute').height,
      volume: rect('#cab-volume').height,
      screen: rect('#crt-screen').height,
    };
  });
  expect(layout.overlaps, 'nothing lies under the audio controls').toEqual([]);
  expect(layout.offScreen, 'everything is on screen and below the notch').toEqual([]);
  expect(layout.mute).toBeGreaterThanOrEqual(44);
  expect(layout.volume).toBeGreaterThanOrEqual(44);
  expect(layout.screen, 'the game keeps most of the height').toBeGreaterThan(PHONES.landscape.height * 0.6);
  await page.screenshot({ path: 'test-results/cabinet-landscape-notch.png' });
  await ctx.close();
});

// The direct page's touch controls must never become a full-viewport layer
// over the game in portrait: only the landscape block positions #touch fixed.
test('direct page touch controls stay below the game in portrait', async ({ browser }) => {
  for (const vp of [PHONES.portrait, { width: 412, height: 839 }]) {
    const ctx = await touchCtx(browser, vp);
    const page = await ctx.newPage();
    await page.goto('/cat-herding/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('body')).toHaveClass(/touch-direct/);
    const geom = await page.evaluate(() => {
      const r = (s: string) => document.querySelector(s)!.getBoundingClientRect();
      const touch = document.querySelector('#touch') as HTMLElement;
      const screen = r('#screen');
      const audio = r('.audio-bar');
      const hit = (x: number, y: number) => {
        const el = document.elementFromPoint(x, y);
        return el ? (el.id || el.className || el.tagName) : null;
      };
      return {
        touchPos: getComputedStyle(touch).position,
        touchTop: r('#touch').top,
        screenBottom: screen.bottom,
        audioTop: audio.top,
        hitScreen: hit(screen.left + screen.width / 2, screen.top + screen.height / 2),
        hitAudio: hit(audio.left + audio.width / 2, audio.top + audio.height / 2),
      };
    });
    expect(geom.touchPos, `#touch is in normal flow at ${vp.width}x${vp.height}`).not.toBe('fixed');
    expect(geom.touchTop, 'touch pad sits below the game screen').toBeGreaterThanOrEqual(geom.screenBottom);
    expect(geom.hitScreen, 'a tap on the screen reaches the page, not the pad').not.toMatch(/data-btn/);
    expect(geom.hitAudio, 'a tap on the audio bar reaches the audio bar').not.toMatch(/data-btn/);
    await ctx.close();
  }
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
  const evidence = evidenceDir();
  mkdirSync(evidence, { recursive: true });
  const games = [...NES_PLAYERS, 'monster-league-arcade'];
  for (const [orientation, viewport] of Object.entries(PHONES)) {
    const ctx = await touchCtx(browser, viewport);
    const page = await ctx.newPage();
    for (const game of games) {
      for (const kind of ['cabinet', 'direct'] as const) {
        const url = kind === 'cabinet' ? `/cabinet/?game=${game}&pad=1` : `/${game}/`;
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
        const path = `${kind}-${game}-${orientation}.png`;
        const shot = await page.screenshot();
        writeEvidence('test-results', path, shot);
        if (evidence !== 'test-results') writeEvidence(evidence, path, shot);
        expect(await page.locator('body').count()).toBe(1);
      }
    }
    await ctx.close();
  }
});
