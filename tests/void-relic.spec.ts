/**
 * Void Relic is a DOM/SVG card roguelike, so the hub's canvas-based smoke and
 * cabinet checks prove nothing about playing it. These tests drive it the way
 * a player does — click/tap New Run, pick a map node, play a card, end the
 * turn — on the direct page and inside Cabinet Mode (desktop and a real touch
 * phone context), and prove the save is written under the game's own key,
 * survives a reload and is resumed with Continue.
 *
 * Regression coverage for review finding #4 on PR #24: the earlier test used
 * mouse clicks on a desktop context after resizing, stopped at the first fight
 * without playing a card, and reused one origin's storage across sizes.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { recordLabels } from './void-relic-labels';

const ROOT = new URL('..', import.meta.url).pathname;
const { games } = JSON.parse(readFileSync(join(ROOT, 'games.json'), 'utf8'));
const GAME = games.find((g: { slug: string }) => g.slug === 'void-relic') as { buildSha: string };

/** Every key the game writes must be in its own namespace (no clash with other cabinets). */
const VR_KEY = /^void-relic[.:]/;
const SAVE_KEY = 'void-relic.save.v1';
/** Seed whose floor-1 fight nodes Void Relic's own e2e suite uses. */
const FIGHT_SEED = 'combat-map-2';

type Failure = { url?: string; message: string };

function track(page: Page) {
  const failures: Failure[] = [];
  page.on('requestfailed', (r) => failures.push({ url: r.url(), message: `${r.url()} (${r.failure()?.errorText})` }));
  page.on('response', (r) => {
    if (r.status() >= 400) failures.push({ url: r.url(), message: `${r.url()} (HTTP ${r.status()})` });
  });
  page.on('console', (m) => {
    if (m.type() === 'error' && m.text().includes('Failed to load resource')) return;
    if (m.type() === 'error') failures.push({ message: `console: ${m.text()}` });
  });
  page.on('pageerror', (e) => failures.push({ message: `pageerror: ${e.message}` }));
  return failures;
}

/** True when the element's centre is on-screen and is the topmost thing there. */
async function hitOk(loc: Locator): Promise<boolean> {
  return loc.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    if (cx < 0 || cy < 0 || cx > window.innerWidth || cy > window.innerHeight) return false;
    const top = document.elementFromPoint(cx, cy);
    return top !== null && (top === el || el.contains(top));
  });
}

