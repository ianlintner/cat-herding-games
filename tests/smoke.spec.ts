import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inlineCode } from '../scripts/page-scripts.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const { games, featured } = JSON.parse(readFileSync(join(ROOT, 'games.json'), 'utf8'));

type Failure = { url?: string; message: string };

/** Attach request/response/console failure tracking to a page. */
function track(page: import('@playwright/test').Page) {
  const failures: Failure[] = [];
  page.on('requestfailed', (r) => failures.push({ url: r.url(), message: `${r.url()} (${r.failure()?.errorText})` }));
  page.on('response', (r) => {
    if (r.status() >= 400) failures.push({ url: r.url(), message: `${r.url()} (HTTP ${r.status()})` });
  });
  page.on('console', (m) => {
    // duplicative of response tracking but catches script-injected asset loads.
    if (m.type() === 'error' && m.text().includes('Failed to load resource')) return;
    if (m.type() === 'error' && !m.text().includes('cdn.cat-herding.net')) {
      failures.push({ message: `console: ${m.text()}` });
    }
  });
  page.on('pageerror', (e) => failures.push({ message: `pageerror: ${e.message}` }));
  return failures;
}

/** True when the failure URL is a documented upstream-game asset gap, and
 *  only that: never tolerate a 404 on the game's own emitted JS/CSS chunks. */
function isAllowedUpstreamFailure(
  f: Failure,
  game: { slug: string; subpathBlocker?: { allowedMissingPrefixes: string[] } },
): boolean {
  if (!f.url) return false;
  let path: string;
  try {
    path = new URL(f.url).pathname;
  } catch {
    return false;
  }
  // Vite writes the game's compiled JS/CSS into <slug>/assets/. A 404 there
  // is a real build/smoke failure even when the upstream art assets are known
  // to be missing from the same directory. Other file types (png, ogg, json)
  // are part of the documented upstream gap and may be tolerated below.
  // The upstream game requests Google Fonts; the hub CSP intentionally blocks
  // that external stylesheet and the game renders with its fallback fonts.
  if (game.slug === 'monster-league-arcade' && /fonts\.googleapis\.com/.test(f.url ?? f.message)) {
    return true;
  }
  if (/\.(js|css|mjs)(\?|$)/i.test(path)) return false;
  const allowed = game.subpathBlocker?.allowedMissingPrefixes ?? [];
  return allowed.some((prefix) => path.startsWith(prefix));
}

function assertNoUnexpectedFailures(
  failures: Failure[],
  game: { slug: string; subpathBlocker?: { allowedMissingPrefixes: string[] } },
) {
  const unexpected = failures.filter((f) => !isAllowedUpstreamFailure(f, game));
  if (unexpected.length === 0 && failures.length) {
    console.log(
      `ℹ ${game.slug}: ${failures.length} known upstream asset 404(s) tolerated — ` +
        `see games.json subpathBlocker for the required game-repo fix`,
    );
  }
  expect(unexpected.map((f) => f.message), `${game.slug} unexpected failed requests / console errors`).toEqual([]);
}

test('index loads with a card for every game', async ({ page }) => {
  const failures = track(page);
  const res = await page.goto('/');
  expect(res?.status()).toBe(200);
  await expect(page.locator('h1')).toContainText('Cat Herding Games');
  await expect(page.locator('article.card')).toHaveCount(games.length);
  for (const game of games) {
    await expect(page.locator(`article.card[data-slug="${game.slug}"] a.play`)).toHaveAttribute(
      'href',
      `/${game.slug}/`,
    );
  }
  await expect(page.locator(`article.card[data-slug="${featured}"] .badge`)).toContainText('Featured');
  expect(failures.map((f) => f.message)).toEqual([]);
});

