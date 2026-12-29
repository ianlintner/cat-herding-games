import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 } });

test('reduced motion opens the first desktop spread in place', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/manuals/#/guild-and-greed/0');
  await expect(page.locator('#book .cover')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  const welcome = page.locator('#book .welcome');
  await expect(welcome).toBeVisible();
  // Check immediately: a retrying bounds assertion would miss the half-second slide.
  const spread = await page.locator('#book').evaluate((book) => {
    const { left, right } = book.getBoundingClientRect();
    return { centered: Math.abs(left + right - innerWidth) < 2, duration: getComputedStyle(book).transitionDuration };
  });
  expect(spread).toEqual({ centered: true, duration: '0s' });
});

test('phone reader fits the stage and preloads standalone art from other pages', async ({ page }) => {
  const story = page.waitForResponse('**/pawfall/art/story_cats.webp');
  await page.goto('/manuals/#/pawfall/7');
  await expect(page.locator('#book h2')).toContainText('The Pieces');
  expect((await story).ok()).toBe(true);
  const stage = await page.locator('#stage').boundingBox();
  const paper = await page.locator('#book .page').boundingBox();
  expect(paper!.width).toBeGreaterThan(350);
  expect(paper!.x).toBeGreaterThanOrEqual(stage!.x);
  expect(paper!.y).toBeGreaterThanOrEqual(stage!.y);
  expect(paper!.x + paper!.width).toBeLessThanOrEqual(stage!.x + stage!.width);
  expect(paper!.y + paper!.height).toBeLessThanOrEqual(stage!.y + stage!.height);
});

test('a replacement cover is visible and zoomable', async ({ page }) => {
  await page.route('**/pawfall/art/cover.webp', route => route.fulfill({ status: 404 }));
  await page.goto('/manuals/#/pawfall/0');
  const cover = page.locator('#book .cover-art img');
  await expect(cover).toHaveAttribute('src', 'pawfall/img/title.png');
  await expect.poll(() => cover.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await expect(cover).toHaveCSS('opacity', '1');
  await cover.click();
  await expect(page.locator('#lightbox')).toBeVisible();
});

test('a game picture shrinks smoothly on the page and keeps hard pixels when enlarged', async ({ page }) => {
  await page.goto('/manuals/#/guild-and-greed/9');
  await expect(page.locator('#book h2')).toContainText('Reading the Dungeon Screen');
  const shot = page.locator('#book .frame-screenshot img');
  await expect(shot).toHaveCSS('image-rendering', 'auto');
  await shot.click();
  await expect(page.locator('#lightbox')).toBeVisible();
  await expect(page.locator('#lightbox img')).toHaveCSS('image-rendering', /pixelated|crisp-edges/);
});

test('the Cat Herding stage maps shrink smoothly', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' }); // the reader ignores a jump while a page is still turning
  await page.goto('/manuals/#/cat-herding/19');
  await expect(page.locator('#book h2')).toContainText('Stages 3 & 4');
  const maps = page.locator('#book .frame-map img');
  await expect(maps).toHaveCount(2);
  for (const map of await maps.all()) {
    await expect(map).toHaveCSS('image-rendering', 'auto');
    await expect.poll(() => map.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(1000);
  }
});

for (const slug of ['cat-herding', '8bitspace', 'guild-and-greed', 'gnome-rangers']) {
  test(`${slug}: every booklet chapter fits on a phone`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' }); // jumps during a page turn are ignored
    const { pages } = await (await page.request.get(`/manuals/${slug}/manual.json`)).json();
    expect(pages.length).toBeGreaterThan(0);
    // The reader inserts a cover, a welcome page and contents before the first authored page.
    for (const [i, chapter] of pages.entries()) {
      await page.goto(`/manuals/#/${slug}/${i + 3}`);
      await expect(page.locator('#book h2').first()).toHaveText(chapter.title);
      await expect(page.locator('#book .overflowing'), chapter.title).toHaveCount(0);
    }
  });
}

test('the archive shelf card announces its status as well as showing it', async ({ page }) => {
  await page.goto('/manuals/#/');
  await expect(page.locator('#shelf')).toBeVisible();
  const link = page.locator('.shelf-item[href="#/colins-quest/0"]');
  await expect(link).toHaveCount(1);
  await expect(link).toHaveAttribute('aria-label', /Archive only.*no game on this site/i);
  await expect(link).toHaveAttribute('aria-describedby', 'shelf-note-colins-quest');
  await expect(page.locator('#shelf-note-colins-quest')).toHaveText(/Archive only/i);
});

test('leaving during a turn keeps the shelf URL and allows reopening', async ({ page }) => {
  await page.clock.install();
  await page.goto('/manuals/#/pawfall/0');
  await expect(page.locator('#book .cover')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.leaf.turning')).toBeAttached();
  await page.keyboard.press('Escape');
  await expect(page.locator('#shelf')).toBeVisible();
  await page.clock.fastForward(1000);
  await expect(page).toHaveURL(/#\/$/);
  await page.locator('.shelf-item[href="#/pawfall/0"]').click();
  await expect(page.locator('#book .cover')).toBeVisible();
  await expect(page.locator('#book .leaf')).toHaveCount(0);
});

test('Gnome Rangers: the phone link opens a real cover and turns to the guide', async ({ page }) => {
  await page.goto('/manuals/#/gnome-rangers/0');
  await expect(page.locator('#book .cover-top .sys')).toHaveText('WEB EDITION');
  const cover = page.locator('#book .cover-art img');
  await expect(cover).toHaveAttribute('src', 'gnome-rangers/art/cover.webp');
  await expect.poll(() => cover.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await page.keyboard.press('ArrowRight');
  await expect(page).toHaveURL(/#\/gnome-rangers\/1$/);
  await expect(page.locator('#book .welcome')).toBeVisible();
  await expect(page.locator('#book .welcome')).toContainText('controller');
  await expect(page.locator('#book .welcome')).not.toContainText('Game Pak');
  await page.keyboard.press('End');
  await expect(page.locator('#book .back')).toContainText('browser');
  await expect(page.locator('#book .back')).not.toContainText('8-bit hardware');
});

test('Gnome Rangers: the browser screenshot retains its proportions even when enlarged', async ({ page }) => {
  await page.goto('/manuals/#/gnome-rangers/3');
  const shot = page.locator('#book .frame-screenshot img');
  await expect(shot).toBeVisible();
  await expect.poll(() => shot.evaluate((img: HTMLImageElement) =>
    Math.abs(img.clientWidth / img.clientHeight - img.naturalWidth / img.naturalHeight),
  )).toBeLessThan(0.02);
  await shot.click();
  await expect(page.locator('#lightbox img')).toBeVisible();
  await expect(page.locator('#lightbox img')).toHaveCSS('image-rendering', 'auto');
});