/** Click with the mouse, or send a real finger tap (CDP touch) on touch devices. */
async function activate(page: Page, loc: Locator, touch: boolean): Promise<void> {
  if (!touch) {
    await loc.click();
    return;
  }
  await expect(await hitOk(loc), 'centre must be on-screen and hit-testable before tap').toBe(true);
  const box = (await loc.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

/** Scroll a control into view inside whatever scrolls (page or hand row). */
async function reveal(loc: Locator): Promise<void> {
  await loc.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' })).catch(() => {});
}

/** Bring a title-screen control into view (phone landscape frames need a scroll) and tap it. */
async function activateTitle(page: Page, frame: Frame, loc: Locator, touch: boolean): Promise<void> {
  await reveal(loc);
  await activate(page, loc, touch);
}

/**
 * Tap a hand card for real. On a phone the hand is a horizontal scroller, so
 * bring the card's centre into the hand's visible window first and verify the
 * centre is the topmost element before the touch lands.
 */
async function tapCard(page: Page, frame: Frame, card: Locator, touch: boolean): Promise<void> {
  if (!touch) {
    await card.click();
    return;
  }
  const hand = frame.locator('.hand');
  for (let i = 0; i < 8 && !(await hitOk(card)); i++) {
    const hb = (await hand.boundingBox())!;
    const cb = (await card.boundingBox())!;
    // The card is to the right of the hand's centre, so scroll forward to bring
    // it in; a card left of the centre needs a negative scroll instead.
    await hand.evaluate((h, dx) => {
      h.scrollLeft += dx;
    }, cb.x + cb.width / 2 > hb.x + hb.width / 2 ? cb.width * 0.7 : -cb.width * 0.7);
  }
  expect(await hitOk(card), 'card is visible in the hand').toBe(true);
  await activate(page, card, true);
}

/**
 * Pick a targetable unit whose centre is genuinely on-screen and hit-testable.
 * Ally-target cards mark heroes, enemy-target cards mark enemies, and the
 * short phone-landscape frame can clip a unit behind the HUD, so scroll each
 * candidate into view before hit-testing it (the game itself scrolls the unit
 * row, not the page: scrollIntoView on the unit is the same thing a player
 * does by swiping the row).
 */
async function pickTarget(page: Page, frame: Frame, touch: boolean, label: string): Promise<Locator> {
  const targets = frame.locator('.unit.targetable');
  const n = await targets.count();
  expect(n, `${label}: a selected card marks at least one target`).toBeGreaterThan(0);
  for (let i = 0; i < n; i++) {
    const t = targets.nth(i);
    if (!touch) return t;
    await t.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' })).catch(() => {});
    if (await hitOk(t)) return t;
  }
  throw new Error(`${label}: no targetable unit is on-screen and hit-testable`);
}

/**
 * The player's frame: the page itself for the direct URL, or the cabinet's
 * same-origin #game-frame iframe. Storage is shared because it is same-origin.
 */
type Frame = Page | import('@playwright/test').FrameLocator;

function keys(page: Page) {
  return page.evaluate(() => Object.keys(localStorage));
}

// The hand and save appear before the unit SVG requests finish. Reloading then
// cancels legitimate requests. Require actual art (never the error fallback)
// on every unit in this seeded fight before playing or leaving it.
async function expectFightArt(frame: Frame, label: string): Promise<void> {
  const units = frame.locator('main.combat .unit');
  await expect.poll(
    () => units.evaluateAll((nodes: Element[]) => nodes.length === 0 ? ['no units'] : nodes
      .filter((node) => !node.querySelector('.puppet svg.puppet-svg:not(.placeholder)'))
      .map((node) => node.getAttribute('data-def') ?? 'unknown unit')),
    { message: `${label}: waiting for real unit art`, timeout: 15_000 },
  ).toEqual([]);
}

/** New Run (fixed seed) -> map -> first Fight -> play a card -> End Turn -> turn 2. */
async function playToTurnTwoAndSave(page: Page, frame: Frame, touch: boolean, label: string): Promise<void> {
  const seed = frame.locator('.seed-input');
  await expect(seed, `${label}: title screen with seed field`).toBeVisible();
  await reveal(seed);
  await seed.fill(FIGHT_SEED);
  await activateTitle(page, frame, frame.locator('.new-button'), touch);
  await expect(frame.locator('main.map-screen'), `${label}: map shows after New Run`).toBeVisible();
  await activateTitle(page, frame, frame.locator('button.map-node.reachable[data-type="fight"]').first(), touch);
  await expect(frame.locator('main.combat'), `${label}: entering a fight node mounts combat`).toBeVisible();
  await expect(frame.locator('.hand .card').first()).toBeVisible();
  await expect(frame.locator('main.combat')).toHaveAttribute('data-turn', '1');
  await expectFightArt(frame, label);

  // The journey is saved as soon as the fight node is entered.
  expect(await keys(page), `${label}: save written on entering the fight`).toContain(SAVE_KEY);

  // Play one card for real: select it, pick a target or tap again to play, and
  // assert it leaves the hand and spends energy. An enemy-target attack is
  // preferred so the hit lands on a real enemy; the seed's turn-1 hand has one.
  const energyBefore = Number(await frame.locator('.energy-now').textContent());
  const preferred = frame.locator('.hand .card[data-playable="true"][data-target="enemy"]').first();
  const card = (await preferred.count()) > 0 ? preferred : frame.locator('.hand .card[data-playable="true"]').first();
  const iid = await card.getAttribute('data-iid');
  expect(iid, `${label}: a playable card is dealt on turn 1`).toBeTruthy();
  await tapCard(page, frame, card, touch);
  const targeting = frame.locator('main.combat[data-targeting="true"]');
  const status = frame.locator('.status-line');
  await expect
    .poll(async () => (await targeting.count()) > 0 || /tap it again|click it again/i.test((await status.textContent()) ?? ''), {
      message: `${label}: selecting the card asks for a target or a second tap`,
    })
    .toBe(true);
  if ((await targeting.count()) > 0) {
    const target = await pickTarget(page, frame, touch, label);
    if (!touch) await target.click();
    else {
      const box = (await target.boundingBox())!;
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    }
  } else {
    // Self / no-target cards: a second tap plays the selected card.
    await tapCard(page, frame, frame.locator(`.hand .card[data-iid="${iid}"]`), touch);
  }
  await expect(frame.locator(`.hand .card[data-iid="${iid}"]`), `${label}: played card leaves the hand`).toHaveCount(0);
  expect(
    Number(await frame.locator('.energy-now').textContent()),
    `${label}: playing the card spends energy`,
  ).toBeLessThan(energyBefore);
  await expect(frame.locator('main.combat')).toHaveAttribute('data-targeting', 'false');

  // End the turn: the enemies act and turn 2 begins.
  await activateTitle(page, frame, frame.locator('.end-turn'), touch);
  await expect(frame.locator('main.combat'), `${label}: End Turn advances to turn 2`).toHaveAttribute('data-turn', '2', {
    timeout: 15_000,
  });
  await expect(frame.locator('main.combat')).toHaveAttribute('data-phase', 'player');

  // Every key the game owns is namespaced to void-relic.* — no clash with other cabinets.
  for (const k of await keys(page)) expect(k, `${label}: storage key ${k} is void-relic scoped`).toMatch(VR_KEY);
}

/**
 * After a reload: Continue is offered and resumes the run. Void Relic saves a
 * pre-fight checkpoint, so Continue replays the saved fight from turn 1 of the
 * same encounter — not the turn-2 state we left. Prove the encounter is the
 * same one and that it is still playable (a card is dealt, End Turn works).
 */
async function resumeFromSave(page: Page, frame: Frame, touch: boolean, label: string): Promise<void> {
  const cont = frame.locator('.continue-button');
  await expect(cont, `${label}: Continue is offered after reload`).toBeVisible();
  await expect(frame.locator('.new-button')).toBeVisible();
  await activateTitle(page, frame, cont, touch);
  const combat = frame.locator('main.combat');
  await expect(combat, `${label}: Continue resumes the saved fight`).toBeVisible();
  await expect(combat).toHaveAttribute('data-turn', '1');
  await expect(combat).toHaveAttribute('data-phase', 'player');
  await expect(combat).toHaveAttribute('data-act', '1');
  await expectFightArt(frame, `${label} after Continue`);
  await expect(frame.locator('.hand .card').first(), `${label}: the resumed fight deals a hand`).toBeVisible();
  expect(await keys(page), `${label}: save survives reload`).toContain(SAVE_KEY);
  // The resumed run is the same journey: playing on from it still advances.
  await activateTitle(page, frame, frame.locator('.end-turn'), touch);
  await expect(combat, `${label}: the resumed fight is playable (End Turn -> turn 2)`).toHaveAttribute('data-turn', '2', {
    timeout: 15_000,
  });
}

async function openCabinet(page: Page): Promise<Frame> {
  await expect.poll(() => page.evaluate(() => (window as any).__cabinetReady ?? false), { timeout: 30_000 }).toBe(
    'void-relic',
  );
  await expect(page.locator('#game-frame')).toHaveAttribute('src', '/void-relic/');
  // The shell assigns the cabinet image after fetching its metadata, often
  // after window.load. Reloading or closing then can abort a healthy request.
  const cabinetArt = page.locator('#cabinet-img');
  await expect(cabinetArt).toHaveAttribute('src', '/cabinets/void-relic.webp');
  await expect(cabinetArt).toHaveJSProperty('complete', true);
  await expect
    .poll(() => cabinetArt.evaluate((image: HTMLImageElement) => image.naturalWidth), {
      message: '#cabinet-img decoded',
    })
    .toBeGreaterThan(0);
  return page.frameLocator('#game-frame');
}

async function cabinetReload(page: Page): Promise<Frame> {
  await page.reload({ waitUntil: 'domcontentloaded' });
  return openCabinet(page);
}

// Load a known formation before the map rolls a random encounter. The cabinet
// and direct page share an origin, but each test starts with a fresh save.
async function stageFight(page: Page, frame: Frame, encounter: 'wraithConduit' | 'broodFlood' | 'vaultWarden') {
  await frame.locator('.seed-input').fill(FIGHT_SEED);
  await activateTitle(page, frame, frame.locator('.new-button'), true);
  await expect(frame.locator('main.map-screen')).toBeVisible();
  await page.evaluate(({ key, encounter }) => {
    const save = JSON.parse(localStorage.getItem(key)!);
    const tile = save.map.floors[0][0];
    tile.type = encounter === 'vaultWarden' ? 'boss' : 'fight';
    save.at = tile.id;
    save.visited = [tile.id];
    save.node = { nodeId: tile.id, kind: tile.type, encounter, picks: [] };
    save.relics = ['emberLantern', 'dampenerCoil', 'surgeonsSigil', 'hoardersSatchel', 'crackedOptic', 'broodGlassShard'];
    if (encounter === 'wraithConduit') {
      save.act = 2;
      save.totalFloorsCleared = 5;
      save.relics.push('candleStub', 'luckyTooth');
    }
    localStorage.setItem(key, JSON.stringify(save));
  }, { key: SAVE_KEY, encounter });
}

test.describe('void-relic direct (/void-relic/)', () => {
  test('desktop: plays a card, ends the turn, saves and resumes after reload', async ({ page }) => {
    const failures = track(page);
    const res = await page.goto('/void-relic/', { waitUntil: 'load' });
    expect(res?.status()).toBe(200);
    await playToTurnTwoAndSave(page, page, false, 'direct desktop');
    await page.reload({ waitUntil: 'load' });
    await resumeFromSave(page, page, false, 'direct desktop');
    expect(failures.map((f) => f.message), 'no console errors / failed requests').toEqual([]);
  });

  // The card's display checks, direct: 1440x900 at 2x pixel density and
  // 1920x1080. Fresh contexts so storage never carries over.
  for (const { width, height, dpr, label } of [
    { width: 1440, height: 900, dpr: 2, label: 'direct 1440x900@2' },
    { width: 1920, height: 1080, dpr: 1, label: 'direct 1920x1080' },
  ]) {
    test(`${label}: plays a card, ends the turn, saves and resumes after reload`, async ({ browser }) => {
      const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr });
      const page = await ctx.newPage();
      const failures = track(page);
      const res = await page.goto('/void-relic/', { waitUntil: 'load' });
      expect(res?.status()).toBe(200);
      await playToTurnTwoAndSave(page, page, false, label);
      await page.reload({ waitUntil: 'load' });
      await resumeFromSave(page, page, false, label);
      expect(failures.map((f) => f.message), `${label}: no console errors / failed requests`).toEqual([]);
      await ctx.close();
    });
  }

  test('short phone: enemy moves clear the hand and full header across layout changes', async ({ browser }) => {
    const ctx = await browser.newContext({
      viewport: { width: 641, height: 320 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce',
    });
    const page = await ctx.newPage();
    const failures = track(page);
    // No Web Audio: exercise the longest label through the game's own toggle.
    await page.addInitScript(() => {
      Reflect.deleteProperty(window, 'AudioContext');
      Reflect.deleteProperty(window, 'webkitAudioContext');
    });
    await page.goto('/void-relic/');
    await stageFight(page, page, 'wraithConduit');
    await page.reload();
    await activateTitle(page, page, page.locator('.continue-button'), true);
    await expect(page.locator('.combat-relic')).toHaveCount(8);
    await expect(page.locator('.enemy .intent-btn')).toHaveCount(3);
    await expect(page.locator('.unit .puppet svg.puppet-svg')).toHaveCount(6);
    await expect(page.locator('.sound-toggle')).toHaveText('Sound: unavailable');
    await expect(page.locator('.sound-toggle')).toHaveAttribute('aria-disabled', 'true');
    await page.addStyleTag({ content: ".combat { --font-display: 'DejaVu Serif', Georgia, serif; }" });
    for (const [width, height] of [
      [641, 320], [568, 320], [568, 361], [844, 390], [480, 320], [320, 320], [320, 521],
      [320, 701], [641, 521], [844, 521], [1101, 545],
    ]) {
      await page.setViewportSize({ width, height });
      const room = await page.locator('main.combat').evaluate(async (el) => {
        await el.ownerDocument.fonts.ready;
        const all = (s: string) => [...el.querySelectorAll(s)].map((n) => n.getBoundingClientRect());
        const sound = all('.sound-toggle')[0];
        const dread = all('.dread-label')[0];
        return {
          moves: [...el.querySelectorAll('.intent-name')].filter((n) => n.getBoundingClientRect().height && n.textContent?.trim()).length,
          title: all('.enc-name')[0].width,
          sound: Math.max(dread.left - sound.right, dread.top - sound.bottom),
          top: Math.min(...all('.enemy .intent-btn').map((r) => r.top)) - all('.hud')[0].bottom,
          bottom: all('.status-line')[0].top - Math.max(...all('.unit .plate').map((r) => r.bottom)),
          art: Math.min(...all('.unit .puppet svg.puppet-svg').map((r) => r.height)),
        };
      });
      expect(room.moves, `named moves at ${width}×${height}`).toBe(3);
      expect(room.title, `encounter name at ${width}×${height}`).toBeGreaterThan(0);
      expect(room.sound, `Sound clears Dread at ${width}×${height}`).toBeGreaterThanOrEqual(0);
      expect(room.top, `intents clear the header at ${width}×${height}`).toBeGreaterThanOrEqual(-0.5);
      expect(room.bottom, `plates clear the hand at ${width}×${height}`).toBeGreaterThanOrEqual(-0.5);
      expect(room.art, `figures remain visible at ${width}×${height}`).toBeGreaterThanOrEqual(16);
    }
    expect(failures).toEqual([]);
    await ctx.close();
  });

  test('phone portrait (touch): taps through to turn 2, saves and resumes after reload', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    const failures = track(page);
    const res = await page.goto('/void-relic/', { waitUntil: 'load' });
    expect(res?.status()).toBe(200);
    await playToTurnTwoAndSave(page, page, true, 'direct phone portrait');
    await page.reload({ waitUntil: 'load' });
    await resumeFromSave(page, page, true, 'direct phone portrait');
    expect(failures.map((f) => f.message)).toEqual([]);
    await ctx.close();
  });

  test('phone landscape (touch): taps through to turn 2, saves and resumes after reload', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    const failures = track(page);
    const res = await page.goto('/void-relic/', { waitUntil: 'load' });
    expect(res?.status()).toBe(200);
    await playToTurnTwoAndSave(page, page, true, 'direct phone landscape');
    await page.reload({ waitUntil: 'load' });
    await resumeFromSave(page, page, true, 'direct phone landscape');
    expect(failures.map((f) => f.message)).toEqual([]);
    await ctx.close();
  });
});

