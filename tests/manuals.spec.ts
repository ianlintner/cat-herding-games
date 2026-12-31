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

test('text mode is discoverable, legible and unclipped on short landscape and portrait phones', async ({ page }) => {
  const modeBtn = page.getByRole('button', { name: 'Text mode' });
  for (const vp of [
    { width: 568, height: 320 },
    { width: 320, height: 568 },
    { width: 844, height: 390 },
    { width: 390, height: 844 },
    { width: 1280, height: 720 },
  ]) {
    await page.setViewportSize(vp);
    await page.goto('/manuals/#/gnome-rangers/4');
    await expect(modeBtn).toBeVisible();
    await expect(modeBtn).toHaveAttribute('aria-pressed', 'false');
    const barOk = await page.evaluate(() => {
      const bar = document.querySelector('.topbar')!;
      const br = bar.getBoundingClientRect();
      return [...bar.querySelectorAll('a, button, .page-label')]
        .filter((el) => getComputedStyle(el).display !== 'none' && (el as HTMLElement).offsetParent !== null)
        .every((el) => {
          const r = el.getBoundingClientRect();
          return r.left >= br.left - 1 && r.right <= br.right + 1 && r.top >= br.top - 1 && r.bottom <= br.bottom + 1;
        }) && bar.scrollWidth <= bar.clientWidth + 1;
    });
    expect(barOk, `topbar fit at ${vp.width}x${vp.height} (booklet)`).toBe(true);

    await modeBtn.click();
    await expect(modeBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page).toHaveURL(/#\/gnome-rangers\/4$/);
    await expect(page.locator('#stage')).toBeHidden();
    await expect(page.locator('#text-reader .text-page')).toBeVisible();

    const metrics = await page.evaluate(() => {
      const reader = document.querySelector('#text-reader')!;
      const paper = reader.querySelector('.text-page')!;
      const banner = paper.querySelector('.banner')!;
      const h2 = banner.querySelector('h2')!;
      const p = paper.querySelector('.b-p')!;
      const ths = [...paper.querySelectorAll('th')];
      const tds = [...paper.querySelectorAll('td')];
      const minTh = ths.length ? Math.min(...ths.map((el) => parseFloat(getComputedStyle(el).fontSize))) : 0;
      const minTd = tds.length ? Math.min(...tds.map((el) => parseFloat(getComputedStyle(el).fontSize))) : 0;
      const bar = document.querySelector('.topbar')!;
      const br = bar.getBoundingClientRect();
      const topbarClipped = [...bar.querySelectorAll('a, button, .page-label')]
        .filter((el) => getComputedStyle(el).display !== 'none' && (el as HTMLElement).offsetParent !== null)
        .some((el) => {
          const r = el.getBoundingClientRect();
          return r.left < br.left - 1 || r.right > br.right + 1 || r.top < br.top - 1 || r.bottom > br.bottom + 1;
        });
      return {
        transform: getComputedStyle(paper).transform,
        bodyPx: parseFloat(getComputedStyle(p).fontSize),
        minTh,
        minTd,
        bannerClipped: h2.getBoundingClientRect().bottom > banner.getBoundingClientRect().bottom + 1,
        readerOverflowX: reader.scrollWidth > reader.clientWidth + 1,
        docOverflowX: document.documentElement.scrollWidth > innerWidth + 1,
        topbarClipped,
        scrollable: reader.scrollHeight > reader.clientHeight,
      };
    });
    expect(metrics.transform, `no scaling transform at ${vp.width}x${vp.height}`).toBe('none');
    expect(metrics.bodyPx, `body >= 16px at ${vp.width}x${vp.height}`).toBeGreaterThanOrEqual(16);
    expect(metrics.minTh, `th >= 14px at ${vp.width}x${vp.height}`).toBeGreaterThanOrEqual(14);
    expect(metrics.minTd, `td >= 14px at ${vp.width}x${vp.height}`).toBeGreaterThanOrEqual(14);
    expect(metrics.bannerClipped, `banner not clipped at ${vp.width}x${vp.height}`).toBe(false);
    expect(metrics.readerOverflowX, `no reader x-overflow at ${vp.width}x${vp.height}`).toBe(false);
    expect(metrics.docOverflowX, `no doc x-overflow at ${vp.width}x${vp.height}`).toBe(false);
    expect(metrics.topbarClipped, `topbar not clipped at ${vp.width}x${vp.height}`).toBe(false);

    // Toggle back to booklet mode cleanly for the next iteration.
    await modeBtn.click();
    await expect(modeBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#stage')).toBeVisible();
  }
});

test('text mode supports single-page keyboard/pager navigation, rotation, TOC focus, and image zoom', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/manuals/#/gnome-rangers/4');
  const modeBtn = page.getByRole('button', { name: 'Text mode' });
  await modeBtn.click();
  await expect(page.locator('#text-reader h2')).toHaveText('Controls: Ranger');

  // ArrowRight steps by 1 page even on desktop width (no spread skip).
  await page.keyboard.press('ArrowRight');
  await expect(page).toHaveURL(/#\/gnome-rangers\/5$/);
  await expect(page.locator('#text-reader h2')).toHaveText('Controls: Cat, Camp & Menus');

  // Space scrolls the text reader rather than flipping pages.
  await page.setViewportSize({ width: 568, height: 320 });
  await page.evaluate(() => {
    const r = document.querySelector('#text-reader')!;
    r.scrollTop = 0;
  });
  await page.locator('#text-reader').focus();
  await page.keyboard.press('Space');
  await expect(page).toHaveURL(/#\/gnome-rangers\/5$/);
  await expect.poll(() => page.evaluate(() => document.querySelector('#text-reader')!.scrollTop)).toBeGreaterThan(0);

  // Rotating between landscape and portrait keeps the exact page index.
  await page.setViewportSize({ width: 320, height: 568 });
  await page.waitForTimeout(200);
  await expect(page).toHaveURL(/#\/gnome-rangers\/5$/);
  await expect(modeBtn).toHaveAttribute('aria-pressed', 'true');

  // Keyboard image zoom opens lightbox and Escape returns focus to the zoom trigger.
  const zoomBtn = page.locator('#text-reader [data-zoom-btn]').first();
  await zoomBtn.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#lightbox')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#lightbox')).toBeHidden();
  await expect(zoomBtn).toBeFocused();

  // Footer pager navigates to Contents and focuses the heading; boundary buttons disable at Cover/Back.
  await page.locator('#text-reader .tp-toc').click();
  await expect(page).toHaveURL(/#\/gnome-rangers\/2$/);
  await expect(page.locator('#text-reader h2')).toHaveText('CONTENTS');
  await expect(page.locator('#text-reader h2')).toBeFocused();

  await page.locator('#text-reader .toc a[data-goto="3"]').click();
  await expect(page).toHaveURL(/#\/gnome-rangers\/3$/);
  await expect(page.locator('#text-reader h2')).toHaveText('Small Ranger, Big Trouble');
  await expect(page.locator('#text-reader h2')).toBeFocused();

  // Back to desktop width to verify topbar First/Last buttons and boundary disabled states.
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.locator('[data-act="first"]').click();
  await expect(page).toHaveURL(/#\/gnome-rangers\/0$/);
  await expect(page.locator('#text-reader .tp-prev')).toBeDisabled();
  await expect(page.locator('[data-act="prev"]')).toBeDisabled();

  await page.locator('[data-act="last"]').click();
  await expect(page).toHaveURL(/#\/gnome-rangers\/15$/);
  await expect(page.locator('#text-reader .tp-next')).toBeDisabled();
  await expect(page.locator('[data-act="next"]')).toBeDisabled();

  // Switching back to booklet preserves the URL/book and shows #book again.
  await modeBtn.click();
  await expect(page.locator('#stage')).toBeVisible();
  await expect(page.locator('#book .back')).toBeVisible();
});

test('text mode renders multi-column tables, grids, controller diagrams, and maps without overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/manuals/#/pawfall/11');
  await page.getByRole('button', { name: 'Text mode' }).click();
  const cases = [
    { hash: '#/pawfall/11', heading: 'Scoring Table', sel: '.b-table' },
    { hash: '#/guild-and-greed/6', heading: 'Buttons by Screen', sel: '.b-table' },
    { hash: '#/cat-herding/19', heading: 'Stages 3 & 4', sel: '.frame-map img' },
    { hash: '#/void-relic/6', heading: 'Heroes & Dread', sel: '.b-grid' },
    { hash: '#/cat-herding/5', heading: 'Controls', sel: '.b-controller' },
  ];
  for (const c of cases) {
    await page.goto(`/manuals/${c.hash}`);
    await expect(page.locator('#text-reader h2')).toHaveText(c.heading);
    await expect(page.locator(`#text-reader ${c.sel}`).first()).toBeVisible();
    const ok = await page.evaluate(() => {
      const r = document.querySelector('#text-reader')!;
      const ths = [...r.querySelectorAll('th')];
      const tds = [...r.querySelectorAll('td')];
      const minTable = [...ths, ...tds].length
        ? Math.min(...[...ths, ...tds].map((el) => parseFloat(getComputedStyle(el).fontSize)))
        : 14;
      return {
        overflowX: r.scrollWidth > r.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth + 1,
        minTable,
      };
    });
    expect(ok.overflowX, `no x-overflow on ${c.hash}`).toBe(false);
    expect(ok.minTable, `table font >= 14px on ${c.hash}`).toBeGreaterThanOrEqual(14);
  }
});

test('a delayed deep link survives resizes and a finished flip from the previous manual', async ({ page }) => {
  // Pawfall's response is slow; the previously displayed manual must not
  // publish its own bookmark over the requested deep link while it loads.
  let pawfallDelay = 700;
  await page.route('**/pawfall/manual.json', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, pawfallDelay));
    await route.continue();
  });
  await page.setViewportSize({ width: 1440, height: 880 });
  await page.goto('/manuals/#/gnome-rangers/5');
  await expect(page.locator('#book h2').first()).toHaveText('Controls: Cat, Camp & Menus');

  // Start a resize sweep while Pawfall is loading; the gnome-rangers redraw
  // would previously write #/gnome-rangers/5 back over #/pawfall/11.
  await page.goto('/manuals/#/pawfall/11');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(250); // resize debounce fires inside Pawfall's delay
  await expect(page).toHaveURL(/#\/pawfall\/11$/);
  await expect(page.locator('#book h2').first()).toHaveText('Scoring Table');

  // Same in Text mode.
  await page.getByRole('button', { name: 'Text mode' }).click();
  await page.setViewportSize({ width: 568, height: 320 });
  await page.goto('/manuals/#/pawfall/7');
  await page.waitForTimeout(250);
  await expect(page).toHaveURL(/#\/pawfall\/7$/);
  await expect(page.locator('#text-reader h2')).toContainText('The Pieces');

  // A booklet flip accepted in gnome-rangers that finishes while Pawfall is
  // loading: the flip timer previously drew gnome-rangers and rewrote the hash.
  await page.getByRole('button', { name: 'Text mode' }).click();
  await expect(page.locator('#stage')).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 880 });
  await page.goto('/manuals/#/gnome-rangers/4');
  await expect(page.locator('#book .slot-right h2')).toHaveText('Controls: Ranger');
  await page.keyboard.press('ArrowRight'); // booklets flip in spread mode
  await page.goto('/manuals/#/pawfall/11');
  await expect(page).toHaveURL(/#\/pawfall\/11$/);
  await expect(page.locator('#book h2').first()).toHaveText('Scoring Table');
});

test('switching to Text during a flip commits the accepted turn', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 880 });
  await page.goto('/manuals/#/gnome-rangers/4');
  await expect(page.locator('#book .slot-right h2')).toHaveText('Controls: Ranger');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.leaf.turning')).toBeAttached();
  await page.getByRole('button', { name: 'Text mode' }).click();
  // Spread step from page 4 goes to page 5 (the next spread's left page);
  // the pending flip must land there instead of dropping back to page 4.
  await expect(page).toHaveURL(/#\/gnome-rangers\/5$/);
  await expect(page.locator('#text-reader h2')).toHaveText('Controls: Cat, Camp & Menus');
  await expect(page.locator('#book .leaf')).toHaveCount(0);
});

test('the enlarged image can be panned by keyboard and Tab reaches its scroll regions', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/manuals/#/cat-herding/19');
  await expect(page.locator('#book h2').first()).toHaveText('Stages 3 & 4');
  await page.locator('#book .frame-map img').first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Zoom image' }).click();
  await expect(page.locator('#lightbox img')).toHaveClass(/zoomed/);
  const scroll = page.locator('.lb-scroll');
  const dims = await scroll.evaluate((el) => ({
    w: el.scrollWidth > el.clientWidth + 1,
    h: el.scrollHeight > el.clientHeight + 1,
  }));
  expect(dims.w, 'zoomed stage map overflows horizontally').toBe(true);
  expect(dims.h, 'zoomed stage map overflows vertically').toBe(true);
  await scroll.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => scroll.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  const afterArrow = await scroll.evaluate((el) => el.scrollTop);
  await page.keyboard.press('PageDown');
  // Already at the bottom: PageDown must hold the maximum offset, not reset.
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBe(afterArrow);
  await page.keyboard.press('Home');
  await expect.poll(() => scroll.evaluate((el) => el.scrollLeft + el.scrollTop)).toBe(0);
  await page.keyboard.press('End');
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop > 0 && el.scrollLeft > 0)).toBe(true);

  // Tab cycles Close -> Zoom -> scroll region -> caption -> Close.
  await dialog.getByRole('button', { name: 'Close' }).focus();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Zoom image' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(scroll).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('#lb-caption')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused();
});

