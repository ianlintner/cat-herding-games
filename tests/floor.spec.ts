// The arcade floor as visitors use it: layout, filters, moving previews and links to share.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

type Game = { slug: string; title: string; filters: string[] };
const ROOT = new URL('..', import.meta.url).pathname;
const { games } = JSON.parse(readFileSync(join(ROOT, 'games.json'), 'utf8')) as { games: Game[] };
const LAPTOP = { width: 1366, height: 768 };
const PHONE = { width: 390, height: 664 };

/** Load the floor and scroll through it once, so every lazy picture is there. */
async function openFloor(page: Page, path = '/') {
  await page.goto(path, { waitUntil: 'load' });
  await page.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += 300) {
      scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 30));
    }
    await Promise.all([...document.images].map((i) => i.decode().catch(() => {})));
    scrollTo(0, 0);
  });
}
/** Every filter is a thumb-sized button on the screen, with its number of games in view. */
async function expectChips(page: Page, width: number) {
  for (const chip of await page.locator('.filter-chip').all()) {
    const name = await chip.getAttribute('data-filter');
    const box = (await chip.boundingBox())!;
    expect(box.height, `${name}`).toBeGreaterThanOrEqual(40);
    expect(box.x + box.width, `${name} is on the screen`).toBeLessThanOrEqual(width);
    const count = (await chip.locator('.chip-count').boundingBox())!;
    expect(count, `${name} says how many games it has`).not.toBeNull();
    expect(Math.min(count.x - box.x, box.x + box.width - count.x - count.width, count.y - box.y, box.y + box.height - count.y - count.height), `${name}: the number is inside`).toBeGreaterThan(0);
  }
}
const shown = (page: Page) => page.locator('article.card:visible').evaluateAll((cards) => cards.map((c) => (c as HTMLElement).dataset.slug));
const boxes = (page: Page) =>
  page.locator('article.card').evaluateAll((cards) =>
    cards.map((c) => {
      const box = (e: Element) => {
        const r = e.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top + scrollY, bottom: r.bottom + scrollY, width: r.width, height: r.height };
      };
      // What the picture really shows: all of it, or the part that its box leaves when it is cropped.
      const img = c.querySelector<HTMLImageElement>('.screen img')!;
      const { width: w, height: h } = img.getBoundingClientRect();
      const whole = getComputedStyle(img).objectFit === 'contain', scale = Math.min(w / 16, h / 9);
      const picture = whole ? { width: scale * 16, height: scale * 9 } : { width: w, height: h };
      return { slug: (c as HTMLElement).dataset.slug!, card: box(c), screen: box(c.querySelector('.screen')!), play: box(c.querySelector('.play')!), picture };
    }),
  );

test('phones from 360x640 up: two whole cabinets fit below each other, with whole pictures', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await openFloor(page);
  for (const width of [360, 375, 390, 412, 430, 480, 540, 599]) {
    for (const height of [640, 664, 700, 780, 844, 932]) {
      const at = `${width}x${height}`;
      await page.setViewportSize({ width, height });
      const cards = await boxes(page);
      for (const [i, { slug, card }] of cards.slice(1).entries())
        expect(card.bottom - cards[i].card.top, `${at}: ${cards[i].slug} and ${slug}`).toBeLessThanOrEqual(height);
      expect(cards[0].card.bottom, `${at}: the featured game is complete on the first screen`).toBeLessThanOrEqual(height);
      expect(cards[1].card.top, `${at}: and the next one starts there`).toBeLessThan(height - 100);
      for (const { slug, picture } of cards) {
        expect(picture.width / picture.height, `${at}: the picture of ${slug} is whole`).toBeCloseTo(16 / 9, 1);
        expect(picture.height, `${at}: and large enough to see something`).toBeGreaterThanOrEqual(150);
      }
      const room = await page.locator('.deck').evaluateAll((decks) => decks.filter((d) => d.scrollHeight > d.clientHeight + 1).length);
      expect(room, `${at}: no text is cut off`).toBe(0);
    }
  }
  await ctx.close();
});