test.describe('void-relic in the arcade cabinet', () => {
  test('desktop cabinet (1366x768): plays a card, saves and resumes after reload', async ({ page }) => {
    const failures = track(page);
    await page.setViewportSize({ width: 1366, height: 768 });
    const res = await page.goto('/cabinet/?game=void-relic', { waitUntil: 'domcontentloaded' });
    expect(res?.status()).toBe(200);
    const frame = await openCabinet(page);
    await playToTurnTwoAndSave(page, frame, false, 'cabinet desktop');
    const reloaded = await cabinetReload(page);
    await resumeFromSave(page, reloaded, false, 'cabinet desktop');
    expect(failures.map((f) => f.message)).toEqual([]);
  });

  // The card's display checks: 1440x900 at 2x pixel density and 1920x1080 in
  // the cabinet. Each runs in its own context so storage never carries over.
  for (const { width, height, dpr, label } of [
    { width: 1440, height: 900, dpr: 2, label: 'cabinet desktop 1440x900@2' },
    { width: 1920, height: 1080, dpr: 1, label: 'cabinet desktop 1920x1080' },
  ]) {
    test(`${label}: plays a card, saves and resumes after reload`, async ({ browser }) => {
      const ctx = await browser.newContext({
        viewport: { width, height },
        deviceScaleFactor: dpr,
      });
      const page = await ctx.newPage();
      const failures = track(page);
      await page.goto('/cabinet/?game=void-relic', { waitUntil: 'domcontentloaded' });
      const frame = await openCabinet(page);
      // The cabinet screen fits the window and the game fills it at this size.
      const scroll = await page.evaluate(() => ({
        w: document.documentElement.scrollWidth,
        h: document.documentElement.scrollHeight,
      }));
      expect(scroll.w, `${label}: no horizontal page scroll`).toBeLessThanOrEqual(width);
      expect(scroll.h, `${label}: no vertical page scroll`).toBeLessThanOrEqual(height);
      await playToTurnTwoAndSave(page, frame, false, label);
      const reloaded = await cabinetReload(page);
      await resumeFromSave(page, reloaded, false, label);
      expect(failures.map((f) => f.message)).toEqual([]);
      await ctx.close();
    });
  }

  test('phone cabinet (touch, portrait): tapping cards plays the fight and resumes', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    const failures = track(page);
    await page.goto('/cabinet/?game=void-relic', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('body')).toHaveClass(/touch-ui/);
    const frame = await openCabinet(page);
    await playToTurnTwoAndSave(page, frame, true, 'cabinet phone portrait');
    const reloaded = await cabinetReload(page);
    await resumeFromSave(page, reloaded, true, 'cabinet phone portrait');
    expect(failures.map((f) => f.message)).toEqual([]);
    await ctx.close();
  });

  test('phone cabinet (touch, landscape): tapping cards plays the fight and resumes', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 750, height: 342 }, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    const failures = track(page);
    await page.goto('/cabinet/?game=void-relic', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('body')).toHaveClass(/touch-ui/);
    const frame = await openCabinet(page);
    await playToTurnTwoAndSave(page, frame, true, 'cabinet phone landscape');
    const reloaded = await cabinetReload(page);
    await resumeFromSave(page, reloaded, true, 'cabinet phone landscape');
    expect(failures.map((f) => f.message)).toEqual([]);
    await ctx.close();
  });

  test('a turn of the phone keeps the selected attack and leaves the target tappable', async ({ browser }) => {
    const landscape = { width: 620, height: 340 };
    const ctx = await browser.newContext({ viewport: landscape, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    const failures = track(page);
    await page.goto('/cabinet/?game=void-relic');
    const frame = await openCabinet(page);
    // This seed deals Siege Fist. Its recoil warning covers the plates on a short screen.
    await frame.locator('.seed-input').fill('intent-29');
    await activateTitle(page, frame, frame.locator('.new-button'), true);
    await activateTitle(page, frame, frame.locator('button.map-node.reachable[data-type="fight"]').first(), true);
    const figures = frame.locator('.enemy .puppet svg.puppet-svg');
    await expect(figures).toHaveCount(3);
    const centers = () => figures.evaluateAll((nodes) => nodes.map((n) => {
      const r = n.getBoundingClientRect();
      return r.left + r.width / 2;
    }));
    await frame.locator('main.combat').evaluate(async (el) => { await el.ownerDocument.fonts.ready; });
    const glows = () => frame.locator('.enemy .puppet').evaluateAll((nodes) =>
      nodes.map((el) => getComputedStyle(el).filter.includes('drop-shadow(')));
    const resting = await centers();
    expect(await glows()).toEqual([false, false, false]);
    const siege = frame.locator('.card[data-card="siegeFist"]');
    await tapCard(page, frame, siege, true);
    await expect(frame.locator('.detail-card')).toContainText('Recoil');
    await expect(frame.locator('.enemy.targetable')).toHaveCount(3);
    await expect.poll(glows).toEqual([true, true, true]);
    const aimed = await centers();
    expect(aimed).toHaveLength(resting.length);
    aimed.forEach((x, i) => expect(Math.abs(x - resting[i]), 'aiming does not move an enemy').toBeLessThan(1));
    await activate(page, frame.locator('.detail-close'), true);
    await expect(frame.locator('.hud-detail')).toBeHidden();
    await expect(siege).toHaveClass(/selected/);
    await expect(frame.locator('.energy-now')).toHaveText('3');
    const target = frame.locator('.enemy.targetable .plate').first();
    await expect.poll(() => hitOk(target)).toBe(true);
    const compact = frame.locator('html[data-chg-compact]');
    await expect(compact).toHaveCount(1);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(compact).toHaveCount(0);
    await expect(siege).toHaveClass(/selected/);
    await expect.poll(glows).toEqual([true, true, true]);
    await page.setViewportSize(landscape);
    await expect(compact).toHaveCount(1);
    await expect(frame.locator('.energy-now')).toHaveText('3');
    await expect.poll(() => hitOk(target)).toBe(true);
    await activate(page, target, true);
    await expect(frame.locator('.energy-now')).toHaveText('1');
    await expect(siege).toHaveCount(0);
    expect(failures).toEqual([]);
    await ctx.close();
  });

  test('narrow portrait: the Warden’s move wraps between words, not before the last letter', async ({ browser }) => {
    const ctx = await browser.newContext({
      viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce',
    });
    const page = await ctx.newPage();
    const failures = track(page);
    await page.goto('/cabinet/?game=void-relic');
    await stageFight(page, await openCabinet(page), 'vaultWarden');
    const fight = await cabinetReload(page);
    await activateTitle(page, fight, fight.locator('.continue-button'), true);
    const move = fight.locator('.enemy .intent-name');
    await expect(move).toHaveText('Brace: Armour Protocols');
    // A 305px game frame used to strand the final s on a line of its own.
    // Allow the move to wrap, but measure the actual ink of the last word.
    const lastWord = await move.evaluate(async (name) => {
      await name.ownerDocument.fonts.ready;
      const range = name.ownerDocument.createRange();
      const text = name.firstChild!;
      range.setStart(text, text.textContent!.lastIndexOf('Protocols'));
      range.setEndAfter(text);
      const lines = [...range.getClientRects()].filter((r) => r.width > 0);
      return { rows: lines.length, size: parseFloat(getComputedStyle(name).fontSize) };
    });
    expect(lastWord.rows).toBe(1);
    expect(lastWord.size).toBeGreaterThanOrEqual(12);
    expect(failures).toEqual([]);
    await ctx.close();
  });

  test('five enemies fit below the relics when the controls move under the hand', async ({ browser }) => {
    // A 320×608 cabinet gives the game 521px of height, just past the single-row hand.
    const ctx = await browser.newContext({
      viewport: { width: 320, height: 608 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce',
    });
    const page = await ctx.newPage();
    const failures = track(page);
    await page.goto('/cabinet/?game=void-relic');
    const frame = await openCabinet(page);
    await stageFight(page, frame, 'broodFlood');
    const fight = await cabinetReload(page);
    await activateTitle(page, fight, fight.locator('.continue-button'), true);
    await expect(fight.locator('.combat-relic')).toHaveCount(6);
    await expect(fight.locator('.enemy .intent-btn')).toHaveCount(5);
    await expect(fight.locator('.hero .plate')).toHaveCount(3);
    await expect(fight.locator('.unit .puppet svg.puppet-svg')).toHaveCount(8);
    const gaps = await fight.locator('main.combat').evaluate(async (combat) => {
      await combat.ownerDocument.fonts.ready;
      const boxes = (selector: string) => [...combat.querySelectorAll(selector)].map((n) => n.getBoundingClientRect());
      const header = boxes('.hud')[0].bottom;
      const message = boxes('.status-line')[0].top;
      return {
        top: Math.min(...boxes('.enemy .intent-btn').map((r) => r.top)) - header,
        bottom: message - Math.max(...boxes('.hero .plate').map((r) => r.bottom)),
        art: Math.min(...boxes('.unit .puppet svg.puppet-svg').map((r) => r.height)),
      };
    });
    expect(gaps.top, 'every intent clears the header').toBeGreaterThanOrEqual(-0.5);
    expect(gaps.bottom, 'heroes clear the message').toBeGreaterThanOrEqual(0);
    expect(gaps.art, 'each figure has room').toBeGreaterThanOrEqual(16);
    expect(failures).toEqual([]);
    await ctx.close();
  });

  // Test the built game inside its real frame. A short cabinet used to hide
  // intent text and shrink card descriptions below the game's 12px floor.
  for (const { width, height, label, compact = true, wide = false } of [
    { width: 568, height: 320, label: 'landscape 568x320' },
    { width: 667, height: 375, label: 'landscape 667x375' },
    { width: 844, height: 390, label: 'landscape 844x390' },
    { width: 320, height: 568, label: 'portrait 320x568' },
    { width: 320, height: 568, label: 'portrait 320x568 wide serif', wide: true },
    { width: 320, height: 687, label: 'portrait 320x687 wide serif', compact: false, wide: true },
    { width: 360, height: 640, label: 'portrait 360x640' },
    { width: 390, height: 664, label: 'portrait 390x664' },
    { width: 360, height: 740, label: 'portrait 360x740', compact: false },
    { width: 390, height: 844, label: 'portrait 390x844', compact: false },
  ]) {
    test(`${label}: every card and enemy intent can be read`, async ({ browser }) => {
      const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true });
      const page = await ctx.newPage();
      await page.goto('/cabinet/?game=void-relic', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('body')).toHaveClass(/touch-ui/);
      const frame = await openCabinet(page);
      await frame.locator('.seed-input').fill(FIGHT_SEED);
      await activateTitle(page, frame, frame.locator('.new-button'), true);
      await expect(frame.locator('main.map-screen')).toBeVisible();
      await activateTitle(page, frame, frame.locator('button.map-node.reachable[data-type="fight"]').first(), true);
      await expect(frame.locator('main.combat')).toBeVisible();

      await expect(frame.locator('.unit .puppet svg.puppet-svg')).toHaveCount(6);
      if (wide) {
        // Stress both ends of the real hand before measuring. At a 305px frame
        // width a wider fallback serif used to put the + under the shortcut.
        await frame.locator('main.combat').evaluate((combat: HTMLElement) => {
          combat.style.setProperty('--font-display', "'DejaVu Serif', Georgia, serif");
          const titles = combat.querySelectorAll('.hand .card-name');
          titles[0].textContent = 'Overwatch+';
          titles[titles.length - 1].textContent = 'Overcharge Rounds+';
        });
      }
      await frame.locator('main.combat').evaluate(async (el) => { await el.ownerDocument.fonts.ready; });
      const report = await frame.locator('main.combat').evaluate((combat) => {
        const doc = combat.ownerDocument;
        const height = doc.documentElement.clientHeight;
        const hud = combat.querySelector('.hud')!.getBoundingClientRect();
        const sound = combat.querySelector('.hud .sound-toggle')!.getBoundingClientRect();
        // Keep both numbers and the slash clear of the orb's dark border.
        const gauge = combat.querySelector('.energy-orb')!;
        const dial = gauge.getBoundingClientRect();
        const digits = doc.createRange();
        digits.selectNodeContents(gauge);
        const ink = digits.getBoundingClientRect();
        const rim = parseFloat(getComputedStyle(gauge).borderLeftWidth);
        const energyInset = Math.min(ink.left - dial.left, dial.right - ink.right) - rim;
        const scroller = combat.querySelector('.hand')!;
        const hand = scroller.getBoundingClientRect();
        const inset = getComputedStyle(scroller);
        // A snapped card needs room on both sides for the price and the swipe cue.
        const available = hand.width - parseFloat(inset.paddingLeft) - parseFloat(inset.paddingRight);
        const piles = [...combat.querySelectorAll('.pile')];
        const end = combat.querySelector('.end-turn')!.getBoundingClientRect();
        const pileClearances = piles.map((pile, i) => {
          const next = piles[i + 1]?.getBoundingClientRect() ?? end;
          const text = doc.createRange();
          text.selectNodeContents(pile);
          const ink = text.getBoundingClientRect();
          // Short frames stack the piles; the taller layout puts them in one row.
          return Math.max(next.left - ink.right, next.top - ink.bottom);
        });
        const line = combat.querySelector('.status-line')!.getBoundingClientRect().top;
        const visible = (selector: string) => [...doc.querySelectorAll(selector)].map((node) => {
          const rect = node.getBoundingClientRect();
          const style = getComputedStyle(node);
          return {
            text: (node.textContent ?? '').trim(),
            shown: style.display !== 'none' && style.visibility !== 'hidden' && rect.height > 0,
            onScreen: rect.top >= -1 && rect.bottom <= height + 1,
            font: parseFloat(style.fontSize),
          };
        });
        return {
          compact: doc.documentElement.hasAttribute('data-chg-compact'),
          energyInset,
          muteFits: sound.top >= 0 && sound.bottom <= hud.bottom + 0.5,
          names: visible('.unit .unit-name'),
          fitsHand: [...combat.querySelectorAll('.hand .card')].every((card) =>
            card.getBoundingClientRect().width <= available + 0.5),
          titleFits: [...combat.querySelectorAll('.hand .card')].every((card) => {
            const badges = ['.card-cost', '.card-key'].map((name) => card.querySelector(name)!.getBoundingClientRect());
            const box = card.getBoundingClientRect();
            const text = doc.createRange();
            text.selectNodeContents(card.querySelector('.card-name')!);
            const lines = [...text.getClientRects()].filter((r) => r.width > 0);
            return lines.length > 0 && lines.every((r) => r.left >= box.left && r.right <= box.right &&
              badges.every((b) => r.bottom <= b.top || r.top >= b.bottom || r.right <= b.left || r.left >= b.right));
          }),
          moveNames: visible('.intent-name'),
          targetRules: visible('.intent-rule'),
          health: visible('.plate .bar-text'),
          cardNames: visible('.hand .card-name'),
          cardTypes: visible('.hand .card-type'),
          cardText: visible('.hand .card-text'),
          art: [...combat.querySelectorAll('.unit .puppet svg.puppet-svg')].map((n) => n.getBoundingClientRect().height),
          costs: [...combat.querySelectorAll('.hand .card-cost')].map((n) => n.getBoundingClientRect().top - hand.top),
          end: end.height,
          pileClearances,
          intents: [...combat.querySelectorAll('.intent-btn')].map((n) => n.getBoundingClientRect().height),
          gaps: [...combat.querySelectorAll('.hero .plate')].map((n) => line - n.getBoundingClientRect().bottom),
        };
      });
      expect(report.compact, `${label}: expected cabinet layout`).toBe(compact);
      expect(report.energyInset, `${label}: energy stays inside the rim`).toBeGreaterThanOrEqual(2);
      expect(report.muteFits, `${label}: sound control stays in the header`).toBe(true);
      expect(report.titleFits, `${label}: titles fit between prices and shortcuts`).toBe(true);
      expect(report.pileClearances).toHaveLength(3);
      expect(Math.min(...report.pileClearances), `${label}: piles clear one another and End Turn`).toBeGreaterThan(0);
      expect(report.fitsHand, `${label}: a swipe can reveal the whole card`).toBe(true);
      for (const key of ['names', 'health', 'moveNames', 'targetRules', 'cardNames', 'cardTypes', 'cardText'] as const) {
        const entries = report[key];
        expect(entries.length, `${label}: ${key} are rendered`).toBeGreaterThan(0);
        for (const entry of entries) {
          expect(entry.text, `${label}: ${key} has text`).not.toBe('');
          expect(entry.shown, `${label}: ${key} '${entry.text}' is displayed`).toBe(true);
          expect(entry.onScreen, `${label}: ${key} '${entry.text}' is inside the iframe`).toBe(true);
          expect(entry.font, `${label}: ${key} '${entry.text}'`).toBeGreaterThanOrEqual(12);
        }
      }
      expect(report.art.length).toEqual(report.names.length);
      expect(report.health.length).toEqual(report.names.length);
      for (const size of report.art) expect(size, 'unit art has room').toBeGreaterThanOrEqual(16);
      expect(report.end, 'End Turn tap height').toBeGreaterThanOrEqual(44);
      expect(report.costs.length).toEqual(report.cardNames.length);
      for (const gap of report.costs) expect(gap, 'cost below hand clip').toBeGreaterThanOrEqual(0);
      expect(report.intents.length).toBeGreaterThan(0);
      for (const size of report.intents) expect(size, 'intent tap height').toBeGreaterThanOrEqual(44);
      expect(report.gaps.length).toBeGreaterThan(0);
      for (const gap of report.gaps) expect(gap, 'plate above message').toBeGreaterThanOrEqual(0);

      // A selected card lifts. Check the price after that motion, not just at rest.
      const attack = frame.locator('.hand .card[data-playable="true"][data-target="enemy"]').first();
      await tapCard(page, frame, attack, true);
      const chosen = frame.locator('.hand .card.selected');
      await expect(chosen).toBeVisible();
      const clearance = await chosen.evaluate(async (card: HTMLElement) => {
        await Promise.all(card.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity)
          .map((a) => a.finished.catch(() => {})));
        return card.querySelector('.card-cost')!.getBoundingClientRect().top
          - card.closest('.hand')!.getBoundingClientRect().top;
      });
      expect(clearance, 'selected price below hand clip').toBeGreaterThanOrEqual(0);
      const pan = await frame.locator('main.combat').evaluate((el: HTMLElement) => [el.scrollLeft, el.scrollTop]);
      expect(pan, 'focusing the card must not pan the fight').toEqual([0, 0]);
      await ctx.close();
    });
  }
});