test('page jumps and rotation keep a visible focus target in both modes', async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 });
  await page.goto('/manuals/#/gnome-rangers/1');
  const mode = page.getByRole('button', { name: 'Text mode' });
  await mode.click();
  await expect(page.locator('#text-reader h2')).toHaveText('WELCOME');
  await page.locator('#text-reader .tp-prev').click();
  await expect(page).toHaveURL(/#\/gnome-rangers\/0$/);
  // The focused heading must be inside the reader's visible area.
  const headingVisible = await page.evaluate(() => {
    const heading = document.querySelector('#text-reader h1, #text-reader h2')! as HTMLElement;
    const reader = document.querySelector('#text-reader')!;
    const hr = heading.getBoundingClientRect();
    const rr = reader.getBoundingClientRect();
    return hr.bottom <= rr.bottom + 1 && hr.top >= rr.top - 1 && document.activeElement === heading;
  });
  expect(headingVisible).toBe(true);

  // Focus the Last button on desktop, then rotate into the breakpoint that
  // hides First/Last: focus must land on a visible control, not <body>.
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.locator('[data-act="last"]').focus();
  await page.setViewportSize({ width: 320, height: 568 });
  await page.waitForFunction(() => {
    const el = document.activeElement as HTMLElement;
    return el !== document.body && el.getBoundingClientRect().width > 0 && getComputedStyle(el).display !== 'none';
  });

  // A focused booklet Contents link survives a rotation that rebuilds the
  // spread.
  await mode.click();
  await expect(page.locator('#stage')).toBeVisible();
  await page.goto('/manuals/#/gnome-rangers/2');
  await expect(page.locator('#book .toc')).toBeVisible();
  const link = page.locator('#book .toc a[data-goto="4"]').first();
  await link.focus();
  await page.setViewportSize({ width: 1440, height: 880 });
  await page.waitForTimeout(300);
  await expect(page.locator('#book .toc a[data-goto="4"]').first()).toBeFocused();
});