test('phone: one thumb-sized Play button per game, short page', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const clips: string[] = [];
  page.on('request', (r) => r.url().includes('/clips/') && clips.push(r.url()));
  await openFloor(page);

  const size = await page.evaluate(() => ({ height: document.documentElement.scrollHeight, width: document.documentElement.scrollWidth }));
  expect(size.height, 'page height at 390 px').toBeLessThan(5200);
  expect(size.width, 'no sideways scrolling').toBeLessThanOrEqual(PHONE.width);

  const cards = await boxes(page);
  expect(cards).toHaveLength(games.length);
  for (const [i, { slug, card, play }] of cards.entries()) {
    expect(Math.min(play.width, play.height), `${slug}: Play is thumb-sized`).toBeGreaterThanOrEqual(44);
    if (i) expect(card.top, `${slug}: below the card before it`).toBeGreaterThan(cards[i - 1].card.bottom);
  }
  await expect(page.locator('.cabinet-play:visible'), 'one button per card').toHaveCount(0);
  await expect(page.locator('.sign a:visible'), 'the sign leads to the cabinet').toHaveCount(games.length);
  await expectChips(page, PHONE.width);
  const missing = await page.evaluate(() => [...document.images].filter((i) => !i.naturalWidth).map((i) => i.src));
  expect(missing, 'every picture loads').toEqual([]);
  expect(clips, 'a phone never downloads the clips').toEqual([]);
  await ctx.close();
});

for (const [width, columns] of [[820, 2], [1366, 3], [1920, 4]] as const) {
  test(`${width} px: ${columns} cabinets in a row, no gaps, screens in line`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openFloor(page);
    const grid = await page.locator('.grid').evaluate((g) => {
      const r = g.getBoundingClientRect();
      return { left: r.left, right: r.right };
    });
    const rows = new Map<number, Awaited<ReturnType<typeof boxes>>>();
    for (const c of await boxes(page)) rows.set(Math.round(c.card.top), [...(rows.get(Math.round(c.card.top)) ?? []), c]);

    // The featured cabinet takes two places. Only the last row may stay open, and only when the number leaves no choice.
    const evenly = (games.length + 1) % columns === 0;
    let widest = 0;
    for (const [i, row] of [...rows.values()].entries()) {
      const names = row.map((c) => c.slug).join(', ');
      widest = Math.max(widest, row.length);
      expect(Math.abs(row[0].card.left - grid.left), `${names}: starts at the left`).toBeLessThan(1);
      if (evenly || i < rows.size - 1) expect(Math.abs(row.at(-1)!.card.right - grid.right), `${names}: the row is full`).toBeLessThan(1);
      for (const c of row) {
        expect(Math.abs(c.screen.top - row[0].screen.top), `${c.slug}: screens line up`).toBeLessThan(2);
        expect(Math.abs(c.card.height - row[0].card.height), `${c.slug}: cabinets are equally high`).toBeLessThan(1);
        expect(c.play.bottom, `${c.slug}: Play is inside its card`).toBeLessThan(c.card.bottom);
      }
    }
    expect(widest).toBe(columns);
    // The featured screen fills its cabinet down to the edge.
    const [first] = await boxes(page);
    expect(first.card.bottom - first.screen.bottom).toBeLessThan(6);
    expect(first.card.width).toBeGreaterThan(700);
  });
}

for (const size of [{ width: 568, height: 320 }, { width: 667, height: 331 }, { width: 750, height: 342 }, { width: 844, height: 390 }]) {
  test(`phone held sideways, ${size.width}x${size.height}: slim header, featured screen in view`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: size, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    await openFloor(page);
    const header = (await page.locator('.masthead').boundingBox())!;
    expect(header.height).toBeLessThanOrEqual(60);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), 'no sideways scrolling').toBeLessThanOrEqual(size.width);
    await expectChips(page, size.width);
    const [first] = await boxes(page);
    expect(first.play.bottom, 'the Play button of the featured game is on the first screen').toBeLessThan(size.height);
    expect(first.card.bottom, 'the whole featured cabinet is').toBeLessThanOrEqual(size.height);
    const other = (await page.locator('article.card').first().locator('.cabinet-play').boundingBox())!;
    expect(first.card.right - other.x - other.width, 'the buttons keep away from the edge').toBeGreaterThanOrEqual(8);
    await ctx.close();
  });
}

