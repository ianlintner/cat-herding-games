import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const meta = JSON.parse(readFileSync(join(ROOT, 'site/cabinet/games-meta.json'), 'utf8'));
const games: { slug: string; title: string }[] = meta.games;

const NES = new Set(['cat-herding', '8bitspace', 'pawfall', 'guild-and-greed']);
// Void Relic is a DOM/SVG roguelike with a 16:9 layout, not a tall page game.
const WIDE = new Set(['nyan-noodle', 'primordial-swamp', 'shark-city-showdown', 'void-relic', 'gnome-rangers']);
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
  // Read all three facts in one evaluation: the game shares the page's main
  // thread, and Shark City's engine start-up can hold it for longer than a
  // second assertion's own 5 s limit right after the iframe reports loaded.
  await expect
    .poll(
      () =>
        page.evaluate(() => ({
          ready: (window as any).__cabinetReady ?? false,
          src: document.getElementById('game-frame')!.getAttribute('src'),
          sized: document.getElementById('cabinet-viewport')!.getAttribute('data-play-sized'),
        })),
      { timeout: 30000 },
    )
    .toEqual({ ready: slug, src: `/${slug}/`, sized: '1' });
}

// A standard-mapping gamepad every frame sees through navigator.getGamepads
// (addInitScript runs in the iframe too, with its own copy of the object).
async function installPad(page: import('@playwright/test').Page) {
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
}

const PAD_START = 9; // standard mapping
const PAD_RIGHT = 15;

async function setPad(page: import('@playwright/test').Page, button: number, pressed: boolean) {
  await page.evaluate(
    ([b, down]) => {
      const win = (document.getElementById('game-frame') as HTMLIFrameElement).contentWindow as any;
      win.__fakePad.buttons[b as number].pressed = down;
    },
    [button, pressed] as const,
  );
}

/** NES button events the player sent to the emulator so far. */
async function nesEvents(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const d = ((document.getElementById('game-frame') as HTMLIFrameElement).contentWindow as any).__nesPlayer;
    return {
      state: d.state as string,
      downs: d.buttonDowns.map((e: any) => e.button) as string[],
      ups: d.buttonUps.map((e: any) => e.button) as string[],
    };
  });
}

async function startNes(page: import('@playwright/test').Page) {
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await nesEvents(page)).state).toBe('running');
}

async function frameBox(page: import('@playwright/test').Page) {
  const box = await page.locator('#crt-screen').boundingBox();
  if (!box) throw new Error('#crt-screen is not visible');
  return box;
}