for (const game of games) {
  test(`${game.slug}: play link returns 200, assets load and canvas renders`, async ({ page }) => {
    const failures = track(page);
    const url = `/${game.slug}/${game.smokePath ?? ''}`;
    const res = await page.goto(url, { waitUntil: 'load' });
    expect(res?.status(), `GET ${url}`).toBe(200);
    // Monster League Arcade boots into a match-setup dialog and mounts the
    // canvas only after kickoff; drive that UI when it is present. Other games
    // (including the NES player) expose a canvas directly, and some upstream
    // builds show an explicit setup screen before canvas creation.
    const canvas = page.locator('canvas').first();
    if (!(await canvas.isVisible())) {
      const kickoff = page.getByRole('button', { name: /KICK OFF/i });
      if (await kickoff.count()) await kickoff.click();
    }
    // Void Relic is a DOM/SVG card game: it renders no canvas. Its title
    // screen's exact New Run button is the equivalent readiness signal.
    const ready = game.slug === 'void-relic'
      ? page.getByRole('button', { name: 'New Run', exact: true })
      : page.locator('canvas, [data-testid="setup-screen"]').first();
    await expect(
      ready,
      `canvas, setup screen or game UI in ${url}`,
    ).toBeVisible({ timeout: 60_000 });
    await page.waitForLoadState('networkidle').catch(() => {});
    assertNoUnexpectedFailures(failures, game);
  });
}

for (const game of games.filter((g: { kind?: string }) => g.kind === 'nes-rom')) {
  const prov = JSON.parse(readFileSync(join(ROOT, game.provenance), 'utf8'));
  const playerConfig = JSON.parse(readFileSync(join(ROOT, game.playerConfig), 'utf8'));

  test(`${game.slug}: shared jsnes player fetches the ROM, starts on click and renders non-blank frames`, async ({ page }) => {
    const failures = track(page);
    const romResponse = page.waitForResponse((r) => r.url().endsWith(`/${game.slug}/${playerConfig.rom}`));
    const res = await page.goto(`/${game.slug}/`, { waitUntil: 'load' });
    expect(res?.status()).toBe(200);
    expect((await romResponse).status(), 'ROM fetch').toBe(200);

    await expect(page.locator('#start')).toBeVisible();
    await expect(page.locator('#touch')).toBeAttached();
    await expect(page.locator('#game-title')).toContainText(playerConfig.title);
    await expect(page.locator('#game-label')).toContainText('NES homebrew');
    await expect(page.locator('.legend')).toContainText('Arrow keys');
    await expect(page.locator('a[href="PROVENANCE.json"]')).toHaveAttribute('href', 'PROVENANCE.json');
    await expect(page.locator('a[href="/"]').first()).toBeVisible();
    await page.waitForFunction(() => (window as any).__nesPlayer?.state === 'ready', null, { timeout: 30_000 });

    await page.locator('#start').click();
    await page.waitForTimeout(3000);

    const stats = await page.evaluate(() => {
      const c = document.getElementById('screen') as HTMLCanvasElement;
      const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      const colours = new Set<number>();
      let nonBlack = 0;
      for (let i = 0; i < data.length; i += 4) {
        const rgb = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
        colours.add(rgb);
        if (rgb !== 0) nonBlack++;
      }
      const dbg = (window as any).__nesPlayer;
      return { colours: colours.size, nonBlack, frames: dbg.frames, state: dbg.state, romBytes: dbg.romBytes };
    });
    expect(stats.romBytes, 'ROM bytes match provenance').toBe(prov.bytes);
    expect(stats.state).toBe('running');
    expect(stats.frames, 'frames emulated in ~3s').toBeGreaterThan(60);
    expect(stats.nonBlack, 'canvas is not blank').toBeGreaterThan(1000);
    expect(stats.colours, 'canvas has more than one colour').toBeGreaterThan(1);
    expect(failures.map((f) => f.message)).toEqual([]);

    // Canvas is scaled by an integer factor.
    const box = await page.locator('#screen').boundingBox();
    expect(box!.width % 256).toBe(0);
    expect(box!.height % 240).toBe(0);
  });
}

