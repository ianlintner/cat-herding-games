// Shark City Showdown beyond its first steps, in the exported build: both ways through the second
// stage to the victory over Captain Krait, and a save from an older build.
//
// The game brings its own test player (`--autoplay`, with `--god` it cannot die), so the way is
// what is tested here, not how hard the fights are. To stay short it starts at the last wave of
// a stage. SHARK_CITY_FULL=1 plays each way in one go instead, from the title screen to the end.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

const FULL = process.env.SHARK_CITY_FULL === '1';
const FIGHT = (FULL ? 12 : 4) * 60_000;
const LAST_WAVE = '--skip=3';

/** The two cards of the screen after Stage 1: the middle of each in the game's 1280x720 picture. */
const WAYS = [
  { stage: 'pier13', card: { x: 350, y: 358 } },
  { stage: 'cold_storage', card: { x: 930, y: 358 } },
];

type State = { mode: string; stage: string; route: string; cash: number; paused: boolean };
const state = (page: Page): Promise<State> =>
  page.evaluate(() => {
    const { mode, stage, route, cash, paused } = (window as any).__fcb ?? {};
    return { mode, stage, route, cash, paused };
  });
const mode = async (page: Page) => (await state(page)).mode;

/** Opens the game with start options of its own, handed over where its page puts `?preview=`. */
async function start(page: Page, ...options: string[]) {
  await page.unrouteAll();
  await page.route('**/inline-*.js', async (route) => {
    const response = await route.fetch();
    const script = await response.text();
    expect(script.split('"args":[]'), 'the export starts without options').toHaveLength(2);
    await route.fulfill({ response, body: script.replace('"args":[]', `"args":${JSON.stringify(['--', '--mute', ...options])}`) });
  });
  await page.goto('/shark-city-showdown/');
  await page.waitForFunction(() => (window as any).__godotReady === true, null, { timeout: 150_000 });
}

let problems: string[];
test.beforeEach(async ({ page }) => {
  problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text());
  });
  // Opt in to the game's read-only state hook (web builds only).
  await page.addInitScript(() => {
    (window as any).__fcbTelemetry = true;
  });
});
test.afterEach(() => expect(problems, 'errors in the browser').toEqual([]));

for (const { stage, card } of WAYS) {
  test(`shark-city-showdown: the way to ${stage} opens after the first boss and ends with the victory over Captain Krait`, async ({ page }) => {
    test.setTimeout(2 * FIGHT + 120_000);
    // The full route is one uninterrupted game; the quick run reloads at the last wave.
    let boots = 0;
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) boots++;
    });
    await start(page, '--autoplay', '--god', ...(FULL ? [] : [LAST_WAVE]));
    await expect.poll(() => state(page), { timeout: 30_000 }).toMatchObject({ mode: 'play', stage: 'stage1' });
    await page.waitForFunction(() => (window as any).__fcb.mode === 'route', null, { timeout: FIGHT, polling: 'raf' });

    // A click picks a card once the screen has stood for a moment; the test player would pick later.
    const canvas = (await page.locator('#canvas').boundingBox())!;
    while ((await mode(page)) === 'route') {
      await page.mouse.click(canvas.x + (card.x / 1280) * canvas.width, canvas.y + (card.y / 720) * canvas.height);
    }
    expect(await state(page)).toMatchObject({ mode: 'play', stage, route: stage });

    if (!FULL) await start(page, '--autoplay', '--god', `--stage=${stage}`, LAST_WAVE);
    await expect.poll(() => state(page), { timeout: 30_000 }).toMatchObject({ mode: 'play', stage });
    await page.waitForFunction(() => (window as any).__fcb.mode === 'clear', null, { timeout: FIGHT });
    expect(await state(page)).toMatchObject({ mode: 'clear', stage });
    if (FULL) {
      expect(boots, 'one boot from the title through victory').toBe(1);
      console.log(`SHARK_CITY_FULL=1: ${boots} boot, stage1 → route → ${stage} → clear`);
    }
  });
}

/** The browser keeps the game's files in a database, under these names since the first release. */
const FILES = { db: '/userfs', version: 21, store: 'FILE_DATA', save: '/userfs/godot/app_userdata/Shark City Showdown/rpg_save.json' };

async function putSave(page: Page, text: string) {
  await page.evaluate(
    async ({ files, text }) => {
      const opening = indexedDB.open(files.db, files.version);
      opening.onupgradeneeded = () => opening.result.createObjectStore(files.store).createIndex('timestamp', 'timestamp');
      await new Promise((done, failed) => {
        opening.onsuccess = done;
        opening.onerror = failed;
      });
      const writing = opening.result.transaction(files.store, 'readwrite');
      const timestamp = new Date('2026-12-26T20:00:00Z');
      const folders = files.save.split('/').slice(0, -1);
      for (let n = 3; n <= folders.length; n++) {
        writing.objectStore(files.store).put({ timestamp, mode: 0o40775 }, folders.slice(0, n).join('/'));
      }
      writing.objectStore(files.store).put({ timestamp, mode: 0o100666, contents: new TextEncoder().encode(text) }, files.save);
      await new Promise((done, failed) => {
        writing.oncomplete = done;
        writing.onerror = failed;
      });
      opening.result.close();
    },
    { files: FILES, text },
  );
}

const readSave = (page: Page) =>
  page.evaluate(async (files) => {
    const wait = <T>(r: IDBRequest<T>) =>
      new Promise<T>((done, failed) => {
        r.onsuccess = () => done(r.result);
        r.onerror = failed;
      });
    const db = await wait(indexedDB.open(files.db));
    const file = await wait(db.transaction(files.store).objectStore(files.store).get(files.save));
    db.close();
    return { written: (file.timestamp as Date).getTime(), text: new TextDecoder().decode(file.contents) };
  }, FILES);

test('shark-city-showdown: a save from an older build keeps cash, levels, skill books and food', async ({ page }) => {
  test.setTimeout(240_000);
  // Written by the build of commit b36b10a, which was on the site until 28 December 2026.
  const old = readFileSync(new URL('./fixtures/shark-city-save.json', import.meta.url), 'utf8');
  const { fathom } = JSON.parse(old).sharks;
  await page.route('**/before-the-game', (route) => route.fulfill({ contentType: 'text/html', body: '<link rel="icon" href="data:,">' }));
  await page.goto('/before-the-game'); // an empty page: the save belongs to the whole site
  await putSave(page, old);
  const before = await readSave(page);

  await start(page);
  await expect.poll(() => mode(page), { timeout: 30_000 }).toBe('title');
  await page.keyboard.press('Enter', { delay: 100 });
  await expect.poll(() => mode(page), { timeout: 20_000 }).toBe('select');
  await page.keyboard.press('Enter', { delay: 100 }); // Fathom is the first card
  await expect.poll(() => state(page), { timeout: 20_000 }).toMatchObject({ mode: 'play', cash: fathom.cash });

  // Leaving through the menu writes the save anew, from what the player has in the game.
  await page.keyboard.press('Escape', { delay: 100 });
  await expect.poll(async () => (await state(page)).paused, { timeout: 20_000 }).toBe(true);
  await page.keyboard.press('ArrowUp', { delay: 100 }); // from the first line to the last: TITLE SCREEN
  await page.keyboard.press('Enter', { delay: 100 });
  await expect.poll(() => mode(page), { timeout: 20_000 }).toBe('title');
  await expect.poll(async () => (await readSave(page)).written, { timeout: 20_000 }).toBeGreaterThan(before.written);
  expect(JSON.parse((await readSave(page)).text).sharks.fathom).toEqual(fathom);
});