/** A fight in which more enemies arrive. */
const REINFORCEMENT_SEED = 'brood-5';

/** Notes, in every picture the game draws, whether a readable floating word lies on a label or card. */
async function watchWords(frame: Frame): Promise<void> {
  await frame.locator('body').evaluate((body) => {
    const doc = body.ownerDocument;
    const win = doc.defaultView as any;
    const seen = (win.__words = { read: 0, onUi: 0, arrived: false, words: new Set<Element>() });
    const box = (el: Element): DOMRect | null => {
      const style = win.getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return style.display !== 'none' && style.visibility !== 'hidden' && r.width > 1 && r.height > 1 ? r : null;
    };
    const tick = () => {
      seen.arrived ||= doc.querySelector('.unit.arrives') !== null;
      const ui = [...doc.querySelectorAll(
        '.intent, .bar, .hp-bar, .meter, .unit-name, .plate, .badge, .hand .card, .end-turn, .energy-orb, ' +
        '.enc-name, .turn, .sound-toggle, .dread, .combat-relic, .status-line, .pile, [data-testid="relic-callout"]',
      )]
        .map(box)
        .filter((r): r is DOMRect => r !== null);
      for (const word of doc.querySelectorAll('.float')) {
        const r = box(word);
        if (!r || Number(win.getComputedStyle(word).opacity) < 0.35) continue;
        seen.words.add(word);
        seen.read++;
        const over = (u: DOMRect) =>
          Math.min(r.right, u.right) - Math.max(r.left, u.left) > 2 && Math.min(r.bottom, u.bottom) - Math.max(r.top, u.top) > 2;
        if (ui.some(over)) seen.onUi++;
      }
      win.requestAnimationFrame(tick);
    };
    tick();
  });
}