test('laptop: the first screen shows the featured game and parts of four more', async ({ page }) => {
  await page.setViewportSize(LAPTOP);
  await openFloor(page);
  const cards = await boxes(page);
  expect(cards[0].card.bottom, 'the featured cabinet is fully visible').toBeLessThan(LAPTOP.height);
  expect(cards.filter((c) => c.screen.top + 60 < LAPTOP.height).length).toBeGreaterThanOrEqual(5);
});

test('filters: right games, right numbers, no jump, kept in the address', async ({ page }) => {
  await page.setViewportSize(LAPTOP);
  await openFloor(page);
  for (const chip of await page.locator('.filter-chip').all()) {
    const filter = (await chip.getAttribute('data-filter'))!;
    await page.evaluate(() => scrollTo(0, 20));
    await chip.click();
    const expected = games.filter((g) => filter === 'All' || g.filters.includes(filter)).map((g) => g.slug);
    expect(await shown(page), filter).toEqual(expected);
    expect(Number(await chip.locator('.chip-count').textContent()), `${filter} says how many`).toBe(expected.length);
    await expect(page.locator('.filter-chip[aria-pressed="true"]')).toHaveCount(1);
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('status')).toHaveText(`${expected.length} games showing`);
    expect(await page.evaluate(() => scrollY), `${filter}: the page stays where it is`).toBe(20);
    expect(new URL(page.url()).search).toBe(filter === 'All' ? '' : `?show=${filter.toLowerCase()}`);
  }
});

test('filters work from the keyboard and survive a visit to a game', async ({ page }) => {
  await page.setViewportSize(LAPTOP);
  await openFloor(page);
  await page.keyboard.press('Tab'); // All
  await page.keyboard.press('Tab'); // NES
  await expect(page.locator('.filter-chip[data-filter="NES"]')).toBeFocused();
  await page.keyboard.press('Enter');
  const nes = games.filter((g) => g.filters.includes('NES')).map((g) => g.slug);
  expect(await shown(page)).toEqual(nes);

  await page.locator('article.card:visible .play').first().click();
  await page.waitForURL(`**/${nes[0]}/`);
  await page.goBack({ waitUntil: 'load' });
  expect(await shown(page), 'Back returns to the same view').toEqual(nes);

  await page.goto('/?show=nonsense');
  expect(await shown(page), 'an unknown filter shows everything').toHaveLength(games.length);
});

test('filtering on a touch-only screen does not start a preview via a compatibility mouse event', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true });
  try {
    const page = await ctx.newPage();
    const clips: string[] = [];
    page.on('request', (r) => r.url().includes('/clips/') && clips.push(r.url()));
    await openFloor(page);
    expect(await page.evaluate(() => matchMedia('(any-hover: hover)').matches)).toBe(false);
    await page.locator('[data-filter="Action"]').tap();
    const card = page.locator('article.card:visible').last();
    await card.scrollIntoViewIfNeeded();
    // WebKit can report pointerType=mouse when the list moves underneath a tap.
    await card.dispatchEvent('pointerenter', { pointerType: 'mouse' });
    await page.waitForTimeout(400); // past the 120 ms hover delay
    expect(clips, 'a tap must not fetch a trailer').toEqual([]);
    await expect(page.locator('video')).toHaveCount(0);

    // A hardware keyboard still works even if no pointer can hover.
    await page.keyboard.press('Tab');
    await card.locator('.sign a').focus();
    await expect(card.locator('video.is-on')).toHaveCount(1, { timeout: 15_000 });
  } finally {
    await ctx.close();
  }
});

test('pointing at a cabinet plays its clip, leaving stops it', async ({ page }) => {
  await page.setViewportSize(LAPTOP);
  const clips: string[] = [];
  page.on('request', (r) => r.url().includes('/clips/') && clips.push(new URL(r.url()).pathname));
  await openFloor(page);
  expect(clips, 'nothing is downloaded before').toEqual([]);

  for (const slug of [games[0].slug, games[1].slug]) {
    const card = page.locator(`article.card[data-slug="${slug}"]`);
    await card.locator('.card-summary, .card-blurb').locator('visible=true').hover();
    const clip = card.locator('video.is-on');
    await expect(clip, `${slug}: the clip runs`).toHaveCount(1, { timeout: 15_000 });
    await expect.poll(() => clip.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 15_000 }).toBeGreaterThan(0.1);
    expect(await clip.evaluate((v: HTMLVideoElement) => [v.muted, v.loop, v.videoWidth / v.videoHeight > 1.7])).toEqual([true, true, true]);
    await page.mouse.move(2, 2);
    await expect(card.locator('video')).toHaveCount(0);
  }
  expect(new Set(clips)).toEqual(new Set([`/clips/${games[0].slug}.webm`, `/clips/${games[1].slug}.webm`]));
});