test('shark-city-showdown: Godot web export boots and reaches gameplay', async ({ page }) => {
  test.setTimeout(240_000);
  const failures = track(page);
  // Opt in to the game's {mode, px, py, score} state hook (web builds only).
  await page.addInitScript(() => {
    (window as any).__fcbTelemetry = true;
  });
  const res = await page.goto('/shark-city-showdown/', { waitUntil: 'load' });
  expect(res?.status()).toBe(200);
  const csp = res?.headers()['content-security-policy'] ?? '';
  expect(csp, 'route-scoped CSP is served').toContain("'wasm-unsafe-eval'");
  expect(csp).not.toContain("'unsafe-eval'");
  expect(csp.split(';').find((d) => d.trim().startsWith('script-src'))).not.toContain("'unsafe-inline'");
  expect(inlineCode(await res!.text()), 'code inside the page').toEqual([]);
  const violations: string[] = [];
  page.on('console', (m) => {
    if (/Content Security Policy/i.test(m.text())) violations.push(m.text());
  });
  await page.waitForFunction(() => (window as any).__godotReady === true, null, { timeout: 150_000 });
  const mode = () => page.evaluate(() => (window as any).__fcb?.mode ?? null);
  await expect.poll(mode, { timeout: 30_000 }).toBe('title');
  await page.mouse.click(640, 360); // a click or tap on the title starts the game
  await expect.poll(mode, { timeout: 20_000 }).toBe('select');
  await page.keyboard.press('Enter');
  await expect.poll(mode, { timeout: 20_000 }).toBe('play');
  await page.waitForTimeout(2000);

  // Gameplay answers input: holding D moves player 1 right.
  const px = () => page.evaluate(() => (window as any).__fcb.px as number);
  const before = await px();
  await page.keyboard.down('d');
  await page.waitForTimeout(1500);
  await page.keyboard.up('d');
  expect((await px()) - before, 'P1 moved right').toBeGreaterThan(10);
  expect(violations, 'no CSP violations').toEqual([]);
  expect(failures.map((f) => f.message)).toEqual([]);
});

test('shark-city-showdown: Cabinet Mode embeds the game and keyboard reaches it through the iframe', async ({ page }) => {
  test.setTimeout(240_000);
  const failures = track(page);
  await page.addInitScript(() => {
    (window as any).__fcbTelemetry = true; // also applies inside the iframe
  });
  const res = await page.goto('/cabinet/?game=shark-city-showdown', { waitUntil: 'load' });
  expect(res?.status()).toBe(200);
  await expect(page.locator('#cab-title')).toContainText('Shark City Showdown');
  await expect(page.locator('#cabinet-img')).toHaveAttribute('src', '/cabinets/shark-city-showdown.webp');
  await expect(page.locator('#game-frame')).toHaveAttribute('src', '/shark-city-showdown/');
  const frame = page.frameLocator('#game-frame');
  await expect(frame.locator('canvas#canvas')).toBeVisible({ timeout: 60_000 });
  const mode = () =>
    page.evaluate(
      () => ((document.getElementById('game-frame') as HTMLIFrameElement).contentWindow as any).__fcb?.mode ?? null,
    );
  await expect.poll(mode, { timeout: 150_000 }).toBe('title');
  await frame.locator('canvas#canvas').click(); // starts from the title and gives the frame keyboard focus
  await expect.poll(mode, { timeout: 20_000 }).toBe('select');
  await page.keyboard.press('Enter');
  await expect.poll(mode, { timeout: 20_000 }).toBe('play');
  expect(failures.map((f) => f.message)).toEqual([]);
});