/** Plays every card it can, enemies first, and ends the turn, until the fight is over. */
async function fightOn(page: Page, frame: Frame): Promise<void> {
  const combat = frame.locator('main.combat');
  const phase = async () => ((await combat.count()) ? await combat.getAttribute('data-phase') : 'over');
  for (let turn = 1; turn <= 8 && (await phase()) === 'player'; turn++) {
    for (let i = 0; i < 8 && (await phase()) === 'player'; i++) {
      const playable = frame.locator('.hand .card[data-playable="true"]');
      if (!(await playable.count())) break;
      const attack = frame.locator('.hand .card[data-playable="true"][data-target="enemy"]');
      const iid = await ((await attack.count()) ? attack : playable).first().getAttribute('data-iid');
      const card = frame.locator(`.hand .card[data-iid="${iid}"]`);
      await card.dispatchEvent('click');
      if ((await combat.getAttribute('data-targeting')) === 'true') {
        await frame.locator('.unit.targetable').first().dispatchEvent('click');
      } else {
        await card.dispatchEvent('click'); // a card without a target is played by a second tap
      }
      await expect(card).toHaveCount(0);
      await page.waitForTimeout(500);
    }
    if ((await phase()) !== 'player') break;
    const before = await combat.getAttribute('data-turn');
    await frame.locator('.end-turn').dispatchEvent('click');
    await expect
      .poll(
        async () => {
          const now = await phase();
          return now === 'won' || now === 'lost' || now === 'over' || (now === 'player' && (await combat.getAttribute('data-turn')) !== before);
        },
        { timeout: 20_000 },
      )
      .toBe(true);
  }
  await page.waitForTimeout(1500); // the last words
}

// Check HUD and status text too: avoiding the hand must not send feedback
// over Sound or Dread as the stage shakes or more enemies arrive.
for (const { width, height, label } of [
  { width: 390, height: 844, label: 'phone portrait' },
  { width: 844, height: 390, label: 'phone landscape' },
]) {
  test(`void-relic cabinet, ${label}: floating words keep off the labels and cards of a fight`, async ({ browser }) => {
    test.setTimeout(180_000);
    const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    await page.goto('/cabinet/?game=void-relic', { waitUntil: 'domcontentloaded' });
    const frame = await openCabinet(page);
    await frame.locator('.seed-input').fill(REINFORCEMENT_SEED);
    await frame.locator('.new-button').dispatchEvent('click');
    await frame.locator('button.map-node.reachable[data-type="fight"]').first().dispatchEvent('click');
    await expect(frame.locator('.hand .card').first()).toBeVisible();

    await watchWords(frame);
    await fightOn(page, frame);
    const seen = await frame.locator('body').evaluate((body) => {
      const { read, onUi, arrived, words } = (body.ownerDocument.defaultView as any).__words;
      return { read, onUi, arrived, words: words.size as number };
    });
    expect(seen.arrived, 'more enemies arrived').toBe(true);
    expect(seen.words, 'words floated').toBeGreaterThan(15);
    expect(seen.onUi / seen.read, 'fraction of readable word samples overlapping a label or card').toBeLessThan(0.01);
    await ctx.close();
  });
}

// Use real taps for the reproductions. In this save the first two attacks
// cause a killing blow plus two successive notices from different relics.
async function resumeCrowd(page: Page, cabinet: boolean, encounter: 'broodFlood' | 'wraithConduit') {
  await page.goto(cabinet ? '/cabinet/?game=void-relic' : '/void-relic/');
  await stageFight(page, cabinet ? await openCabinet(page) : page, encounter);
  await page.evaluate((key) => {
    const save = JSON.parse(localStorage.getItem(key)!);
    save.relics = ['vultureClaw', 'bulwarkDynamo', ...save.relics.slice(0, 4)];
    save.run.deck = ['siegeFist', 'injector', 'markTarget', 'siegeFist', 'injector'].map((cardId, i) => ({
      cardId, iid: i + 1, owner: cardId === 'siegeFist' ? 'bastion' : 'nine',
    }));
    save.run.nextIid = 6;
    localStorage.setItem(key, JSON.stringify(save));
  }, SAVE_KEY);
  await page.reload();
  const frame = cabinet ? await openCabinet(page) : page;
  await activateTitle(page, frame, frame.locator('.continue-button'), true);
  await expect(frame.locator('.unit .puppet svg.puppet-svg')).toHaveCount(encounter === 'broodFlood' ? 8 : 6);
  await frame.locator('main.combat').evaluate(async (el) => { await el.ownerDocument.fonts.ready; });
  return frame;
}

async function choose(page: Page, frame: Frame, id: string) {
  const card = frame.locator(`.hand .card[data-card="${id}"]`).first();
  await tapCard(page, frame, card, true);
  await expect(frame.locator('.unit.targetable').first()).toBeVisible();
  const close = frame.locator('.detail-close');
  if (await close.isVisible()) await activate(page, close, true);
  await expect(frame.locator('.hud-detail')).toBeHidden();
  await expect(card).toHaveClass(/selected/);
}

test('void-relic crowded cabinet: the ally tap reaches the plate after rotations', async ({ browser }) => {
  const ctx = await browser.newContext({
    viewport: { width: 320, height: 480 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce',
  });
  const page = await ctx.newPage();
  const failures = track(page);
  const frame = await resumeCrowd(page, true, 'broodFlood');
  await choose(page, frame, 'injector');
  const available = () => frame.locator('main.combat').evaluate((el) => {
    const top = el.querySelector('.hud')!.getBoundingClientRect().bottom;
    const bottom = el.querySelector('.status-line')!.getBoundingClientRect().top;
    const blocked: string[] = [];
    for (const node of el.querySelectorAll('.unit .plate, .enemy .intent-btn')) {
      const r = node.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!node.closest('.unit')!.contains(hit) || r.top < top - 0.55 || r.bottom > bottom + 0.55) {
        blocked.push(node.textContent!);
      }
    }
    for (const art of el.querySelectorAll('.unit .puppet svg.puppet-svg')) {
      if (art.getBoundingClientRect().height < 8) blocked.push('collapsed figure');
    }
    return blocked;
  });
  for (const [width, height] of [[320, 480], [390, 420], [480, 320], [320, 320], [320, 480]]) {
    await page.setViewportSize({ width, height });
    await expect(frame.locator('.enemy .intent-btn')).toHaveCount(5);
    await expect(frame.locator('.hero .plate')).toHaveCount(3);
    await expect.poll(available, { message: `clear targets at ${width}×${height}` }).toEqual([]);
  }
  await activate(page, frame.locator('.hero.targetable .plate').first(), true);
  await expect(frame.locator('.energy-now')).toHaveText('2');
  expect(failures).toEqual([]);
  await ctx.close();
});

