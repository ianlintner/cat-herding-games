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
  return page.frameLocator('#game-frame');
}

async function cabinetReload(page: Page): Promise<Frame> {
  await page.reload({ waitUntil: 'domcontentloaded' });
  return openCabinet(page);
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

  // The upstream phone build hides move names below 700px, and the hub's
  // compact stylesheet hides target rules. Neither may leave a short cabinet
  // frame unreadable. Check the real built bundle, not just the source CSS.
  for (const { width, height, label } of [
    { width: 844, height: 390, label: 'landscape 844x390' },
    { width: 320, height: 568, label: 'portrait 320x568' },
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

      const report = await frame.locator('main.combat').evaluate((combat) => {
        const doc = combat.ownerDocument;
        const height = doc.documentElement.clientHeight;
        const visible = (selector: string) => [...doc.querySelectorAll(selector)].map((node) => {
          const rect = node.getBoundingClientRect();
          const style = getComputedStyle(node);
          return {
            text: (node.textContent ?? '').trim(),
            shown: style.display !== 'none' && style.visibility !== 'hidden' && rect.height > 0,
            onScreen: rect.top >= -1 && rect.bottom <= height + 1,
          };
        });
        return {
          compact: doc.documentElement.hasAttribute('data-chg-compact'),
          names: visible('.unit .unit-name'),
          moveNames: visible('.intent-name'),
          targetRules: visible('.intent-rule'),
          cardNames: visible('.hand .card-name'),
          cardText: visible('.hand .card-text'),
        };
      });
      expect(report.compact, `${label}: the cabinet compact style is active`).toBe(true);
      for (const key of ['names', 'moveNames', 'targetRules', 'cardNames', 'cardText'] as const) {
        const entries = report[key];
        expect(entries.length, `${label}: ${key} are rendered`).toBeGreaterThan(0);
        for (const entry of entries) {
          expect(entry.text, `${label}: ${key} has text`).not.toBe('');
          expect(entry.shown, `${label}: ${key} '${entry.text}' is displayed`).toBe(true);
          expect(entry.onScreen, `${label}: ${key} '${entry.text}' is inside the iframe`).toBe(true);
        }
      }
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
      const ui = [...doc.querySelectorAll('.intent, .bar, .hp-bar, .meter, .unit-name, .hand .card, .end-turn, .energy-orb')]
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

// Floating words (damage, statuses) keep off names, health bars, intents and cards, also while
// the stage shakes and after more enemies have arrived.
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
