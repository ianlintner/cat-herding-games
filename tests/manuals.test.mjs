import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const MANUALS = join(ROOT, 'site/manuals');
const library = JSON.parse(readFileSync(join(MANUALS, 'manuals.json'), 'utf8'));

/** Collect every local asset path a manual.json can reference. */
function references(m, slug) {
  const out = new Set([`art/${m.cover?.art || 'cover'}.webp`]);
  if (m.cover?.fallback) out.add(m.cover.fallback);
  const walk = (o) => {
    if (Array.isArray(o)) return o.forEach(walk);
    if (!o || typeof o !== 'object') return;
    if (typeof o.src === 'string') out.add(o.src);
    if (o.kind === 'art') out.add(`art/${o.id}.webp`);
    if (typeof o.art === 'string') out.add(`art/${o.art}.webp`);
    if (typeof o.img === 'string') out.add(o.img);
    Object.values(o).forEach(walk);
  };
  walk(m.pages);
  return [...out]
    .filter((p) => !/^(https?:|\/)/.test(p))
    .map((p) => join(MANUALS, slug, p));
}

test('manuals.json resolves to real, unique booklets', () => {
  const slugs = library.manuals.map((m) => m.slug);
  assert.ok(slugs.length > 0, 'library is not empty');
  assert.deepEqual(new Set(slugs).size, slugs.length, 'slugs are unique');
  for (const slug of slugs) {
    assert.match(slug, /^[a-z0-9-]+$/, `${slug}: URL-safe slug`);
    assert.ok(existsSync(join(MANUALS, slug, 'manual.json')), `${slug}: manual.json exists`);
  }
});

test('every manual.json parses and its asset references exist', () => {
  for (const { slug } of library.manuals) {
    const m = JSON.parse(readFileSync(join(MANUALS, slug, 'manual.json'), 'utf8'));
    assert.equal(m.slug, slug, `${slug}: internal slug matches library`);
    assert.ok(m.title, `${slug}: title`);
    assert.ok(Array.isArray(m.pages) && m.pages.length > 0, `${slug}: has pages`);
    for (const page of m.pages) {
      assert.ok(page.title && Array.isArray(page.blocks), `${slug}: page shape`);
      for (const b of page.blocks) {
        if (b.kind === 'grid' && b.cols !== undefined) {
          assert.ok(Number.isInteger(Number(b.cols)), `${slug}: grid cols is numeric`);
        }
      }
    }
    for (const file of references(m, slug)) {
      assert.ok(existsSync(file), `${slug}: missing asset ${relative(MANUALS, file)}`);
    }
  }
});