for (const [cabinet, width, height, encounter] of [
  [true, 320, 320, 'broodFlood'],
  [true, 334, 324, 'broodFlood'],
  [true, 568, 320, 'broodFlood'],
  [true, 480, 320, 'wraithConduit'],
  [true, 320, 609, 'broodFlood'],
  [true, 320, 640, 'broodFlood'],
  [false, 480, 320, 'broodFlood'],
  [false, 360, 640, 'broodFlood'],
  [false, 320, 521, 'broodFlood'],
] as const) {
  for (const reducedMotion of ['reduce', 'no-preference'] as const) {
    const where = cabinet ? 'cabinet' : 'direct';
    test(`void-relic killing blow: ${where} ${width}×${height} ${encounter} ${reducedMotion}`, async ({ browser }) => {
      const ctx = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true, reducedMotion });
      const page = await ctx.newPage();
      const failures = track(page);
      const frame = await resumeCrowd(page, cabinet, encounter);
      const first = frame.locator('.enemy.targetable .plate').first();
      // Mark's status float is queued. An empty rail immediately after the tap
      // doesn't mean it finished. Observe each play from before the tap through
      // expiry so the tail of Mark isn't mistaken for a brief Siege Fist label.
      async function playAndRead(
        card: string,
        required: string[],
        expectedHeroBadges: string[],
        expectedBastionHeat: string,
        expectedInitialEnemies: number,
        expectedSurvivingEnemies: number,
      ) {
        await choose(page, frame, card);
        const probe = await frame.locator('main.combat').evaluateHandle(recordLabels);
        try {
          await activate(page, first, true);
          if (card === 'markTarget') await expect(frame.locator('.hand .card[data-card="markTarget"]')).toHaveCount(0);
          await expect.poll(() => probe.evaluate((p) => p.done()), { timeout: 15_000 }).toBe(true);
          const { frames, playerPhaseFrames, labels, clipped, heroes, enemies } = await probe.evaluate((p) => p.stop());
          expect(frames, `${card}: sampled animation frames`).toBeGreaterThan(0);
          expect(playerPhaseFrames, `${card}: sampled player-phase frames`).toBe(frames);
          expect(clipped, `${card}: hero HP, buffs, and enemy intents stay visible inside the combat area`).toEqual([]);
          expect(heroes, `${card}: all three heroes sampled`).toHaveLength(3);
          for (const hero of heroes) {
            expect(hero.frames, `${card}: ${hero.uid} present on every frame`).toBe(frames);
            expect(hero.presentAtEnd, `${card}: ${hero.uid} remains present at settle`).toBe(true);
            expect(hero.hpFrames, `${card}: ${hero.uid} HP text visible on every frame`).toBe(frames);
            expect(hero.lastHp, `${card}: ${hero.uid} HP text populated`).toMatch(/^(HP|INT) \d+\/\d+$/);
            const settled = hero.lastBadges.map((b) => `${b.cls}:${b.text}`);
            for (const badge of expectedHeroBadges) {
              expect(settled, `${card}: ${hero.uid} retains ${badge} after play`).toContain(badge);
              for (const key of required) {
                expect(
                  hero.badgesSinceLabel[key] ?? [],
                  `${card}: ${hero.uid} keeps ${badge} visible from ${key} through settle`,
                ).toContain(badge);
              }
            }
            if (hero.def === 'bastion') {
              expect(settled, `${card}: Bastion retains ${expectedBastionHeat}`).toContain(expectedBastionHeat);
              for (const key of required) {
                expect(
                  hero.badgesSinceLabel[key] ?? [],
                  `${card}: Bastion keeps ${expectedBastionHeat} visible from ${key} through settle`,
                ).toContain(expectedBastionHeat);
              }
            }
          }
          expect(enemies, `${card}: all initial enemies sampled`).toHaveLength(expectedInitialEnemies);
          const surviving = enemies.filter((e) => e.presentAtEnd);
          expect(surviving, `${card}: surviving enemies present at settle`).toHaveLength(expectedSurvivingEnemies);
          for (const enemy of enemies) {
            expect(enemy.reappeared, `${card}: ${enemy.uid} never vanished and reappeared`).toBe(false);
            expect(enemy.intentFrames, `${card}: ${enemy.uid} intent visible on every live frame`).toBe(
              enemy.playerPhaseFrames,
            );
            expect(enemy.intentTextsAllFrames.length, `${card}: ${enemy.uid} keeps intent text visible`).toBeGreaterThan(0);
            if (enemy.presentAtEnd) {
              expect(enemy.frames, `${card}: surviving ${enemy.uid} present on every frame`).toBe(frames);
              expect(enemy.intentFrames, `${card}: surviving ${enemy.uid} intent visible on every frame`).toBe(
                playerPhaseFrames,
              );
              for (const key of required) {
                expect(
                  (enemy.intentsSinceLabel[key] ?? []).length,
                  `${card}: surviving ${enemy.uid} keeps intent visible from ${key} through settle`,
                ).toBeGreaterThan(0);
              }
            }
          }
          expect(labels.map((l) => l.key)).toEqual(expect.arrayContaining(required));
          for (const label of labels) {
            expect(label.collision, `${card}: ${label.key}`).toBe('');
            expect(label.clearMs, `${card}: ${label.key} continuously legible`).toBeGreaterThanOrEqual(800);
          }
        } finally {
          await probe.dispose();
        }
      }
      const initialEnemies = encounter === 'broodFlood' ? 5 : 3;
      await playAndRead('markTarget', ['+vulnerable'], ['b-block:3'], 'b-heat:Heat 0/5', initialEnemies, initialEnemies);
      if (encounter === 'broodFlood') {
        await expect(frame.locator('.hero .badge.s-strength')).toHaveCount(0);
      }
      const required = ['-30', 'bulwarkDynamo'];
      const postBadges = encounter === 'broodFlood' ? ['b-block:12', 's-strength:STR 1'] : ['b-block:8'];
      if (encounter === 'broodFlood') required.push('vultureClaw');
      const survivingAfterBlow = encounter === 'broodFlood' ? 4 : 3;
      await playAndRead('siegeFist', required, postBadges, 'b-heat:Heat 1/5', initialEnemies, survivingAfterBlow);
      await expect(frame.locator('.energy-now')).toBeVisible();
      await expect(frame.locator('.energy-now')).toHaveText('1');
      expect(failures).toEqual([]);
      await ctx.close();
    });
  }
}