test('every clip can be played', async ({ page }) => {
  await page.goto('/');
  for (const { slug } of games) {
    const clip = await page.evaluate(async (src) => {
      const v = document.createElement('video');
      v.muted = true;
      v.src = src;
      await v.play();
      return { seconds: v.duration, width: v.videoWidth };
    }, `/clips/${slug}.webm`);
    expect(clip.seconds, `${slug}: 3 to 6 seconds`).toBeGreaterThanOrEqual(3);
    expect(clip.seconds, `${slug}: 3 to 6 seconds`).toBeLessThanOrEqual(6);
    expect(clip.width, slug).toBeGreaterThanOrEqual(640);
  }
});

test('the keyboard starts the clip too, reduced motion never does', async ({ page }) => {
  await page.setViewportSize(LAPTOP);
  await openFloor(page);
  const card = page.locator('article.card').nth(1);
  await page.locator('article.card').first().locator('.cabinet-play').focus();
  await page.keyboard.press('Tab'); // the next cabinet's sign
  await expect(card.locator('.sign a')).toBeFocused();
  await expect(card.locator('video.is-on')).toHaveCount(1, { timeout: 15_000 });

  await page.emulateMedia({ reducedMotion: 'reduce' });
  const clips: string[] = [];
  page.on('request', (r) => r.url().includes('/clips/') && clips.push(r.url()));
  await openFloor(page);
  await card.locator('.card-summary').hover();
  await page.waitForTimeout(800);
  await expect(page.locator('video')).toHaveCount(0);
  expect(clips).toEqual([]);
});

test('a running clip stops when the visitor asks for less motion or less data', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'connection', { value: Object.assign(new EventTarget(), { saveData: false }) });
  });
  await page.setViewportSize(LAPTOP);
  await openFloor(page);
  const card = page.locator('article.card').nth(1);
  const start = async () => {
    await page.mouse.move(2, 2);
    await card.locator('.card-summary').hover();
    await expect(card.locator('video.is-on')).toHaveCount(1, { timeout: 15_000 });
  };
  await start();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('video'), 'reduced motion').toHaveCount(0);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await start();
  await page.evaluate(() => {
    const line = (navigator as unknown as { connection: EventTarget & { saveData: boolean } }).connection;
    line.saveData = true;
    line.dispatchEvent(new Event('change'));
  });
  await expect(page.locator('video'), 'data saving').toHaveCount(0);

  // The keyboard's clip stops as well.
  await page.reload();
  await page.locator('article.card').first().locator('.cabinet-play').focus();
  await page.keyboard.press('Tab');
  await expect(card.locator('video.is-on')).toHaveCount(1, { timeout: 15_000 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('video'), 'reduced motion, keyboard').toHaveCount(0);
});

test('the page of a cabinet shows its own game, whatever else is in the address', async ({ page, request }) => {
  const title = page.locator('#cab-title');
  await page.goto('/cabinet/pawfall/?game=void-relic');
  await expect(title).toHaveText('PAWFALL');
  expect(new URL(page.url()).search, 'the leftover goes').toBe('');

  // Hosts may serve the page without the slash at the end.
  const html = await (await request.get('/cabinet/pawfall/')).text();
  await page.route('**/cabinet/pawfall', (route) => route.fulfill({ contentType: 'text/html', body: html }));
  await page.goto('/cabinet/pawfall');
  await expect(title).toHaveText('PAWFALL');
  expect(new URL(page.url()).pathname).toBe('/cabinet/pawfall/');
});