// The iframe must fill the CRT exactly (no default 300x150 box, no border) in
// every layout, including the <=960px and touch fallbacks.
async function expectGameFillsScreen(page: import('@playwright/test').Page, label: string) {
  const inner = await page.evaluate(() => {
    const frame = document.getElementById('game-frame') as HTMLIFrameElement;
    const rect = frame.getBoundingClientRect();
    const cs = getComputedStyle(frame);
    return {
      screen: document.querySelector('#crt-screen')!.getBoundingClientRect().toJSON(),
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
  const { screen } = inner;
  expect(inner.border, `${label}: iframe has no border`).toBe(0);
  expect(inner.w, `${label}: iframe width matches #crt-screen`).toBeCloseTo(screen.width, 0);
  expect(inner.h, `${label}: iframe height matches #crt-screen`).toBeCloseTo(screen.height, 0);
  expect(screen.width, `${label}: screen has real size`).toBeGreaterThan(150);
  expect(screen.height, `${label}: screen has real size`).toBeGreaterThan(150);
}

// Run the same layout checks on the warmed 3D game below. Keep one live
// renderer through the three resizes, rather than making the geometry and
// screenshot batches wait on four separate software WebGL cold starts.
const rangers = games.find((game) => game.slug === 'gnome-rangers')!;
const otherGames = games.filter((game) => game !== rangers);
async function expectPlayLayout(page: import('@playwright/test').Page, game: (typeof games)[number]) {
  const { box, stage, scroll } = await page.evaluate(() => ({
    box: document.querySelector('#crt-screen')!.getBoundingClientRect().toJSON(),
    stage: document.querySelector('#cabinet-viewport')!.getBoundingClientRect().toJSON(),
    scroll: { w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight },
  }));
  const vp = page.viewportSize()!;
  expect(scroll.w, `${game.slug}: no horizontal page scroll`).toBeLessThanOrEqual(vp.width);
  expect(scroll.h, `${game.slug}: no vertical page scroll`).toBeLessThanOrEqual(vp.height);
  expect(box.x, `${game.slug}: screen inside the stage`).toBeGreaterThanOrEqual(stage.x - 2);
  expect(box.y, `${game.slug}: screen inside the stage`).toBeGreaterThanOrEqual(stage.y - 2);
  expect(box.x + box.width, `${game.slug}: right edge inside stage`).toBeLessThanOrEqual(stage.x + stage.width + 2);
  expect(box.y + box.height, `${game.slug}: bottom edge inside stage`).toBeLessThanOrEqual(stage.y + stage.height + 2);
  // The whole stage (bezels, marquee, deck) must stay inside the window,
  // not just the document scroll box.
  expect(stage.x, `${game.slug}: stage starts on screen`).toBeGreaterThanOrEqual(-2);
  expect(stage.y, `${game.slug}: stage top on screen`).toBeGreaterThanOrEqual(-2);
  expect(stage.x + stage.width, `${game.slug}: stage right edge on screen`).toBeLessThanOrEqual(vp.width + 2);
  expect(stage.y + stage.height, `${game.slug}: stage bottom edge on screen`).toBeLessThanOrEqual(vp.height + 2);
  if (NES.has(game.slug)) {
    expect(box.height, `${game.slug}: NES screen height >= 78% of window`).toBeGreaterThanOrEqual(vp.height * 0.78);
    expect(box.width / box.height, `${game.slug}: NES 256:240 shape`).toBeCloseTo(256 / 240, 2);
  } else if (WIDE.has(game.slug)) {
    // Card criterion: 85% of stage width OR 78% of window height.
    const wide = box.width >= stage.width * 0.85 || box.height >= vp.height * 0.78;
    expect(wide, `${game.slug}: wide screen fills width or height`).toBe(true);
    expect(box.width / box.height, `${game.slug}: 16:9 shape`).toBeCloseTo(16 / 9, 2);
  } else {
    expect(PAGE.has(game.slug), `${game.slug}: known page-style game`).toBe(true);
    expect(box.height, `${game.slug}: page-style screen is tall`).toBeGreaterThan(vp.height * 0.6);
  }
  await expectGameFillsScreen(page, `${game.slug} at ${vp.width}x${vp.height}`);
}

test.describe('cabinet Play view (desktop)', () => {
  for (const { width, height } of SIZES) {
    test(`screen fills the window without page scroll at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      for (const game of otherGames) {
        await openGame(page, game.slug);
        await expectPlayLayout(page, game);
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
    await installPad(page);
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

  // The press above can land before, inside or after the moment the click moves
  // focus. These hold the mouse button down so the press is always inside it.
  test('a gamepad press made while a cabinet button is being clicked reaches the game', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    await installPad(page);
    await openGame(page, 'cat-herding');
    await startNes(page);
    for (const id of ['#btn-view', '#btn-view', '#btn-crt', '#rail-toggle', '#rail-close', '#cab-mute']) {
      const box = (await page.locator(id).boundingBox())!;
      const before = await nesEvents(page);
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await setPad(page, PAD_START, true);
      await expect
        .poll(async () => (await nesEvents(page)).downs.slice(before.downs.length), { message: `${id}: START pressed during the click` })
        .toEqual(['START']);
      await setPad(page, PAD_START, false);
      await expect
        .poll(async () => (await nesEvents(page)).ups.slice(before.ups.length), { message: `${id}: START released` })
        .toEqual(['START']);
      await page.mouse.up();
      expect((await nesEvents(page)).downs.length, `${id}: START pressed only once`).toBe(before.downs.length + 1);
    }
  });

  // Switching views redraws the whole cabinet, and a slow machine can go longer
  // than a button press without a new animation frame. A gamepad sends no
  // events, so a press that starts and ends in there has to be looked for.
  test('a gamepad press that starts and ends between two animation frames reaches the game', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    await page.addInitScript(() => {
      const raf = window.requestAnimationFrame.bind(window);
      const waiting: FrameRequestCallback[] = [];
      (window as any).__holdFrames = false;
      window.requestAnimationFrame = (cb) =>
        raf((now) => {
          if ((window as any).__holdFrames) waiting.push(cb);
          else cb(now);
        });
      (window as any).__releaseFrames = () => {
        (window as any).__holdFrames = false;
        for (const cb of waiting.splice(0)) window.requestAnimationFrame(cb);
      };
    });
    await installPad(page);
    await openGame(page, 'cat-herding');
    await startNes(page);
    const game = <T>(fn: string) =>
      page.evaluate((f) => ((document.getElementById('game-frame') as HTMLIFrameElement).contentWindow as any).eval(f), fn) as Promise<T>;
    await game('__holdFrames = true');
    await page.waitForTimeout(50);
    const frozenAt = await game<number>('__nesPlayer.frames');
    await setPad(page, PAD_START, true);
    await page.waitForTimeout(60);
    await setPad(page, PAD_START, false);
    await page.waitForTimeout(60);
    expect(await game<number>('__nesPlayer.frames'), 'no frame ran during the press').toBe(frozenAt);
    await game('__releaseFrames()');
    await expect.poll(async () => (await nesEvents(page)).ups).toEqual(['START']);
    expect((await nesEvents(page)).downs).toEqual(['START']);
    // The game saw the button down for one whole emulated frame.
    const [down, up] = await game<[number, number]>('[__nesPlayer.buttonDowns[0].frame, __nesPlayer.buttonUps[0].frame]');
    expect(up - down).toBe(1);
  });

  test('a held gamepad direction survives a click on a cabinet button', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    await installPad(page);
    await openGame(page, 'cat-herding');
    await startNes(page);
    await setPad(page, PAD_RIGHT, true);
    await expect.poll(async () => (await nesEvents(page)).downs).toEqual(['RIGHT']);
    for (const id of ['#btn-view', '#btn-view', '#btn-crt', '#rail-toggle', '#rail-close']) {
      await page.locator(id).click();
      await page.waitForTimeout(80);
    }
    const held = await nesEvents(page);
    expect(held.downs, 'RIGHT is never pressed a second time').toEqual(['RIGHT']);
    expect(held.ups, 'RIGHT is never let go').toEqual([]);
    await setPad(page, PAD_RIGHT, false);
    await expect.poll(async () => (await nesEvents(page)).ups).toEqual(['RIGHT']);
  });

  test('clicking any cabinet button leaves keyboard focus in the game', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    await openGame(page, 'cat-herding');
    await startNes(page);
    await page.evaluate(() => {
      const win = (document.getElementById('game-frame') as HTMLIFrameElement).contentWindow as any;
      win.__blurs = 0;
      win.addEventListener('blur', () => win.__blurs++);
    });
    for (const id of ['#btn-view', '#btn-view', '#btn-crt', '#btn-crt', '#rail-toggle', '#rail-close', '#cab-mute', '#btn-full']) {
      await page.locator(id).click();
      const state = await page.evaluate(() => ({
        active: document.activeElement?.id,
        blurs: ((document.getElementById('game-frame') as HTMLIFrameElement).contentWindow as any).__blurs,
      }));
      expect(state, `${id}: the game never loses focus`).toEqual({ active: 'game-frame', blurs: 0 });
    }
    // The next key plays the game instead of pressing the last button again.
    const before = (await nesEvents(page)).downs.length;
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await nesEvents(page)).downs.slice(before)).toEqual(['START']);
  });

  test('the NES sound controls do not take height from the desktop game', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    const header = async () => (await page.locator('.cab-topbar').boundingBox())!.height;
    await openGame(page, 'nyan-noodle');
    await expect(page.locator('#cab-audio')).toBeHidden();
    const without = await header();
    await openGame(page, 'cat-herding');
    await expect(page.locator('#cab-audio')).toBeVisible();
    expect(await header(), 'header is as slim as for a game without them').toBeCloseTo(without, 0);
  });

  test('dragging the volume slider hands the keyboard back to the game', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    await openGame(page, 'cat-herding');
    await startNes(page);
    const box = (await page.locator('#cab-volume').boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2, { steps: 4 });
    await page.mouse.up();
    const volume = Number(await page.locator('#cab-volume').inputValue());
    expect(volume, 'the drag moved the slider').toBeLessThan(40);
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('game-frame');
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await nesEvents(page)).downs).toContain('RIGHT');
    expect(Number(await page.locator('#cab-volume').inputValue()), 'arrows no longer move the slider').toBe(volume);
    // Reached with Tab or a script, the slider keeps focus for its own keys.
    await page.locator('#cab-volume').focus();
    await page.keyboard.press('ArrowRight');
    expect(Number(await page.locator('#cab-volume').inputValue())).toBe(volume + 1);
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('cab-volume');
  });

  test('the gamepad plays on while a cabinet control has focus, and stops when the window loses it', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    // Headless pages always report focus, so the window's own state is scripted.
    await page.addInitScript(() => {
      (window as any).__windowFocused = true;
      if (window.top === window) document.hasFocus = () => (window as any).__windowFocused;
    });
    await installPad(page);
    await openGame(page, 'cat-herding');
    await startNes(page);
    const windowFocused = (on: boolean) => page.evaluate((v) => { (window as any).__windowFocused = v; }, on);

    await page.locator('#cab-switcher').focus(); // for example an open game list
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('cab-switcher');
    await setPad(page, PAD_RIGHT, true);
    await expect.poll(async () => (await nesEvents(page)).downs).toEqual(['RIGHT']);

    // Now the player switches to another program. The game frame lost focus
    // earlier, so it gets no second blur event and has to notice by itself.
    await windowFocused(false);
    await expect.poll(async () => (await nesEvents(page)).ups).toEqual(['RIGHT']);
    await page.waitForTimeout(300);
    expect((await nesEvents(page)).downs, 'a still-held button is not pressed again').toEqual(['RIGHT']);

    await windowFocused(true);
    await expect.poll(async () => (await nesEvents(page)).downs).toEqual(['RIGHT', 'RIGHT']);
  });

  test('Play sizing is in place before the game list arrives', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/cabinet/games-meta.json', async (route) => {
      await held;
      await route.continue();
    });
    await page.goto('/cabinet/?game=cat-herding', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#cabinet-viewport')).toHaveAttribute('data-play-sized', '1');
    expect(await page.evaluate(() => (window as any).__cabinetReady)).toBe(false);
    release();
    await expect
      .poll(() => page.evaluate(() => (window as any).__cabinetReady ?? false), { timeout: 30000 })
      .toBe('cat-herding');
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

  // 14 and 16 inch MacBooks at their default scaling. Beside a 16:9 game the open
  // rail costs screen size here, so it starts closed and the player can open it.
  for (const { width, height } of [{ width: 1512, height: 982 }, { width: 1728, height: 1117 }]) {
    test(`info rail starts closed at ${width}x${height} and gives the game the room`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openGame(page, 'nyan-noodle');
      await expect(page.locator('body')).toHaveClass(/rail-collapsed/);
      await expect(page.locator('body')).not.toHaveClass(/rail-open/);
      await expect(page.locator('#cab-info')).toBeHidden();
      await expect(page.locator('#rail-toggle')).toBeVisible();
      const closed = await frameBox(page);
      await page.locator('#rail-toggle').click();
      await expect(page.locator('#cab-info')).toBeVisible();
      await expect(page.locator('#rail-close')).toBeVisible();
      await expect.poll(async () => (await frameBox(page)).width).toBeLessThan(closed.width);
      const open = await frameBox(page);
      expect(closed.width * closed.height, 'the closed rail makes the game clearly bigger')
        .toBeGreaterThan(open.width * open.height * 1.2);
      // An explicit choice wins over the default, both ways.
      await page.reload();
      await expect(page.locator('body')).toHaveClass(/rail-open/);
      await page.locator('#rail-close').click();
      await page.reload();
      await expect(page.locator('body')).not.toHaveClass(/rail-open/);
      await expect(page.locator('#rail-toggle')).toBeVisible();
    });
  }

  test('info rail still starts open on a full HD desktop', async ({ page }) => {
    await page.setViewportSize(SIZES[2]);
    await openGame(page, 'nyan-noodle');
    await expect(page.locator('body')).toHaveClass(/rail-open/);
    await expect(page.locator('#cab-info')).toBeVisible();
    await expect(page.locator('#rail-close')).toBeVisible();
    await expect(page.locator('#rail-toggle')).toBeHidden();
  });

  function bindings(page: import('@playwright/test').Page) {
    // Read the rendered <dt>key</dt><dd>action</dd> pairs so a row can only
    // pass by pairing the right key with the right action.
    return page.evaluate(() => {
      const dl = document.getElementById('cab-legend')!;
      const dts = Array.from(dl.querySelectorAll('dt')).map((e) => e.textContent ?? '');
      const dds = Array.from(dl.querySelectorAll('dd')).map((e) => e.textContent ?? '');
      return dts.map((k, i) => [k, dds[i] ?? ''] as [string, string]);
    });
  }

  test('Gnome Rangers fits the whole HUD into Full Cab and releases sizing on switch', async ({ page }) => {
    // Boot at the cold-play test's cabinet size, then resize the live game.
    // Allow a minute to download/start and the loader's own five-minute
    // warmup budget on SwiftShader. Fail immediately on a real load error.
    // The separate cold-play tests keep their tighter startup deadline.
    test.setTimeout(720_000);
    await page.setViewportSize({ width: 1032, height: 610 });
    await openGame(page, rangers.slug);
    await page.waitForFunction(() => {
      const game = document.querySelector<HTMLIFrameElement>('#game-frame')!.contentWindow;
      const note = game?.document.querySelector('#loading #note')?.textContent;
      if (note?.includes('could not be loaded')) throw new Error(note);
      return (game as any)?.__godotReady === true;
    }, null, { timeout: 360_000 });
    // Visit the rail-open size too, then return to the small laptop for
    // the before/after pair. Let the ResizeObservers deliver the new size.
    for (const size of [...SIZES, SIZES[0]]) {
      await page.setViewportSize(size);
      await page.evaluate(() => new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await expectPlayLayout(page, rangers);
      if (size.width === 1920) {
        await expect(page.locator('#cab-legend')).toBeVisible({ timeout: 30_000 });
        expect(await bindings(page)).toEqual([
          ['W A S D', 'Move'],
          ['Mouse / arrows', 'Look'],
          ['Shift', 'Sprint'],
          ['Space', 'Dodge'],
          ['Left click', 'Light attack'],
          ['Right click', 'Heavy attack'],
          ['Hold Q + left click', 'Fire bow'],
          ['Middle click', 'Lock on'],
          ['Wheel', 'Cycle target'],
          ['E', 'Rest / interact / mount / dismount'],
          ['C', 'Whistle for cat'],
          ['R', 'Drink Acorn Flask'],
          ['Esc', 'Pause'],
        ]);
      }
    }
    const shot = (name: string) => page.screenshot({ path: `test-results/cabinet-${name}.png`, animations: 'disabled' });
    await shot(`play-${rangers.slug}-1366x768-after`);
    await page.locator('#btn-view').click();
    await page.waitForFunction(() => document.body.classList.contains('full-cab'));
    // The controls card ends at y=556; the camp prompt begins 156px from
    // the bottom. Merely fitting the iframe to the glass crops the menu.
    await page.waitForFunction(() => {
      const game = document.querySelector<HTMLIFrameElement>('#game-frame')!.contentWindow!;
      return game.innerWidth >= 768 && game.innerHeight >= 720 && (game as any).__godotReady;
    }, null, { timeout: 60_000 });
    await expectGameFillsScreen(page, 'Gnome Rangers in Full Cab');
    await shot(`fullcab-${rangers.slug}-1366x768-before`);
    await page.locator('#btn-view').click();
    await page.waitForFunction(() => document.body.classList.contains('play-view'));
    await expectPlayLayout(page, rangers);
    await page.locator('#btn-view').click();
    await page.waitForFunction(() => document.body.classList.contains('full-cab'));
    const viewport = () => page.locator('#game-frame').evaluate((frame: HTMLIFrameElement) => {
      const game = frame.contentWindow!;
      return { width: game.innerWidth, height: game.innerHeight };
    });
    await page.locator('#cab-switcher').selectOption('pawfall');
    await page.waitForFunction(() => (window as any).__cabinetReady === 'pawfall');
    const glass = await frameBox(page);
    expect((await viewport()).width).toBeCloseTo(glass.width, 0);
    expect((await viewport()).height).toBeCloseTo(glass.height, 0);
    // This NES cartridge's decorative Full Cab window is only 137px
    // high at 1366×768. Switching back must restore a full-size Play view.
    await page.locator('#btn-view').click();
    await expect(page.locator('body')).toHaveClass(/play-view/);
    await expectGameFillsScreen(page, 'next NES cartridge in Play view');
  });

  test('non-NES legends show configured keyboard bindings', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    await openGame(page, 'cat-herding');
    await page.evaluate(() => localStorage.setItem('chg-rail', 'open'));
    const legend = page.locator('#cab-legend');
    // Monster League: configured controls (games-meta.json) → real keys.
    await openGame(page, 'monster-league-arcade');
    expect(await bindings(page)).toEqual([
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
    expect(await bindings(page)).toEqual([
      ['1 / A', 'Attack'],
      ['2 / D', 'Defend'],
      ['3 / S', 'Ability'],
      ['4 / F', 'Flee'],
      ['Enter', 'Start / dismiss'],
      ['M', 'Mute'],
      ['Mouse / touch', 'Menus & map'],
    ]);
    const swampKeys = (await bindings(page)).map(([k]) => k).join(' | ');
    expect(swampKeys, 'no unwired navigation row').not.toMatch(/arrow|nav/i);

    await openGame(page, 'shark-city-showdown');
    expect(await bindings(page)).toEqual([
      ['W A S D', 'Move'],
      ['Arrows', 'Move (one player)'],
      ['J / Z', 'Punch'],
      ['K / X', 'Jump'],
      ['L / C', 'Spin'],
      ['U / B', 'Back attack'],
      ['Enter', 'Start / open shop'],
      ['Esc', 'Pause'],
    ]);

    // Nyan Noodle: ServiceScene adds SPACE, W, 1-6; ESC opens the Paused
    // overlay (audio/pause.ts) offering resume + audio settings.
    await openGame(page, 'nyan-noodle');
    expect(await bindings(page)).toEqual([
      ['Space / W', 'Heat broth'],
      ['Space', 'Stop noodles / Serve'],
      ['1 – 6', 'Add topping'],
      ['Esc', 'Pause / audio'],
    ]);

    await openGame(page, 'space-tycoon');
    expect(await bindings(page)).toEqual([['Mouse / touch', 'Tap, drag or click to play']]);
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

  test('before/after screenshots of the other games at 1366x768', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    for (const game of otherGames) {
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