// Gnome Rangers boots the same externalized Godot shell on both routes. Use
// fresh contexts: a cached or missing pack must not pass the transfer budget.
for (const cabinet of [false, true]) {
  const route = cabinet ? '/cabinet/gnome-rangers/' : '/gnome-rangers/';
  test(`gnome-rangers: cold boot, move, pause and resume at ${route}`, async ({ page }) => {
    // In software WebGL even a paused frame can take several seconds.
    // Poll in the renderer, not over repeated selector and iframe lookups.
    test.setTimeout(600_000);
    await page.setViewportSize(cabinet ? { width: 1032, height: 610 } : { width: 768, height: 432 });
    const failures = track(page);
    const payloads: string[] = [];
    page.on('response', (response) => {
      const path = new URL(response.url()).pathname;
      if (/^\/gnome-rangers\/index\.(wasm|pck)\.gz$/.test(path)) {
        const headers = response.headers();
        const encoding = headers['content-encoding'] ?? 'identity';
        payloads.push(`${path} ${response.status()} ${headers['content-type']} ${encoding}`);
      }
    });
    await page.addInitScript(() => { (window as any).__grTelemetry = true; });
    const shell = page.waitForResponse((r) => r.request().isNavigationRequest()
      && new URL(r.url()).pathname === '/gnome-rangers/');
    expect((await page.goto(route))?.status()).toBe(200);
    const html = await shell;
    expect(html.status()).toBe(200);
    expect(html.headers()['content-security-policy']).toMatch(/(?:^|;\s*)script-src 'self' 'wasm-unsafe-eval';/);
    expect(inlineCode(await html.text())).toEqual([]);
    const canvas = (cabinet ? page.frameLocator('#game-frame') : page).locator('#canvas');
    await expect(canvas).toBeVisible({ timeout: 60_000 });
    const game = page.frame({ url: (url) => url.pathname === '/gnome-rangers/' });
    if (!game) throw new Error('Gnome Rangers document missing');
    await game.waitForFunction(() => {
      const w = window as any;
      return w.__godotReady && w.__gr?.state === 'title' && w.__gr.warmupDone;
    }, null, { timeout: 240_000 });
    // Our local server hands raw .gz files to the loader's DecompressionStream.
    // Azure serves the decoded MIME types with Content-Encoding: gzip, so the
    // browser handles decompression. Check the exact pair for each environment.
    const hosted = !['localhost', '127.0.0.1'].includes(new URL(html.url()).hostname);
    expect(payloads.sort()).toEqual(hosted ? [
      '/gnome-rangers/index.pck.gz 200 application/octet-stream gzip',
      '/gnome-rangers/index.wasm.gz 200 application/wasm gzip',
    ] : [
      '/gnome-rangers/index.pck.gz 200 application/octet-stream identity',
      '/gnome-rangers/index.wasm.gz 200 application/octet-stream identity',
    ]);
    const wire = await game.evaluate(() => {
      const entries = ['navigation', 'resource'].flatMap((kind) =>
        performance.getEntriesByType(kind) as PerformanceResourceTiming[]);
      return {
        height: innerHeight,
        total: entries.reduce((sum, e) => sum + e.transferSize, 0),
        cold: entries.filter((e) => e.transferSize > 0 && /\.(pck|wasm)\.gz$/.test(e.name)).length,
      };
    });
    console.log(`${route} cold game transfer: ${wire.total} bytes`);
    expect(wire.cold).toBe(2);
    expect(wire.total).toBeLessThanOrEqual(35_000_000);

    // Button offsets are in logical pixels, not fractions of the
    // viewport. The cabinet fits a taller game to small screens.
    const box = await (cabinet ? page.locator('#game-frame') : canvas).boundingBox();
    if (!box) throw new Error(`${route} has no visible game canvas`);
    const scale = box.height / wire.height;
    const clickMenu = (dy: number) =>
      page.mouse.click(box.x + box.width / 2, box.y + box.height / 2 + dy * scale);
    const playing = () => game.waitForFunction(() => {
      const s = (window as any).__gr;
      return s?.state === 'playing' && s.pointerLocked && s.audioRunning
        && { x: s.px as number, z: s.pz as number };
    }, null, { timeout: 120_000 });
    await clickMenu(40); // New Game
    const start = await (await playing()).jsonValue() as { x: number; z: number };
    await page.keyboard.down('w');
    try {
      await game.waitForFunction(({ x, z }) => {
        const s = (window as any).__gr;
        return s?.state === 'playing' && Math.hypot(s.px - x, s.pz - z) > 1;
      }, start, { timeout: 90_000 });
    } finally {
      await page.keyboard.up('w');
    }
    await page.keyboard.press('Escape');
    await game.waitForFunction(() => {
      const s = (window as any).__gr;
      return s?.state === 'paused' && s.pointerLocked === false;
    }, null, { timeout: 90_000 });
    await page.waitForTimeout(1_300); // Chrome cooldown after releasing Pointer Lock.
    await clickMenu(-68); // Resume
    await playing();
    expect(failures).toEqual([]);
  });

  test.describe(`gnome-rangers: phone at ${route}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    test('shows the controller prompt without fetching the engine or pack', async ({ page }) => {
      const failures = track(page);
      const engine: string[] = [];
      page.on('request', (r) => {
        // index.js is the bootstrap, not the engine. Neither compressed
        // nor uncompressed game data may start loading before consent.
        if (/\.(?:wasm|pck)(?:\.gz)?$/i.test(new URL(r.url()).pathname)) engine.push(r.url());
      });
      await page.goto(route);
      const phone = (cabinet ? page.frameLocator('#game-frame') : page).locator('#phone');
      await expect(phone).toBeVisible();
      await expect(phone).toContainText('no touch controls');
      await expect(phone.locator('#play-anyway')).toBeInViewport({ ratio: 1 });
      await page.waitForLoadState('networkidle');
      expect(engine).toEqual([]);
      expect(failures).toEqual([]);
    });
  });
}

// The licences of the game, its two fonts and the engine travel with the
// export. Digests are of the upstream files at the pinned commit and Godot tag.
const RANGER_NOTICES: Record<string, string> = {
  'LICENSE.txt': '27f48c03207a710fe744e322279245528e31dc64aad389ede0964854d7554c8b',
  'OFL-AlegreyaSans.txt': '0677891e6a143f297350d260ad766ad33bfc18ed5fa4f213acf648d6b597ec1a',
  'OFL-Cinzel.txt': 'f2b3029aba64c378bf0963b62945eee15e564fe4330b934c8f2eb058282b5e83',
  'CREDITS.txt': '0422c7b5b348a677f6d4bd32438106bb58694cf6630c5022ff91a5eb9f65a7fb',
  'LICENSE-ASSETS.txt': '8d1c2f0e94442eaa7101ce570bbaf2abb434daf6b342f135c22364cf87fadeb5',
  'LICENSE-godot.txt': 'b0435e3b3e4e55238f05f4b306f30524a1b2e20147810d436eaa554fa6855c80',
  'COPYRIGHT-godot.txt': '6acd88cfabbcdca0e435cb90b2f90145e06bdd84231b63a420a9ee3585f1a07a',
};

test('gnome-rangers: the MIT, font OFL and engine notices are served with the game', async ({ request }) => {
  for (const [name, digest] of Object.entries(RANGER_NOTICES)) {
    const res = await request.get(`/gnome-rangers/${name}`);
    expect(res.status(), name).toBe(200);
    expect(createHash('sha256').update(await res.body()).digest('hex'), name).toBe(digest);
  }
});

/** A W3C "standard" gamepad, for machines with no device. Everything past
 *  navigator.getGamepads() is the real engine and the real game. */
function installTestPad() {
  const w = window as any;
  const pad = {
    id: 'Standard test pad', index: 0, connected: true, mapping: 'standard', timestamp: 0,
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
  };
  w.__testPad = { pad, polls: 0 };
  Object.defineProperty(navigator, 'getGamepads', {
    configurable: true,
    value: () => {
      w.__testPad.polls += 1;
      return [pad, null, null, null];
    },
  });
  // Counts the other ways in, so the test can show none was used.
  w.__otherInput = 0;
  for (const type of ['keydown', 'pointerdown', 'mousedown', 'touchstart']) {
    addEventListener(type, () => { w.__otherInput += 1; }, true);
  }
  w.__grTelemetry = true;
}

for (const cabinet of [false, true]) {
  const route = cabinet ? '/cabinet/gnome-rangers/' : '/gnome-rangers/';

  for (const status of [408, 429]) {
    test(`gnome-rangers: WASM recovers after HTTP ${status} at ${route}`, async ({ page }) => {
      test.setTimeout(300_000);
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.addInitScript(() => { (window as any).__grTelemetry = true; });
      let requests = 0;
      await page.route('**/gnome-rangers/index.wasm.gz', (r) => {
        requests += 1;
        if (requests === 1) return r.fulfill({ status, body: 'temporary failure' });
        return r.continue(); // Only the first response is synthetic. Boot the real engine.
      });
      await page.goto(route);
      await expect.poll(() => requests, { timeout: 12_000 }).toBe(2);
      const game = page.frame({ url: (url) => url.pathname === '/gnome-rangers/' })!;
      await game.waitForFunction(() => {
        const w = window as any;
        return w.__godotReady && w.__gr?.state === 'title' && w.__gr.warmupDone;
      }, null, { timeout: 240_000 });
      await expect(game.locator('#loading')).toBeHidden();
      expect(requests).toBe(2);
      expect(errors).toEqual([]);
    });
  }

  for (const [status, attempts] of [[404, 1], [429, 4]]) {
    test(`gnome-rangers: persistent WASM HTTP ${status} shows the load error at ${route}`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.addInitScript(() => {
        const w = window as any;
        w.__unhandled = [];
        addEventListener('unhandledrejection', (e) => w.__unhandled.push(String(e.reason)));
      });
      let requests = 0;
      await page.route('**/gnome-rangers/index.wasm.gz', (r) => {
        requests += 1;
        return r.fulfill({ status, contentType: 'text/plain', body: 'unavailable' });
      });
      const pack = page.waitForResponse((r) => r.url().endsWith('/gnome-rangers/index.pck.gz'));
      await page.goto(route);
      const doc = cabinet ? page.frameLocator('#game-frame') : page;
      const loading = doc.locator('#loading');
      await expect(loading).toContainText('could not be loaded', { timeout: 20_000 });
      await expect(loading).toContainText(String(status));
      await expect(loading.getByRole('button', { name: 'Try again' })).toBeInViewport({ ratio: 1 });
      // The pack still arrives; its progress must not paint over the error.
      expect(await (await pack).finished()).toBeNull();
      const game = page.frame({ url: (url) => url.pathname === '/gnome-rangers/' })!;
      await game.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      await expect(loading).toContainText('could not be loaded');
      await expect(loading.getByRole('button', { name: 'Try again' })).toBeVisible();
      expect(requests).toBe(attempts);
      expect(await game.evaluate(() => (window as any).__unhandled)).toEqual([]);
      expect(errors).toEqual([]);
    });
  }

  test.describe(`gnome-rangers: short landscape phone at ${route}`, () => {
    test.use({ viewport: { width: 667, height: 260 }, hasTouch: true, isMobile: true });
    test('shows the whole controller prompt, readable', async ({ page }) => {
      const failures = track(page);
      await page.goto(route);
      const phone = (cabinet ? page.frameLocator('#game-frame') : page).locator('#phone');
      await expect(phone).toBeVisible();
      await page.waitForLoadState('networkidle');
      await page.screenshot({ path: test.info().outputPath('prompt.png') });
      const parts = phone.locator('h1, p, #play-anyway');
      await expect(parts).toHaveCount(4);
      for (const part of await parts.all()) {
        await expect(part).toBeInViewport({ ratio: 1 });
        const seen = await part.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return { size: parseFloat(getComputedStyle(el).fontSize), uncovered: el === hit || el.contains(hit) };
        });
        expect(seen.size).toBeGreaterThanOrEqual(12);
        expect(seen.uncovered).toBe(true);
      }
      expect(failures).toEqual([]);
    });
  });

  test.describe(`gnome-rangers: controller at ${route}`, () => {
    test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
    test('starts a run and moves with a gamepad alone after the consent tap', async ({ page }) => {
      test.setTimeout(600_000);
      const failures = track(page);
      await page.addInitScript(installTestPad);
      // A phone has no Pointer Lock to give. This Chromium would grant it, so
      // refuse it and the run cannot lean on a captured mouse.
      await page.addInitScript(() => {
        Element.prototype.requestPointerLock = () => Promise.reject(new DOMException('no mouse', 'NotSupportedError'));
      });
      await page.goto(route);
      const doc = cabinet ? page.frameLocator('#game-frame') : page;
      await doc.locator('#play-anyway').tap();
      const game = page.frame({ url: (url) => url.pathname === '/gnome-rangers/' });
      if (!game) throw new Error('Gnome Rangers document missing');
      await game.waitForFunction(() => {
        const w = window as any;
        return w.__godotReady && w.__gr?.state === 'title' && w.__gr.warmupDone;
      }, null, { timeout: 240_000 });
      const otherInput = () => game.evaluate(() => (window as any).__otherInput as number);
      const afterConsent = await otherInput();

      // The engine reads the pad once a frame: hold each change over a few reads.
      const frames = async () => {
        const seen = await game.evaluate(() => (window as any).__testPad.polls as number);
        await game.waitForFunction((n) => (window as any).__testPad.polls >= n + 3, seen, { timeout: 90_000 });
      };
      const button = async (index: number, down: boolean) => {
        await game.evaluate(([i, on]) => {
          const b = (window as any).__testPad.pad.buttons[i as number];
          b.pressed = b.touched = on;
          b.value = on ? 1 : 0;
        }, [index, down] as const);
        await frames();
      };
      const press = async (index: number) => {
        await button(index, true);
        await button(index, false);
      };
      const inState = async (state: string) => (await game.waitForFunction((want) => {
        const s = (window as any).__gr;
        return s?.state === want && { x: s.px as number, z: s.pz as number, locked: s.pointerLocked as boolean };
      }, state, { timeout: 120_000 })).jsonValue() as Promise<{ x: number; z: number; locked: boolean }>;
      const unlocked = () => game.evaluate(() => document.pointerLockElement === null);

      await frames();
      await press(0); // A: New Game
      const start = await inState('playing');
      expect(start.locked).toBe(false);
      await game.waitForFunction(() => (window as any).__gr.audioRunning, null, { timeout: 90_000 });
      await page.screenshot({ path: test.info().outputPath('start.png') });
      const stick = (y: number) => game.evaluate((v) => { (window as any).__testPad.pad.axes[1] = v; }, y);
      await stick(-1); // left stick forward
      await game.waitForFunction(({ x, z }) => {
        const s = (window as any).__gr;
        return s?.state === 'playing' && Math.hypot(s.px - x, s.pz - z) > 2;
      }, start, { timeout: 120_000 });
      await stick(0);
      await page.screenshot({ path: test.info().outputPath('moved.png') });
      expect(await unlocked()).toBe(true);
      await press(9); // Start: pause
      expect((await inState('paused')).locked).toBe(false);
      await press(0); // A: Resume
      expect((await inState('playing')).locked).toBe(false);
      expect(await unlocked()).toBe(true);
      expect(await otherInput(), 'no keyboard, mouse or touch after consent').toBe(afterConsent);
      expect(failures).toEqual([]);
    });
  });
}

test('8bitspace: MMC3 scanline-IRQ HUD split renders in jsnes', async ({ page }) => {
  const failures = track(page);
  await page.goto('/8bitspace/', { waitUntil: 'load' });
  // The player ignores Start until the asynchronous ROM fetch and load finish.
  await page.waitForFunction(() => (window as any).__nesPlayer?.state === 'ready', null, { timeout: 30_000 });
  await page.locator('#start').click();
  await page.waitForFunction(() => (window as any).__nesPlayer?.state === 'running', null, { timeout: 30_000 });

  // Title menu: Down moves to "New Run", A opens the help panel, A confirms.
  for (const key of ['ArrowDown', 'x', 'x']) {
    await page.keyboard.down(key);
    await page.waitForTimeout(key === 'ArrowDown' ? 200 : 300);
    await page.keyboard.up(key);
    await page.waitForTimeout(300);
  }
  await page.waitForTimeout(5000);

  const hud = await page.evaluate(() => {
    const c = document.getElementById('screen') as HTMLCanvasElement;
    const data = c.getContext('2d')!.getImageData(0, 192, 256, 48).data;
    const colours = new Set<number>();
    let nonBlack = 0;
    for (let i = 0; i < data.length; i += 4) {
      const rgb = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
      colours.add(rgb);
      if (rgb !== 0) nonBlack++;
    }
    return { colours: colours.size, nonBlack };
  });
  // A broken split would leave the bottom 48 scanlines black or empty.
  expect(hud.colours, 'HUD text and panel colours').toBeGreaterThan(2);
  expect(hud.nonBlack, 'HUD pixels rendered below scanline 191').toBeGreaterThan(2000);
  expect(failures.map((f) => f.message)).toEqual([]);
});

test('astrolog: relative paths resolve under /astrolog/ and the game script loads', async ({ page }) => {
  const failures = track(page);
  const seen: string[] = [];
  page.on('response', (r) => seen.push(new URL(r.url()).pathname));
  await page.goto('/astrolog/', { waitUntil: 'load' });
  await page.waitForLoadState('networkidle').catch(() => {});
  expect(seen).toContain('/astrolog/src/game.js');
  expect(seen).toContain('/astrolog/src/modules/GameState.js');
  expect(failures.map((f) => f.message)).toEqual([]);
});

test('versions.json lists every built game with a SHA', async ({ request }) => {
  const res = await request.get('/versions.json');
  expect(res.status()).toBe(200);
  const versions = await res.json();
  for (const game of games) {
    expect(versions[game.slug], `version for ${game.slug}`).toBeTruthy();
    expect(versions[game.slug].sha).toMatch(/^[0-9a-f]{40}$/);
  }
});

test('cabinet mode loads custom arcade cabinet and embeds game on CRT screen', async ({ page }) => {
  const failures = track(page);
  const res = await page.goto('/cabinet/?game=cat-herding', { waitUntil: 'load' });
  expect(res?.status()).toBe(200);
  await expect(page.locator('#cab-title')).toContainText('Cat Herding');
  await expect(page.locator('#cabinet-img')).toHaveAttribute('src', '/cabinets/cat-herding.webp');
  await expect(page.locator('#game-frame')).toHaveAttribute('src', '/cat-herding/');
  await page.waitForLoadState('networkidle').catch(() => {});
  expect(failures.map((f) => f.message)).toEqual([]);
});