test('each cabinet has its own address, and old addresses lead there', async ({ page }) => {
  const title = page.locator('#cab-title');
  await page.goto('/');
  await page.locator('article.card[data-slug="nyan-noodle"] .sign a').click();
  await expect(title).toHaveText('Nyan Noodle');
  expect(new URL(page.url()).pathname).toBe('/cabinet/nyan-noodle/');
  await expect(page.locator('#game-frame')).toHaveAttribute('src', '/nyan-noodle/');

  await page.locator('#cab-switcher').selectOption('pawfall');
  await expect(title).toHaveText('PAWFALL');
  expect(new URL(page.url()).pathname, 'switching changes the address').toBe('/cabinet/pawfall/');
  await page.reload();
  await expect(title).toHaveText('PAWFALL');
  await expect(page.locator('#cab-label')).toHaveText('NES homebrew');
  await expect(page.locator('#cab-status')).toHaveText('In development, playable start to finish');

  await page.goto('/cabinet/?game=void-relic&pad=1');
  await expect(title).toHaveText('Void Relic');
  const url = new URL(page.url());
  expect(url.pathname + url.search, 'other settings stay in the address').toBe('/cabinet/void-relic/?pad=1');
  await expect(page.locator('#cab-status')).toBeHidden();
});

test('direct games without a tab icon can use the arcade fallback', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('link[rel~="icon"]')).toHaveAttribute('href', '/favicon.svg');
  const fallback = await page.request.get('/favicon.ico');
  expect(fallback.status()).toBe(200);
  expect(fallback.headers()['content-type']).toMatch(/^image\/(x-icon|vnd\.microsoft\.icon)(;|$)/i);
  expect(await fallback.body()).toEqual(readFileSync(join(ROOT, 'site/favicon.ico')));
  const size = await page.evaluate(async () => {
    const icon = new Image();
    icon.src = '/favicon.ico';
    await icon.decode();
    return Math.min(icon.naturalWidth, icon.naturalHeight);
  });
  expect(size).toBeGreaterThanOrEqual(16);
});

test('a link to any page previews with a picture that exists', async ({ request }) => {
  for (const path of ['/', ...games.flatMap(({ slug }) => [`/${slug}/`, `/cabinet/${slug}/`])]) {
    const html = await (await request.get(path)).text();
    const tag = (key: string) => html.match(new RegExp(`(?:property|name)=["']${key}["'][^>]*content=["']([^"']+)["']`))?.[1];
    expect(tag('og:title'), `${path}: title`).toBeTruthy();
    const image = tag('og:image');
    expect(image, `${path}: picture`).toBeTruthy();
    const own = image!.match(/^https:\/\/games\.cat-herding\.net(\/share\/.+)$/)?.[1];
    if (!own) continue; // a game that brings its own preview
    const res = await request.get(own);
    expect(res.status(), `${path}: ${own}`).toBe(200);
    expect(res.headers()['content-type']).toContain('image/jpeg');
  }
});

test('the Gnome Rangers cabinet links to the game, its source and the field guide cover', async ({ page }) => {
  await openFloor(page);
  const card = page.locator('article[data-slug="gnome-rangers"]');
  await expect(card.locator('.card-summary')).toContainText(/controller/i);
  await expect(card.locator('.play')).toHaveAttribute('href', '/gnome-rangers/');
  await expect(card.locator('.sign a')).toHaveAttribute('href', '/cabinet/gnome-rangers/');
  await expect(card.locator('.source')).toHaveAttribute('href', 'https://github.com/ianlintner/gnome-rangers');
  await card.getByRole('link', { name: 'Manual' }).click();
  await expect(page).toHaveURL(/\/manuals\/#\/gnome-rangers\/0$/);
  await expect(page.locator('#book .cover')).toBeVisible();
});

test('phone: the Gnome Rangers manual is a tap target beside Play, not hidden with Source', async ({ browser }) => {
  const context = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true });
  try {
    const page = await context.newPage();
    await openFloor(page);
    const card = page.locator('article[data-slug="gnome-rangers"]');
    const manual = card.getByRole('link', { name: 'Manual' });
    await expect(manual).toBeVisible();
    const bounds = await manual.boundingBox();
    expect(Math.min(bounds!.height, bounds!.width)).toBeGreaterThanOrEqual(44);
    await manual.tap();
    await expect(page).toHaveURL(/\/manuals\/#\/gnome-rangers\/0$/);
    await expect(page.locator('#book .cover-top .sys')).toHaveText('WEB EDITION');
  } finally {
    await context.close();
  }
});