test('Cat Herding and PAWFALL manuals agree with the committed ROM behaviour', () => {
  const cat = JSON.parse(readFileSync(join(MANUALS, 'cat-herding/manual.json'), 'utf8'));
  const paw = JSON.parse(readFileSync(join(MANUALS, 'pawfall/manual.json'), 'utf8'));
  // Every block text a reader can see, so the checks do not depend on JSON escaping.
  const texts = (m, pred) =>
    m.pages
      .filter(pred || (() => true))
      .flatMap((p) => p.blocks)
      .flatMap((b) => [
        typeof b.text === 'string' ? b.text : '',
        typeof b.caption === 'string' ? b.caption : '',
        ...(Array.isArray(b.items) ? b.items.map((i) => (typeof i === 'string' ? i : i.text || '')) : []),
        ...(b.kind === 'controller' ? Object.values(b.buttons || {}) : []),
        ...(b.kind === 'table' ? b.rows.flat() : []),
      ])
      .join('\n');

  // Labels the manual prints must be in the manual; where a pinned ROM is in
  // tree its text bank must also carry the single-spaced label.
  const catRom = existsSync(join(ROOT, 'games/cat-herding/catherding.nes'))
    ? readFileSync(join(ROOT, 'games/cat-herding/catherding.nes'), 'latin1')
    : null;
  const catAll = texts(cat);
  for (const label of [
    'A JUMP  B POUNCE-YARN',
    'PRESS START TO SKIP',
    'STAGE 1  THE PARK',
    'STAGE 3  ROOFTOP RUN',
    'STAGE 4  LAKESIDE',
    'STAGE 5  FOUNDRY',
    'STAGE 6  MINE SHAFT',
    'NEXT: THE ALLEY',
    'NEXT: MINE SHAFT',
    'ALL 6 STAGES CLEAR',
    'YOU WIN!',
    'NEW BEST!',
  ]) {
    if (catRom) assert.ok(catRom.includes(label), `catherding.nes: label "${label}"`);
    assert.ok(catAll.includes(label), `cat-herding manual: label "${label}"`);
  }
  // The manual quotes the stage cards: the park title verbatim and every stage name.
  assert.match(catAll, /STAGE 1 {2}THE PARK/);
  for (const name of ['THE PARK', 'THE ALLEY', 'ROOFTOP RUN', 'LAKESIDE', 'FOUNDRY', 'MINE SHAFT']) {
    assert.ok(catAll.includes(name), `cat-herding manual: stage name "${name}"`);
  }
  assert.match(catAll, /\*\*ALL 6 STAGES CLEAR\*\*/);
  assert.match(catAll, /\*\*YOU WIN!\*\*/);

  // Controls: START pauses/resumes, SELECT toggles music.
  assert.match(texts(cat, (p) => p.title === 'Controls'), /pause \/ resume during play/);
  assert.match(texts(cat, (p) => p.title === 'Controls'), /Toggle background music ON \/ OFF/);
  assert.doesNotMatch(texts(cat), /Unused during gameplay/);

  // B pounces without yarn and throws with it; DOWN + B always pounces.
  const { buttons } = cat.pages.find((p) => p.title === 'Controls').blocks.find((b) => b.kind === 'controller');
  assert.match(buttons.b, /^Pounce \(Keyboard: Z\)\..*Yarn Ball.*throws yarn instead/);
  assert.match(buttons.dpad, /DOWN: Hold it and press B to pounce even with yarn in hand/);
  const pounce = texts(cat, (p) => p.title === 'The Pounce');
  assert.match(pounce, /without yarn.*hold \*\*DOWN\*\* and press \*\*B\*\*/);
  assert.match(pounce, /lose no heart, and you score \*\*\+10\*\*—a stomp or a ball of yarn scores nothing/);
  assert.match(pounce, /Once per jump/);
  assert.match(texts(cat, (p) => p.title === 'Enemies (1/2)'), /\*\*Stomp\*\* from above, a \*\*Pounce\*\* or a thrown \*\*Yarn Ball\*\*/);
  const { legendNote: catNote } = JSON.parse(readFileSync(join(ROOT, 'games/cat-herding/player.json'), 'utf8'));
  assert.match(catNote, /B pounces.*yarn.*throws.*Down and B.*pounce/);
  // Every stage has one wall that no jump clears, and the best score does not outlive the page.
  assert.match(catAll, /every stage has one wall you must climb/);
  assert.match(catAll, /\*\*BEST\*\*.*battery; on this site it lasts until you reload the page/);
  assert.equal(readFileSync(join(ROOT, 'games/cat-herding/catherding.nes'))[6] & 0x02, 0x02, 'Cat Herding keeps BEST on a battery');
  // Measured on the cartridge: a stomp bounces 9 pixels at most, a turkey hops 8, a tap lifts 14.
  assert.doesNotMatch(catAll, /halfway back into the air|dash under|short hops|springs straight up/i);
  // Colours and things of older graphics.
  assert.doesNotMatch(catAll, /blue (bridge|awnings|one-way)|A JUMP {3}B YARN/i);

  // Health rules: both respawn paths and the last-heart case must be stated,
  // not collapsed into one absolute sentence.
  const health = texts(cat, (p) => p.title === 'Health, Lives & Hazards');
  assert.match(health, /Before it[^.]*restart the stage from its beginning[^.]*score kept/i);
  assert.match(health, /After it[^.]*resume at the checkpoint[^.]*score rolls back/i);
  assert.match(health, /last heart[^.]*lose a life/i);
  assert.doesNotMatch(health, /not a life\. You keep playing/);
  assert.doesNotMatch(health, /not the stage start/);
  const finishing = texts(cat, (p) => p.title === 'Finishing the Herd');
  assert.match(finishing, /before the stage checkpoint restarts the stage[^.]*score kept/i);
  assert.match(finishing, /after it you resume at the checkpoint/i);
  assert.match(finishing, /last heart costs a life/i);

  // Yarn is cleared by contact, stage entry and respawn.
  assert.match(texts(cat), /Enemy contact, stage entry and respawning all clear it/);
  assert.doesNotMatch(texts(cat), /Only taking enemy contact damage makes you drop it/);

  // PAWFALL: SRAM persistence vs hub player, HUD label quirk, NEXT size, Celebrate.
  assert.match(texts(paw), /cartridge SRAM/);
  assert.match(texts(paw), /does not keep that SRAM/);
  assert.match(texts(paw), /4×2 preview/);
  assert.match(texts(paw), /shows \*\*SOUND ON\*\* or \*\*SOUND OFF\*\*/);
  assert.match(texts(paw), /\*\*B\*\* from 1,000, \*\*A\*\* from 4,000 and \*\*S\*\* from 10,000/);
  assert.doesNotMatch(texts(paw), /unreliable|stale|listen rather|no separate on-screen return prompt/);
  assert.match(texts(paw, (p) => p.title === 'Controls'), /label at the bottom right shows SOUND ON or SOUND OFF/);
  assert.match(texts(paw), /18 frames\*\* \(~0\.3 seconds\), then the cat mascot cheers/);
  assert.match(texts(paw), /also triggers \*\*Celebrate\*\* when it raises your level/);
  assert.doesNotMatch(texts(paw), /no battery-backed save/);
  const romHeader = readFileSync(join(ROOT, 'games/pawfall/pawfall.nes'));
  assert.equal(romHeader[6] & 0x02, 0x02, 'PAWFALL ROM header has battery-backed SRAM');
});