// Cinder Tally and Bulwark Dynamo fire together on the third play. Both
// notices must clear the Warden's intent, even with room for just one card.
for (const width of [305, 320]) {
  test(`void-relic single boss: relic notices clear the intent at ${width}×250`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width, height: 250 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const failures = track(page);
    await page.goto('/void-relic/');
    await stageFight(page, page, 'vaultWarden');
    await page.evaluate((key) => {
      const save = JSON.parse(localStorage.getItem(key)!);
      save.relics = ['cinderTally', 'bulwarkDynamo'];
      save.run.deck = ['markTarget', 'markTarget', 'siegeFist', 'siegeFist', 'siegeFist'].map((cardId, i) => ({
        cardId, iid: i + 1, owner: cardId === 'siegeFist' ? 'bastion' : 'nine',
      }));
      save.run.nextIid = 6;
      for (const hero of save.run.heroes) hero.hp = hero.maxHp = 150;
      localStorage.setItem(key, JSON.stringify(save));
    }, SAVE_KEY);
    await page.reload();
    await activateTitle(page, page, page.locator('.continue-button'), true);
    const warden = page.locator('.enemy');
    await expect(warden.locator('.unit-name')).toBeVisible();
    await expect(warden.locator('.unit-name')).toContainText('The Vault Warden');
    await page.evaluate(async () => { await document.fonts.ready; });
    const marks = page.locator('.hand .card[data-card="markTarget"]');
    for (const left of [1, 0]) {
      await choose(page, page, 'markTarget');
      await activate(page, warden.locator('.plate'), true);
      await expect(marks).toHaveCount(left);
    }
    await choose(page, page, 'siegeFist');
    await expect(page.locator('.hero .badge.b-block')).toHaveCount(0);
    await expect(page.locator('.hero[data-def="bastion"] .badge.b-heat')).toHaveText('Heat 0/5');
    const probe = await page.locator('main.combat').evaluateHandle(recordLabels);
    try {
      await activate(page, warden.locator('.plate'), true);
      await expect.poll(() => probe.evaluate((p) => p.done()), { timeout: 15_000 }).toBe(true);
      const { frames, playerPhaseFrames, labels, clipped, heroes, enemies } = await probe.evaluate((p) => p.stop());
      expect(frames, 'sampled animation frames').toBeGreaterThan(0);
      expect(playerPhaseFrames, 'sampled player-phase frames').toBe(frames);
      expect(clipped, 'hero HP, buffs, and Warden intent stay visible inside the combat area').toEqual([]);
      expect(heroes, 'all three heroes sampled').toHaveLength(3);
      for (const hero of heroes) {
        expect(hero.frames, `${hero.uid} present on every frame`).toBe(frames);
        expect(hero.presentAtEnd, `${hero.uid} remains present at settle`).toBe(true);
        expect(hero.hpFrames, `${hero.uid} HP text visible on every frame`).toBe(frames);
        expect(hero.lastHp, `${hero.uid} HP text populated`).toMatch(/^(HP|INT) \d+\/\d+$/);
        const settled = hero.lastBadges.map((b) => `${b.cls}:${b.text}`);
        expect(settled, `${hero.uid} retains Bulwark Dynamo Block 5`).toContain('b-block:5');
        for (const key of ['cinderTally', 'bulwarkDynamo']) {
          expect(
            hero.badgesSinceLabel[key] ?? [],
            `${hero.uid} keeps Bulwark Dynamo Block 5 visible from ${key} through settle`,
          ).toContain('b-block:5');
        }
        if (hero.def === 'bastion') {
          expect(settled, 'Bastion retains Heat 1/5').toContain('b-heat:Heat 1/5');
          for (const key of ['cinderTally', 'bulwarkDynamo']) {
            expect(
              hero.badgesSinceLabel[key] ?? [],
              `Bastion keeps Heat 1/5 visible from ${key} through settle`,
            ).toContain('b-heat:Heat 1/5');
          }
        }
      }
      expect(enemies, 'Warden sampled as lone enemy').toHaveLength(1);
      expect(enemies[0].presentAtEnd, 'Warden remains present at settle').toBe(true);
      expect(enemies[0].reappeared, 'Warden never vanished and reappeared').toBe(false);
      expect(enemies[0].frames, 'Warden sampled on every frame').toBe(frames);
      expect(enemies[0].intentFrames, 'Warden intent visible on every frame').toBe(playerPhaseFrames);
      expect(enemies[0].intentTextsAllFrames, 'Block 10 visible and unobscured on every sampled frame').toContain(
        'Block 10',
      );
      for (const key of ['cinderTally', 'bulwarkDynamo']) {
        expect(enemies[0].intentsSinceLabel[key] ?? [], `Block 10 visible from ${key} through settle`).toContain(
          'Block 10',
        );
        const notice = labels.find((l) => l.key === key);
        expect(notice?.collision, `${key} must not cover combat text`).toBe('');
        expect(notice?.clearMs, key).toBeGreaterThanOrEqual(800);
      }
      const blockChip = warden.locator('.intent .chip.block .num');
      await expect(blockChip).toBeVisible();
      await expect(blockChip).toHaveText('Block 10');
      await expect(page.locator('.energy-now')).toBeVisible();
      await expect(page.locator('.energy-now')).toHaveText('2');
      expect(failures).toEqual([]);
    } finally {
      await probe.dispose();
      await ctx.close();
    }
  });
}