test('table wrappers do not absorb horizontal overflow at 461px', async ({ page }) => {
  await page.setViewportSize({ width: 461, height: 568 });
  await page.goto('/manuals/#/pawfall/11');
  await page.getByRole('button', { name: 'Text mode' }).click();
  await expect(page.locator('#text-reader h2')).toHaveText('Scoring Table');
  const overflow = await page.evaluate(() => ({
    wrapper: [...document.querySelectorAll('#text-reader .table-wrap')].map((el) => ({
      scroll: el.scrollWidth,
      client: el.clientWidth,
    })),
    reader: document.querySelector('#text-reader')!.scrollWidth > document.querySelector('#text-reader')!.clientWidth + 1,
    doc: document.documentElement.scrollWidth > innerWidth + 1,
  }));
  expect(overflow.reader, 'no reader x-overflow at 461px').toBe(false);
  expect(overflow.doc, 'no doc x-overflow at 461px').toBe(false);
  expect(overflow.wrapper.length).toBeGreaterThan(0);
  for (const w of overflow.wrapper) {
    expect(w.scroll, `table wrapper internal overflow ${w.scroll} > ${w.client}`).toBeLessThanOrEqual(w.client + 1);
  }
});

test('right-hand pages survive switching modes, resizing and following links in the same manual', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 880 });
  await page.goto('/manuals/#/gnome-rangers/4');
  const mode = page.getByRole('button', { name: 'Text mode' });
  await expect(page.locator('#book h2').last()).toHaveText('Controls: Ranger');
  await expect(page).toHaveURL(/#\/gnome-rangers\/4$/);
  for (let i = 0; i < 2; i++) {
    await mode.click();
    await expect(page.locator('#text-reader h2')).toHaveText('Controls: Ranger');
    await mode.click();
    await expect(page).toHaveURL(/#\/gnome-rangers\/4$/);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#book.single h2')).toHaveText('Controls: Ranger');
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(page.locator('#book .slot')).toHaveCount(2);
  await page.goto('/manuals/#/gnome-rangers/2');
  await expect(page.locator('#book .toc')).toBeVisible();
  await mode.click();
  await expect(page.locator('#text-reader h2')).toHaveText('CONTENTS');
});

test('Space activates the focused mode control and enlarged art keeps keyboard focus inside', async ({ page }) => {
  await page.goto('/manuals/#/gnome-rangers/5');
  const mode = page.getByRole('button', { name: 'Text mode' });
  await mode.press('Space');
  await expect(mode).toHaveAttribute('aria-pressed', 'true');
  const opener = page.locator('#text-reader [data-zoom-btn]').first();
  await opener.press('Enter');
  const dialog = page.getByRole('dialog');
  const close = dialog.getByRole('button', { name: 'Close' });
  await expect(close).toBeFocused();
  await page.keyboard.press('Tab');
  const zoom = dialog.getByRole('button', { name: 'Zoom image' });
  await expect(zoom).toBeFocused();
  await page.keyboard.press('Space');
  await expect(zoom).toHaveAttribute('aria-pressed', 'true');
  // The Tab ring now includes the scrollable image and caption.
  await page.keyboard.press('Tab');
  await expect(page.locator('.lb-scroll')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('#lb-caption')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('#lb-caption')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('.lb-scroll')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(zoom).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
});

test.describe('compact touch reader', () => {
  test.use({ hasTouch: true });
  test('page buttons remain finger-sized and the shelf stays reachable without a keyboard', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/manuals/#/gnome-rangers/4');
    const mode = page.getByRole('button', { name: 'Text mode' });
    await expect(mode).toBeVisible();
    for (const width of [320, 375, 421, 568, 640, 641, 720, 844]) {
      await page.setViewportSize({ width, height: width < 420 ? 568 : 360 });
      for (const text of [true, false]) {
        await mode.tap();
        await expect(mode).toHaveAttribute('aria-pressed', String(text));
        const dims = await page.locator('.book-controls .btn:visible').evaluateAll(buttons =>
          buttons.map(b => b.getBoundingClientRect()).map(r => [r.width, r.height, r.right]));
        for (const [w, h, right] of dims) {
          expect(Math.min(w, h), `target at ${width}px`).toBeGreaterThanOrEqual(44);
          expect(right).toBeLessThanOrEqual(width);
        }
        await expect(page.locator('.shelf-link')).toBeInViewport();
      }
    }
    await mode.tap();
    await page.locator('[data-act="next"]').tap();
    await expect(page).toHaveURL(/#\/gnome-rangers\/5$/);
    await page.locator('.shelf-link').tap();
    await expect(page.locator('#shelf')).toBeVisible();
  });
});

test('rapid reader turns coalesce history writes without losing the last page or leaving the shelf', async ({ page }) => {
  await page.goto('/manuals/#/gnome-rangers/4');
  await page.getByRole('button', { name: 'Text mode' }).click();
  const writes = await page.evaluate(() => {
    const original = history.replaceState.bind(history);
    let count = 0;
    history.replaceState = (...args) => { count++; original(...args); };
    try {
      for (let i = 0; i < 120; i++) {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: i % 2 ? 'ArrowLeft' : 'ArrowRight' }));
      }
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    } finally {
      history.replaceState = original;
    }
    return count;
  });
  expect(writes).toBeLessThan(20);
  await expect(page).toHaveURL(/#\/gnome-rangers\/5$/);
  await expect(page.locator('#text-reader h2')).toContainText('Cat, Camp');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  await expect(page.locator('#shelf')).toBeVisible();
  await page.waitForTimeout(250); // let any queued bookmark fire
  await expect(page).toHaveURL(/#\/$/);
});

test('phone table labels contrast with the tinted paper in text mode', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/manuals/#/pawfall/11');
  await page.getByRole('button', { name: 'Text mode' }).click();
  const label = page.locator('#text-reader td[data-label]:first-child').first();
  await expect(label).toBeVisible();
  const contrast = await label.evaluate(td => {
    // Sample the browser's actual colors, including CSS color-mix() on themed paper.
    const ctx = document.createElement('canvas').getContext('2d')!;
    function luminance(color: string) {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, byte => {
        const c = byte / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return r * 0.2126 + g * 0.7152 + b * 0.0722;
    }
    const paper = luminance(getComputedStyle(td).backgroundColor);
    const ink = luminance(getComputedStyle(td, '::before').color);
    return (paper + 0.05) / (ink + 0.05);
  });
  expect(contrast).toBeGreaterThanOrEqual(4.5);
});

for (const action of ['resize', 'finish a turn']) {
  test(`a pending deep link wins over a redraw to ${action}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/manuals/#/gnome-rangers/4');
    const text = page.getByRole('button', { name: 'Text mode' });
    await expect(text).toBeVisible();
    if (action === 'resize') await text.click();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/pawfall/manual.json', async route => {
      await gate;
      await route.continue();
    });
    try {
      const pending = page.waitForRequest('**/pawfall/manual.json');
      const turning = await page.evaluate(flip => {
        if (flip) document.querySelector<HTMLButtonElement>('[data-act=next]')!.click();
        location.hash = '#/pawfall/11';
        return !!document.querySelector('.leaf.turning');
      }, action !== 'resize');
      expect(turning).toBe(action !== 'resize');
      await pending;
      if (action === 'resize') {
        await page.setViewportSize({ width: 568, height: 320 });
        await page.waitForTimeout(350); // outlast both resize debounce and coalesced bookmark
      } else {
        await expect(page.locator('.leaf')).toHaveCount(0);
      }
      expect(new URL(page.url()).hash).toBe('#/pawfall/11');
    } finally {
      release();
    }
    await expect(page.locator('#reader h2').first()).toHaveText('Scoring Table');
    await expect(page).toHaveURL(/#\/pawfall\/11$/);
  });
}

test('a failed load cannot replace a newer link while its manual is still loading', async ({ page }) => {
  await page.goto('/manuals/#/gnome-rangers/4');
  await page.locator('[data-act=text-mode]').click();
  const hold = (pattern: string) => {
    let release!: () => void;
    const ready = new Promise<void>(resolve => { release = resolve; });
    const arrived = page.waitForRequest(pattern);
    return { ready, arrived, release };
  };
  const first = hold('**/void-relic/manual.json');
  const last = hold('**/pawfall/manual.json');
  await page.route('**/void-relic/manual.json', async route => {
    await first.ready;
    await route.abort(); // an older failed load must not cancel the current one
  });
  await page.route('**/pawfall/manual.json', async route => {
    await last.ready;
    await route.continue();
  });
  try {
    await page.evaluate(() => { location.hash = '#/void-relic/2'; });
    await first.arrived;
    await page.evaluate(() => { location.hash = '#/pawfall/11'; });
    await last.arrived;
    const failure = page.waitForEvent('requestfailed', req => req.url().endsWith('/void-relic/manual.json'));
    first.release();
    await failure;
    await page.setViewportSize({ width: 568, height: 320 });
    await page.waitForTimeout(350); // resize and any queued bookmark write have both run
    expect(new URL(page.url()).hash).toBe('#/pawfall/11');
  } finally {
    first.release();
    last.release();
  }
  await expect(page.locator('#text-reader h2')).toHaveText('Scoring Table');
});

test('resize keeps the booklet Contents link and moves focus off hidden navigation', async ({ page }) => {
  const wide = { width: 1200, height: 784 };
  const slim = { width: 390, height: 844 };
  await page.setViewportSize(wide);
  await page.goto('/manuals/#/gnome-rangers/2');
  const link = page.locator('#book .toc a[data-goto="3"]');
  await link.focus();
  await page.setViewportSize(slim);
  await expect(page.locator('#book.single')).toBeVisible();
  await expect(link).toBeFocused();
  await expect(link).toBeInViewport();
  for (const control of ['last', 'first']) {
    await page.setViewportSize(wide);
    if (control === 'first') await page.locator('[data-act=text-mode]').click();
    const button = page.locator(`[data-act=${control}]`);
    await expect(button).toBeVisible();
    await button.focus();
    await page.setViewportSize(slim);
    await expect(button).toBeHidden();
    await expect(page.locator('.book-controls button:focus:enabled')).toBeVisible();
    await expect(page).toHaveURL(/#\/gnome-rangers\/2$/);
  }
});

test('a long caption scrolls independently of the enlarged map', async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 });
  await page.goto('/manuals/#/cat-herding/19');
  await page.locator('[data-act=text-mode]').click();
  const button = page.locator('#text-reader [data-zoom-btn]').first();
  await button.locator('img').evaluate(img => { img.dataset.zoom = 'A long map legend. '.repeat(80); });
  await button.press('Enter');
  const caption = page.locator('.lb-caption');
  const zoom = page.locator('.lb-zoom');
  await expect(page.locator('.lb-close')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(caption).toBeFocused();
  await page.keyboard.press('PageDown');
  await expect.poll(() => caption.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  expect(await page.locator('.lb-scroll').evaluate(el => el.scrollTop)).toBe(0);
  const viewer = page.locator('.lb-scroll');
  await page.keyboard.press('Shift+Tab');
  await expect(viewer).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(zoom).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(viewer).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(caption).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('.lb-close')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(button).toBeFocused();
});

test('keyboard page jumps reveal the cover heading below the art in short landscape', async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 });
  await page.goto('/manuals/#/gnome-rangers/1');
  await page.locator('[data-act=text-mode]').click();
  for (const control of ['.tp-prev', '[data-act=prev]']) {
    await page.locator(control).press('Enter');
    const heading = page.locator('#text-reader h1');
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport({ ratio: 0.95 });
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#text-reader h2')).toHaveText('WELCOME');
  }
});

test('keyboard pans both axes of the enlarged map and does not turn the page', async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 });
  await page.goto('/manuals/#/cat-herding/19');
  await page.locator('[data-act=text-mode]').click();
  const opener = page.locator('#text-reader [data-zoom-btn]').first();
  await opener.press('Enter');
  const viewer = page.locator('.lb-scroll');
  const position = () => viewer.evaluate(el => [el.scrollLeft, el.scrollTop]);
  await page.locator('.lb-zoom').press('Space');
  await expect.poll(() => viewer.evaluate(el => el.scrollWidth > el.clientWidth && el.scrollHeight > el.clientHeight)).toBe(true);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await expect.poll(async () => Math.min(...await position())).toBeGreaterThan(0);
  const [, top] = await position();
  await page.keyboard.press('PageDown');
  await expect.poll(async () => (await position())[1]).toBeGreaterThan(top);
  await page.keyboard.press('End');
  await expect.poll(() => viewer.evaluate(el => Math.max(el.scrollWidth - el.clientWidth - el.scrollLeft,
    el.scrollHeight - el.clientHeight - el.scrollTop))).toBeLessThanOrEqual(1);
  await page.keyboard.press('Home');
  await expect.poll(position).toEqual([0, 0]);
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/#\/cat-herding\/19$/);
  await expect(opener).toBeFocused();
  await expect(opener).toBeInViewport();
});

test('the inner scoring table fits through the stacked-card breakpoint', async ({ page }) => {
  await page.goto('/manuals/#/pawfall/11');
  await page.locator('[data-act=text-mode]').click();
  await expect(page.locator('#text-reader .b-table').first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const width of [390, 460, 461, 464, 470, 480, 510, 511, 540, 568]) {
    await page.setViewportSize({ width, height: 568 });
    const overflow = await page.locator('#text-reader .table-wrap').evaluateAll(nodes =>
      Math.max(...nodes.map(el => el.scrollWidth - el.clientWidth)));
    expect(overflow, `internal table overflow at ${width}px`).toBeLessThanOrEqual(1);
  }
});

test('a keyboard jump keeps focus when a Contents link leaves the booklet', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 880 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const toc = page.locator('[data-act=toc]');
  for (const key of ['Enter', 'ArrowRight']) {
    await page.goto('/manuals/#/gnome-rangers/2');
    await expect(page.locator('#book .leaf')).toHaveCount(0);
    const link = page.locator('#book .toc a[data-goto="4"]');
    await link.press(key);
    await expect(page).toHaveURL(key === 'Enter' ? /\/4$/ : /\/3$/);
    await expect(toc).toBeFocused();
    await expect(toc).toBeInViewport();
    await toc.press('Enter');
    await expect(page).toHaveURL(/\/2$/);
  }
});

test('hidden First and Last restore the corresponding step without stealing a newer focus', async ({ page }) => {
  const wide = { width: 1440, height: 880 };
  const slim = { width: 320, height: 568 };
  await page.setViewportSize(wide);
  await page.goto('/manuals/#/gnome-rangers/2');
  for (const text of [false, true]) {
    if (text) await page.locator('[data-act=text-mode]').press('Enter');
    for (const [act, step] of [['first', 'prev'], ['last', 'next']]) {
      await page.setViewportSize(wide);
      const control = page.locator(`[data-act=${act}]`);
      await expect(control).toBeVisible();
      await control.focus();
      await page.setViewportSize(slim);
      await expect(control).toBeHidden();
      await expect(page.locator(`[data-act=${step}]`)).toBeFocused();
      await expect(page.locator(`[data-act=${step}]`)).toBeInViewport();
      await expect(page).toHaveURL(/#\/gnome-rangers\/2$/);
    }
    await page.setViewportSize(wide);
    await page.locator('[data-act=last]').focus();
    await page.setViewportSize(slim);
    const toc = page.locator('[data-act=toc]');
    await toc.focus();
    await page.waitForTimeout(300); // the resize debounce must not override the new target
    await expect(toc).toBeFocused();
  }
});

test('returning to the shelf and reopening the booklet both keep keyboard focus', async ({ page }) => {
  await page.goto('/manuals/#/');
  const manual = page.locator('.shelf-item[href="#/gnome-rangers/0"]');
  await manual.press('Enter');
  await expect(page.locator('#book .cover')).toBeVisible();
  const next = page.locator('[data-act=next]');
  await expect(next).toBeFocused();
  await next.press('Escape');
  await expect(manual).toBeFocused();
  await expect(manual).toBeInViewport();
  await manual.press('Enter');
  await expect(next).toBeFocused();
});