test('no ROMs, Lua scratch scripts or .work directories ship under the web root', () => {
  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const path = join(dir, e.name);
      assert.notEqual(e.name, '.work', `scratch path under site/: ${relative(ROOT, path)}`);
      if (e.isDirectory()) return walk(path);
      return [path];
    });
  for (const file of walk(join(ROOT, 'site'))) {
    assert.ok(!file.endsWith('.nes'), `ROM must not be under site/: ${relative(ROOT, file)}`);
    assert.ok(!file.endsWith('.lua'), `scratch script must not be under site/: ${relative(ROOT, file)}`);
  }
});

test('viewer has no inline JavaScript sinks built from JSON', () => {
  const js = readFileSync(join(MANUALS, 'assets/manual.js'), 'utf8');
  assert.ok(!js.includes("this.src='${"), 'cover fallback must not build JS from JSON');
  assert.ok(js.includes('data-fallback='), 'cover fallback uses a data attribute');
  assert.ok(js.includes('library.some'), 'route slug is whitelisted against the library');
});

test('on-screen labels printed in the 8bitspace and Guild & Greed manuals exist in the shipped ROMs', () => {
  const load = (slug) => ({
    text: readFileSync(join(MANUALS, slug, 'manual.json'), 'utf8'),
    rom: readFileSync(join(ROOT, `games/${slug}/${slug}.nes`), 'latin1'),
  });
  const check = (slug, { text, rom }, labels) => {
    for (const label of labels) {
      assert.ok(text.includes(label), `${slug}: manual no longer explains "${label}"`);
      assert.ok(rom.includes(label), `${slug}: manual names "${label}", which the ROM does not contain`);
    }
  };

  // Every symbol in the manual's map table must be a label on the game's own KEY.
  const space = load('8bitspace');
  const key = JSON.parse(space.text)
    .pages.flatMap((p) => p.blocks)
    .find((b) => b.kind === 'table' && b.head[0] === 'On the KEY');
  assert.ok(key, '8bitspace: sector map table is present');
  const mapLabels = key.rows.flatMap(([cell]) => cell.split(' / '));
  assert.equal(new Set(mapLabels).size, 12, '8bitspace: all 12 KEY entries are listed once');
  check('8bitspace', space, [...mapLabels, 'SFX', 'MUSIC', 'RETRIEVE', 'ANSWER', 'HUNT', 'COMPARE', 'PATCH UP', 'BOTTOM AIRLOCK']);

  // Things earlier builds had and these ROMs do not.
  assert.doesNotMatch(space.text, /Sector 62|8x8|SaveData|all four choices|blank until your first launch/i);

  // Guild & Greed writes its screens with tile numbers, not ASCII: 192 + the letter's place in its font.
  const GUILD_FONT = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789:-/[] .!?+%$>^_&=()',";
  const guild = load('guild-and-greed');
  const onScreen = (line) => guild.rom.includes(String.fromCharCode(...[...line].map((c) => 192 + GUILD_FONT.indexOf(c))));
  for (const label of ['TODAY', 'DANGER', 'ATTACK RISK', 'PEEK']) {
    assert.ok(guild.text.includes(label), `guild-and-greed: manual no longer explains "${label}"`);
    assert.ok(onScreen(label), `guild-and-greed: manual names "${label}", which the ROM does not write`);
  }
  // The two numbers a player needs, as the game's own rules card has them.
  assert.ok(onScreen('AT SIX TEETH YOU') && /six teeth/i.test(guild.text), 'six teeth of danger bring the attack');
  assert.ok(onScreen('WIN: FOUR CRESTS IN') && /four crests/i.test(guild.text), 'four crests win');

  // The booklet and the legend of the old screens are gone.
  const { legendNote } = JSON.parse(readFileSync(join(ROOT, 'games/guild-and-greed/player.json'), 'utf8'));
  assert.doesNotMatch(`${guild.text}\n${legendNote}`, /\bpip\b|\bHoard\b|SWOOP|\[A\] (USE|DRAW)|DK:|RISK:\d|NEXT DAY\*\*, A begins/i);
  // What A does depends on the moment: it can also end the day. So the legend and the booklet send
  // the player to the line the game writes itself, and say when everyone goes home.
  const pages = JSON.parse(guild.text).pages;
  const blocks = pages.flatMap((p) => p.blocks);
  const aButton = blocks.find((b) => b.kind === 'controller').buttons.a;
  const campRow = blocks.find((b) => b.kind === 'table' && b.head[0] === 'Screen').rows.find(([screen]) => screen === 'Camp');
  // Check the advice where it appears, without pinning entire sentences.
  assert.match(aButton, /\bscreen\b/i);
  assert.match(legendNote, /\bbottom (?:line|prompt)\b[^.]*\bA\b/);
  for (const hint of [aButton, legendNote]) {
    assert.match(hint, /\b(?:nobody|no one) (?:is )?left\b/i);
  }
  for (const hint of [aButton, campRow[1], legendNote]) {
    assert.match(hint, /\b(?:all|everyone)\b[^.]*\bhome\b/i);
  }
  assert.match(legendNote, /Scout or Herald\b[^.]*\bcannot\b[^.]*\bability\b/i);
  assert.ok(onScreen('CALL HERO') && guild.text.includes('**CALL HERO**'), 'the booklet quotes the prompt for calling a hero');
  // Both the HUD key and the victory paragraph must explain the return trip.
  const crests = blocks.flatMap((b) => b.rows ?? []).find(([label]) => label === 'Crests');
  assert.match(crests?.[1], /\bfour\b[^.]*\bhome\b[^.]*\bwin\b/i);
  const victory = blocks.find((b) => b.kind === 'p' && /four crests/i.test(b.text) && /\bwin\b/i.test(b.text));
  assert.match(victory?.text, /\bfour crests\b[^.]*\bone camp\b[^.]*\bhome\b/i);
  assert.doesNotMatch(guild.text, /Four win|(?:into|Four crests in) one camp\."/);
  // SELECT is enough: the cartridge cuts playing notes without the cabinet's Mute button.
  const select = blocks.find((b) => b.kind === 'controller').buttons.select;
  for (const hint of [select, legendNote]) {
    assert.match(hint, /silences? (?:the game|all sound) (?:immediately|at once)/i);
    assert.doesNotMatch(hint, /held note|stays? (?:on|sounding)|use Mute/i);
  }
  assert.match(guild.text, /Scout or Herald cannot/);
  assert.match(guild.text, /Quartermaster, Paladin or Bard/);
  assert.match(legendNote, /Start goes to the next day/);
});