test('void-relic label probe catches hidden HP, hidden or removed buffs, shield overlap, transient unit removal, hidden boss intent, and non-unit siblings', async ({ browser }) => {
  // Negative controls at 320×320 cabinet broodFlood: hiding .bar-text, hiding a badge, shield overlap, transient unit removal, or removing an expected badge.
  {
    const ctx = await browser.newContext({
      viewport: { width: 320, height: 320 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce',
    });
    const page = await ctx.newPage();
    const frame = await resumeCrowd(page, true, 'broodFlood');
    const sampleOnce = async () => {
      const probe = await frame.locator('main.combat').evaluateHandle(recordLabels);
      try {
        await frame.locator('main.combat').evaluate(
          () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
        );
        return await probe.evaluate((p) => p.stop());
      } finally {
        await probe.dispose();
      }
    };
    const baseline = await sampleOnce();
    expect(baseline.clipped, 'unmodified broodFlood has no visibility errors').toEqual([]);
    expect(baseline.frames).toBeGreaterThan(0);
    expect(
      baseline.heroes.every((h) => h.frames === baseline.frames && h.hpFrames === baseline.frames && h.presentAtEnd),
    ).toBe(true);

    // 1. Hide .bar-text via display:none and opacity:0 (painted visibility).
    for (const mutate of [
      (el: Element) => { el.querySelector<HTMLElement>('.hero .bar-text')!.style.display = 'none'; },
      (el: Element) => { el.querySelector<HTMLElement>('.hero .bar-text')!.style.opacity = '0'; },
    ]) {
      await frame.locator('main.combat').evaluate(mutate);
      const hiddenHp = await sampleOnce();
      expect(hiddenHp.clipped.some((c) => c.includes('bar-text')), 'hiding .bar-text is flagged').toBe(true);
      expect(hiddenHp.heroes.some((h) => h.hpFrames < h.frames), 'hidden .bar-text drops hpFrames').toBe(true);
      await frame.locator('main.combat').evaluate((el) => {
        const node = el.querySelector<HTMLElement>('.hero .bar-text')!;
        node.style.display = '';
        node.style.opacity = '';
      });
    }

    // 2. Hide an expected hero badge via display:none and opacity:0.
    for (const mutate of [
      (el: Element) => { el.querySelector<HTMLElement>('.hero .badge.b-block')!.style.display = 'none'; },
      (el: Element) => { el.querySelector<HTMLElement>('.hero .badge.b-block')!.style.opacity = '0'; },
    ]) {
      await frame.locator('main.combat').evaluate(mutate);
      const hiddenBadge = await sampleOnce();
      expect(hiddenBadge.clipped.some((c) => c.includes('b-block')), 'hiding .badge is flagged').toBe(true);
      expect(
        hiddenBadge.heroes.some((h) => !h.lastBadges.some((b) => b.cls === 'b-block')),
        'hidden .badge is omitted from visible hero badges',
      ).toBe(true);
      await frame.locator('main.combat').evaluate((el) => {
        const node = el.querySelector<HTMLElement>('.hero .badge.b-block')!;
        node.style.display = '';
        node.style.opacity = '';
      });
    }

    // Both nodes still paint, but the shield obscures another label. The
    // size and ancestor checks alone cannot distinguish this from a good frame.
    const shield = frame.locator('.hero .badge.b-block').first();
    const original = await shield.evaluate((badge) => {
      const style = badge.getAttribute('style');
      const hp = badge.closest('.hero')!.querySelector('.bar-text')!.getBoundingClientRect();
      const box = badge.getBoundingClientRect();
      const x = hp.left + (hp.width - box.width) / 2 - box.left;
      const y = hp.top + (hp.height - box.height) / 2 - box.top;
      (badge as HTMLElement).style.transform = `translate(${x}px, ${y}px)`;
      return style;
    });
    const covered = await sampleOnce();
    expect(covered.clipped.some((c) => c.includes('bar-text (obscured)')), 'shield over HP is flagged').toBe(true);
    await shield.evaluate((badge, style) => {
      if (style === null) badge.removeAttribute('style');
      else badge.setAttribute('style', style);
    }, original);
    expect((await sampleOnce()).clipped, 'restoring the shield clears the failure').toEqual([]);

    // 3. Transient removal and restoration of an expected ally or surviving enemy during a visible notice.
    const runTransientRemoval = async (selector: string | null) => {
      const notice = await frame.locator('main.combat').evaluateHandle((combat) => {
        const el = combat.ownerDocument.createElement('div');
        el.className = 'float';
        el.dataset.placed = '1';
        el.textContent = 'probe-notice';
        el.style.cssText = 'position:fixed;top:0;left:0;width:4px;height:4px;opacity:1;animation:none;pointer-events:none;';
        combat.appendChild(el);
        return el;
      });
      const probe = await frame.locator('main.combat').evaluateHandle(recordLabels);
      try {
        const waitFrames = () => frame.locator('main.combat').evaluate(
          () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
        );
        await waitFrames();
        if (selector) {
          const detached = await frame.locator('main.combat').evaluateHandle((combat, sel) => {
            const node = combat.querySelector<HTMLElement>(sel)!;
            const parent = node.parentElement!;
            const next = node.nextSibling;
            const uid = node.dataset.uid ?? '';
            node.remove();
            return { node, parent, next, uid };
          }, selector);
          try {
            await waitFrames();
            await detached.evaluate(({ node, parent, next }) => { parent.insertBefore(node, next); });
            await waitFrames();
          } finally {
            await detached.dispose();
          }
        } else {
          await waitFrames();
        }
        return await probe.evaluate((p) => p.stop());
      } finally {
        await probe.dispose();
        await notice.evaluate((el) => el.remove());
        await notice.dispose();
      }
    };
    const steadyNotice = await runTransientRemoval(null);
    expect(steadyNotice.clipped, 'steady notice without unit removal stays clean').toEqual([]);
    const steadyNine = steadyNotice.heroes.find((h) => h.def === 'nine')!;
    expect(steadyNine.frames, 'steady Nine present on every frame').toBe(steadyNotice.frames);
    expect(steadyNine.badgesSinceLabel['probe-notice'] ?? [], 'steady Nine keeps Block badge').toContain('b-block:3');
    expect(
      steadyNotice.enemies.every(
        (e) => e.frames === steadyNotice.frames && (e.intentsSinceLabel['probe-notice'] ?? []).length > 0,
      ),
      'steady enemies present with intent on every frame',
    ).toBe(true);

    const droppedNine = await runTransientRemoval('.hero[data-def="nine"]');
    const nineTrack = droppedNine.heroes.find((h) => h.def === 'nine')!;
    expect(droppedNine.heroes, 'restored Nine keeps 3 heroes in summary').toHaveLength(3);
    expect(nineTrack.presentAtEnd, 'Nine was restored before stop').toBe(true);
    expect(droppedNine.clipped.some((c) => c.includes('hero absent')), 'transient ally removal is flagged').toBe(true);
    expect(nineTrack.frames, 'transiently removed Nine misses frames').toBeLessThan(droppedNine.frames);
    expect(nineTrack.hpFrames, 'transiently removed Nine misses hpFrames').toBeLessThan(droppedNine.frames);
    expect(nineTrack.badgesSinceLabel['probe-notice'] ?? [], 'transient ally removal clears badgesSinceLabel').toEqual([]);

    const droppedEnemy = await runTransientRemoval('.side.enemies .enemy:nth-child(2)');
    const gapEnemy = droppedEnemy.enemies.find((e) => e.reappeared);
    expect(gapEnemy, 'transiently removed surviving enemy is marked reappeared').toBeDefined();
    expect(gapEnemy!.presentAtEnd, 'surviving enemy was restored before stop').toBe(true);
    expect(
      droppedEnemy.clipped.some((c) => c.includes('reappeared after absence')),
      'transient enemy removal is flagged',
    ).toBe(true);
    expect(gapEnemy!.frames, 'transiently removed enemy misses frames').toBeLessThan(droppedEnemy.frames);
    expect(gapEnemy!.intentFrames, 'transiently removed enemy misses intentFrames').toBeLessThan(
      droppedEnemy.playerPhaseFrames,
    );
    expect(gapEnemy!.intentTextsAllFrames, 'transient enemy removal clears intentTextsAllFrames').toEqual([]);
    expect(gapEnemy!.intentsSinceLabel['probe-notice'] ?? [], 'transient enemy removal clears intentsSinceLabel').toEqual(
      [],
    );

    // 4. Remove an expected hero badge from DOM.
    await frame.locator('main.combat').evaluate((el) => {
      el.querySelector<HTMLElement>('.hero .badge.b-block')!.remove();
    });
    const removedBadge = await sampleOnce();
    expect(
      removedBadge.heroes.some((h) => !h.lastBadges.some((b) => b.cls === 'b-block')),
      'removing an expected badge is observable in hero badge summary',
    ).toBe(true);

    // 5. Filtered-sibling CSS count keeps the >=4-enemy layout when a non-unit sibling separates enemies.
    // Insert after the 2nd of 5 enemies (2 | spacer | 3) so no 4 units stay adjacent.
    const crowdedDir = await frame.locator('main.combat').evaluate((combat) => {
      const stage = combat.querySelector<HTMLElement>('.stage')!;
      const enemies = combat.querySelector<HTMLElement>('.side.enemies')!;
      const before = getComputedStyle(stage).flexDirection;
      const spacer = combat.ownerDocument.createElement('span');
      spacer.className = 'probe-spacer';
      enemies.insertBefore(spacer, enemies.children[2] ?? null);
      const withSpacer = getComputedStyle(stage).flexDirection;
      spacer.remove();
      return { before, withSpacer };
    });
    expect(crowdedDir.before, 'five-enemy 320×320 stacks stage vertically').toBe('column');
    expect(crowdedDir.withSpacer, 'non-unit sibling between enemies preserves >=4-unit rule').toBe('column');
    await ctx.close();
  }

  // Negative controls and CSS filtered-sibling selector checks at 305×250 direct vaultWarden.
  {
    const ctx = await browser.newContext({
      viewport: { width: 305, height: 250 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce',
    });
    const page = await ctx.newPage();
    await page.goto('/void-relic/');
    await stageFight(page, page, 'vaultWarden');
    await page.reload();
    await activateTitle(page, page, page.locator('.continue-button'), true);
    await expect(page.locator('.enemy .intent .chip.block .num')).toHaveText('Block 10');

    // Filtered-sibling CSS count: lone .unit keeps min-width: 6rem even with a non-unit sibling,
    // and yields when a second .unit is separated by a non-unit sibling.
    const widths = await page.locator('.side.enemies').evaluate((enemies) => {
      const solo = getComputedStyle(enemies).minWidth;
      const spacer = document.createElement('span');
      spacer.className = 'probe-spacer';
      enemies.appendChild(spacer);
      const soloWithSibling = getComputedStyle(enemies).minWidth;
      const extra = document.createElement('div');
      extra.className = 'unit enemy probe-extra';
      enemies.appendChild(extra);
      const twoSeparated = getComputedStyle(enemies).minWidth;
      extra.remove();
      spacer.remove();
      return { solo, soloWithSibling, twoSeparated };
    });
    expect(widths.solo, 'lone Warden applies 6rem min-width').toBe('96px');
    expect(widths.soloWithSibling, 'lone Warden keeps 6rem min-width with non-unit sibling').toBe('96px');
    expect(widths.twoSeparated, 'two separated .unit siblings clear 6rem min-width').toBe('0px');

    // Hide Block 10 intent chip via opacity:0, display:none on .num, and display:none on .intent.
    for (const mutate of [
      (el: Element) => { el.querySelector<HTMLElement>('.enemy .intent .chip.block .num')!.style.opacity = '0'; },
      (el: Element) => { el.querySelector<HTMLElement>('.enemy .intent .chip.block .num')!.style.display = 'none'; },
      (el: Element) => { el.querySelector<HTMLElement>('.enemy .intent')!.style.display = 'none'; },
    ]) {
      await page.locator('main.combat').evaluate(mutate);
      const probe = await page.locator('main.combat').evaluateHandle(recordLabels);
      try {
        await page.locator('main.combat').evaluate(
          () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
        );
        const res = await probe.evaluate((p) => p.stop());
        expect(res.clipped.some((c) => c.includes('intent')), 'hiding Block 10 is flagged in clipped').toBe(true);
        expect(res.enemies[0].intentFrames, 'hiding Block 10 drops intentFrames').toBeLessThan(res.enemies[0].frames);
        expect(res.enemies[0].intentTextsAllFrames, 'hidden Block 10 is absent from intentTextsAllFrames').not.toContain(
          'Block 10',
        );
      } finally {
        await probe.dispose();
      }
      await page.locator('main.combat').evaluate((el) => {
        const num = el.querySelector<HTMLElement>('.enemy .intent .chip.block .num')!;
        num.style.opacity = '';
        num.style.display = '';
        el.querySelector<HTMLElement>('.enemy .intent')!.style.display = '';
      });
    }
    await ctx.close();
  }
});

test('void-relic save never touches another game’s storage keys', async ({ page }) => {
  await page.goto('/void-relic/', { waitUntil: 'load' });
  const foreign = ['cat-herding.save', '8bitspace.save', 'pawfall.save', 'chg-view', 'chg-rail'];
  await page.evaluate((ks) => ks.forEach((k) => localStorage.setItem(k, 'sentinel')), foreign);
  const before = await page.evaluate(
    (ks) => Object.fromEntries(ks.map((k) => [k, localStorage.getItem(k)])),
    foreign,
  );
  await page.locator('.seed-input').fill(FIGHT_SEED);
  await page.getByRole('button', { name: 'New Run', exact: true }).click();
  await page.locator('button.map-node.reachable[data-type="fight"]').first().click();
  await expect(page.locator('main.combat')).toBeVisible();
  const after = await page.evaluate(
    (ks) => Object.fromEntries(ks.map((k) => [k, localStorage.getItem(k)])),
    foreign,
  );
  expect(after, 'unrelated keys unchanged').toEqual(before);
  const mine = (await keys(page)).filter((k) => k.startsWith('void-relic'));
  expect(mine).toContain(SAVE_KEY);
  for (const k of mine) expect(k).toMatch(VR_KEY);
});

test('the deployed bundle carries Void Relic’s upstream MIT notice verbatim', async ({ request }) => {
  const res = await request.get('/void-relic/LICENSE.txt');
  expect(res.status(), 'GET /void-relic/LICENSE.txt').toBe(200);
  const text = await res.text();
  expect(text).toContain('MIT License');
  expect(text).toContain('Copyright (c) 2026 AI Data Slate');
  expect(text).toMatch(/Permission is hereby granted, free of charge/);
  expect(text).toMatch(/THE SOFTWARE IS PROVIDED "AS IS"/);
  expect(GAME.buildSha).toMatch(/^[0-9a-f]{40}$/);
});
