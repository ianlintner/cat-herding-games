import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, symlinkSync, writeFileSync, lstatSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BYTE_BUDGETS, CANVAS_CLICK_STEPS, DEFAULT_BASE, DEFAULT_BYTE_BUDGET, PRE_START_DISMISS, START_PROOF,
  QA_SUFFIX, START_SELECTORS, VIEWPORTS,
  anySidewaysScroll, bodyEvicted, bodyReadOutcome, bodylessStatus, budgetLine, byteBudget, canvasClickPositions, isExpectedAbort, isTransientNetworkReset,
  canvasClicksRequired, clickBlockedBy, containedOutPath, contactSheetHtml, escapeHtml, hasSidewaysScroll,
  isReachable, mergeScroll, normalizeBase, ownValue, parseArgs, readStartHook, redactDiagnostics,
  redactUrl, responseBytes, safeImageSrc, safeWrite, screenCoverage, startSteps, startVerdict,
  summarize, sumBytes,
} from '../scripts/audit-lib.mjs';

test('default base is the live site; --base accepts a local URL', () => {
  assert.equal(parseArgs([]).base, DEFAULT_BASE);
  assert.equal(parseArgs(['--base', 'http://127.0.0.1:4173/']).base, 'http://127.0.0.1:4173');
  assert.equal(parseArgs(['--base', 'http://127.0.0.1:4173/prefix///']).base, 'http://127.0.0.1:4173/prefix');
  assert.deepEqual(parseArgs([]).viewports, Object.keys(VIEWPORTS));
});

test('CLI rejects bad flags, values, viewports and modes', () => {
  assert.throws(() => parseArgs(['--nope', 'x']), /unknown flag/);
  assert.throws(() => parseArgs(['--base']), /needs a value/);
  assert.throws(() => parseArgs(['--base', 'ftp://example.com']), /http\(s\)/);
  assert.throws(() => parseArgs(['--viewports', 'tablet']), /unknown viewport/);
  assert.throws(() => parseArgs(['--modes', 'arcade']), /unknown mode/);
  assert.throws(() => parseArgs(['--only', '']), /at least one value/);
  assert.throws(() => parseArgs(['--out', '/tmp/x']), /inside the worktree/);
  assert.throws(() => parseArgs(['--out', '../../elsewhere']), /inside the worktree/);
  assert.throws(() => parseArgs(['--out', 'C:\\temp']), /inside the worktree/);
  assert.equal(parseArgs(['--out', '.work/audit-probe']).out, '.work/audit-probe');
});

test('inherited object properties are never accepted as viewports or budgets', () => {
  assert.equal(ownValue(VIEWPORTS, 'constructor'), undefined);
  assert.throws(() => parseArgs(['--viewports', 'constructor']), /unknown viewport/);
  assert.throws(() => parseArgs(['--viewports', 'toString']), /unknown viewport/);
  assert.equal(byteBudget('constructor'), DEFAULT_BYTE_BUDGET);
  assert.equal(byteBudget('hasOwnProperty'), DEFAULT_BYTE_BUDGET);
  assert.match(budgetLine('toString', 10), /default 1 MB/);
});

test('CLI rejects credential-bearing base URLs', () => {
  assert.throws(() => parseArgs(['--base', 'https://user:secret@games.cat-herding.net']), /credentials/);
  assert.throws(() => parseArgs(['--base', 'http://a:***@127.0.0.1:4173']), /credentials/);
});

test('CLI rejects a base URL with a query or fragment (routes are appended by path)', () => {
  assert.throws(() => parseArgs(['--base', 'https://h.example/?token=SECRET']), /query or fragment/);
  assert.throws(() => parseArgs(['--base', 'https://h.example/?#token=SECRET']), /query or fragment/);
  assert.throws(() => parseArgs(['--base', 'https://h.example/#x']), /query or fragment/);
  assert.throws(() => normalizeBase('https://h.example?SECRET=1'), /query or fragment/);
  let err = '';
  try { parseArgs(['--base', 'https://h.example/?token=SECRET']); } catch (e) { err = e.message; }
  assert.ok(err && !err.includes('SECRET'), err);
});

test('redactUrl removes userinfo and the whole query/fragment', () => {
  const redacted = redactUrl('https://user:pw@example.com/game?token=SECRET&x=1#frag');
  assert.ok(!redacted.includes('user'));
  assert.ok(!redacted.includes('SECRET'));
  assert.ok(!redacted.includes('frag'));
  assert.ok(!redacted.includes('?'));
  assert.equal(redactUrl('not a url'), '[unparseable URL]');
  const diag = redactDiagnostics('net::ERR_FAILED for https://u:pw@cdn.example.com/a.js?sig=SECRET#x');
  assert.ok(diag.startsWith('net::ERR_FAILED for '));
  assert.ok(!diag.includes('SECRET'));
  assert.ok(!diag.includes('pw@'));
});

test('redaction covers non-http URLs, scheme-relative links and secret query keys', () => {
  const diag = redactDiagnostics([
    'wss://user:SECRET@example.com/ws?token=SECRET2',
    '//cdn.example.com/a.js?sig=SECRET3',
    'chrome-extension://abcd/asset?token=SECRET4',
    'https://cdn.example.com/x?SECRET_KEY=SECRET5',
  ].join(' '));
  for (const secret of ['SECRET', 'SECRET2', 'SECRET3', 'SECRET4', 'SECRET5', 'SECRET_KEY']) {
    assert.ok(!diag.includes(secret), `leaked ${secret}: ${diag}`);
  }
  assert.ok(diag.includes('wss://example.com/ws'));
  assert.ok(diag.includes('//[redacted]/a.js'));
  assert.ok(diag.includes('chrome-extension://abcd/asset'));
  assert.ok(redactUrl('//cdn.example.com/a.js?sig=SECRET').includes('//[redacted]/a.js'));
});

test('redaction removes standalone credential tokens without needing a URL', async () => {
  const { redactSecrets } = await import('../scripts/audit-lib.mjs');
  const token = (ch, n) => ch.repeat(n);
  const bearerValue = token('Z', 24);
  const ghpValue = `ghp_${token('G', 26)}`;
  const fineValue = `github_pat_${token('F', 30)}`;
  const apiValue = token('S', 20);
  const passwordValue = token('P', 16);
  const sigValue = token('Q', 12);
  const raw = [
    `authorization: Bearer ${bearerValue}`,
    `provider ${ghpValue} rejected`,
    fineValue,
    `x-api-key=${apiValue}`,
    `password: ${passwordValue}`,
    `url https://cdn.example.com/a.js?sig=${sigValue}`,
  ].join(' | ');
  const safe = redactSecrets(raw);
  const neverSeen = (secret) => {
    // The raw value never survives; only a short masked key remains.
    assert.ok(!safe.includes(secret), `leaked full value: ${safe}`);
    const tail = secret.slice(Math.floor(secret.length / 2));
    assert.ok(!safe.includes(tail), `leaked tail of value: ${safe}`);
  };
  for (const secret of [bearerValue, ghpValue, fineValue, apiValue, passwordValue, sigValue]) neverSeen(secret);
  // The key name is kept for diagnostics; the credential value is gone.
  assert.ok(safe.includes('authorization: <redacted>'));
  assert.ok(safe.includes('x-api-key: <redacted>'));
  assert.ok(safe.includes('password: <redacted>'));
  assert.ok(safe.includes('provider ghp_...: <redacted> rejected'));
  assert.ok(safe.includes('gith...: <redacted>'));
  assert.equal(redactSecrets('plain timeout waiting for locator'), 'plain timeout waiting for locator');
});




test('containedOutPath rejects linked components including dangling links', () => {
  const root = mkdtempSync(`${tmpdir()}/audit-out-`);
  symlinkSync(tmpdir(), `${root}/linked`);
  symlinkSync(`${root}/nowhere`, `${root}/dangling`);
  assert.throws(() => containedOutPath(root, 'linked/x'), /symlink/);
  assert.throws(() => containedOutPath(root, 'dangling/x'), /symlink/);
  assert.throws(() => containedOutPath(root, 'fresh/../x'), /inside the worktree/);
  writeFileSync(`${root}/file`, 'x');
  assert.throws(() => containedOutPath(root, 'file/x'), /not a directory/);
  assert.equal(containedOutPath(root, 'fresh/nested'), `${root}/fresh/nested`);
});

test('safeWrite never follows a link and never overwrites', () => {
  const root = mkdtempSync(`${tmpdir()}/audit-write-`);
  const outside = mkdtempSync(`${tmpdir()}/audit-outside-`);
  const dir = join(root, 'fresh');
  // safeWrite does not create directories and refuses a missing one.
  assert.throws(() => safeWrite(dir, 'a.txt', 'x'), /ENOENT|no such/i);
  const realDir = mkdtempSync(`${root}/d-`);
  assert.ok(safeWrite(realDir, 'a.txt', 'hello').endsWith('a.txt'));
  assert.throws(() => safeWrite(realDir, 'a.txt', 'again'), /refusing to overwrite/);
  assert.throws(() => safeWrite(realDir, '../escape.txt', 'x'), /unsafe output file name/);
  // A pre-existing link file must be refused, never followed.
  symlinkSync(outside, `${realDir}/link.txt`);
  assert.throws(() => safeWrite(realDir, 'link.txt', 'x'), /refusing to overwrite/);
  assert.equal(existsSync(join(outside, 'link.txt')), false);
  // A linked directory from the output root is refused by containedOutPath
  // and by safeWrite itself.
  symlinkSync(outside, join(root, 'linkdir'));
  assert.throws(() => containedOutPath(root, 'linkdir'), /symlink/);
  assert.throws(() => safeWrite(join(root, 'linkdir'), 'x.txt', 'x'), /not a real directory|symlink/);
  assert.equal(existsSync(join(outside, 'x.txt')), false);
  assert.equal(lstatSync(join(realDir, 'a.txt')).isFile(), true);
});

test('responseBytes uses one decoded-body metric for all responses', () => {
  assert.equal(responseBytes({ byteLength: 512 }, '1000'), 512);
  assert.equal(responseBytes(Buffer.alloc(37), undefined), 37);
  assert.equal(responseBytes(null, '1000'), 0);
  assert.equal(responseBytes({ byteLength: 0 }, '1000'), 0);
  assert.equal(responseBytes(undefined, NaN), 0);
  assert.equal(responseBytes(undefined, 0), 0);
});

test('a failed or unexpectedly empty body read makes the byte count incomplete', () => {
  assert.deepEqual(bodyReadOutcome(200, 'ok'), { bytes: true, incomplete: false });
  assert.deepEqual(bodyReadOutcome(200, 'failed'), { bytes: false, incomplete: true });
  assert.deepEqual(bodyReadOutcome(200, 'empty'), { bytes: false, incomplete: true });
  assert.deepEqual(bodyReadOutcome(404, 'empty'), { bytes: false, incomplete: true });
  for (const status of [204, 205, 304, 100]) {
    assert.equal(bodylessStatus(status), true);
    assert.deepEqual(bodyReadOutcome(status, 'empty'), { bytes: false, incomplete: false });
  }
  assert.equal(bodylessStatus(302), true);
  assert.equal(bodylessStatus(301), true);
  assert.deepEqual(bodyReadOutcome(302, 'failed'), { bytes: false, incomplete: true });
});

test('only a host network-route reset is treated as a transient navigation failure', () => {
  assert.equal(isTransientNetworkReset('page.goto: net::ERR_NETWORK_CHANGED at https://games.cat-herding.net/pawfall/'), true);
  assert.equal(isTransientNetworkReset('https://games.cat-herding.net/space-tycoon/video/video_01.mp4 (net::ERR_NETWORK_CHANGED)'), true);
  // Every other failure stays a real failure.
  assert.equal(isTransientNetworkReset('page.goto: net::ERR_CONNECTION_REFUSED'), false);
  assert.equal(isTransientNetworkReset('page.goto: Timeout 180000ms exceeded.'), false);
  assert.equal(isTransientNetworkReset(null), false);
  assert.equal(isTransientNetworkReset(undefined), false);
});

test('only the replaced cabinet document abort is expected, not every ERR_ABORTED', () => {
  const ignoreUrl = 'http://127.0.0.1:4173/space-tycoon/';
  // The QA navigation replaces #game-frame's own document: its abort is expected.
  assert.equal(isExpectedAbort({ reason: 'net::ERR_ABORTED', url: ignoreUrl, frameUrl: ignoreUrl, ignoreUrl }), true);
  assert.equal(isExpectedAbort({ reason: 'net::ERR_ABORTED', url: 'http://127.0.0.1:4173/space-tycoon/index.html', frameUrl: ignoreUrl, ignoreUrl }), true);
  // A different frame's document, or an aborted asset, is not this navigation.
  assert.equal(isExpectedAbort({ reason: 'net::ERR_ABORTED', url: 'http://127.0.0.1:4173/other/', frameUrl: 'http://127.0.0.1:4173/other/', ignoreUrl }), false);
  assert.equal(isExpectedAbort({ reason: 'net::ERR_ABORTED', url: 'http://127.0.0.1:4173/space-tycoon/audio.mp3', frameUrl: null, ignoreUrl }), false);
  // Only ERR_ABORTED is ever excused, and never outside the QA navigation.
  assert.equal(isExpectedAbort({ reason: 'net::ERR_FAILED', url: ignoreUrl, frameUrl: ignoreUrl, ignoreUrl }), false);
  assert.equal(isExpectedAbort({ reason: 'net::ERR_ABORTED', url: ignoreUrl, frameUrl: ignoreUrl, ignoreUrl: null }), false);
});

test('both chromium body-eviction messages count as evicted', () => {
  // Chromium says either of these once the page consumed the response body;
  // the declared Content-Length is then the only byte count available.
  assert.equal(bodyEvicted('Protocol error (Network.getResponseBody): No data found for resource with given identifier'), true);
  assert.equal(bodyEvicted('Response body is unavailable for redirect responses'), false);
  assert.equal(bodyEvicted('Target closed'), false);
  assert.equal(bodyEvicted('Protocol error (Network.getResponseBody): No resource with given identifier found'), false);
  assert.equal(bodyEvicted('The resource has been evicted from inspector cache'), true);
  assert.equal(bodyEvicted(null), false);
  assert.equal(bodyEvicted(undefined), false);
});

test('chunked byte counts ignore missing and non-finite sizes', () => {
  assert.equal(sumBytes([100, 200, undefined, NaN, Number.POSITIVE_INFINITY, '']), 300);
  assert.equal(sumBytes(null), 0);
  assert.equal(sumBytes([]), 0);
});

test('a start control clipped by its iframe is not reachable', () => {
  const viewport = { width: 390, height: 844 };
  const frame = { x: 0, y: 100, width: 390, height: 600 };
  assert.ok(isReachable({ x: 20, y: 150, width: 100, height: 40 }, viewport, frame));
  assert.ok(!isReachable({ x: 20, y: 50, width: 100, height: 40 }, viewport, frame));
  assert.ok(!isReachable({ x: 20, y: 675, width: 100, height: 40 }, viewport, frame));
  assert.ok(isReachable({ x: 20, y: 50, width: 100, height: 40 }, viewport));
});

test('a start control covered by another element is blocked', () => {
  assert.equal(clickBlockedBy({ inside: true }), null);
  assert.match(clickBlockedBy({ inside: false, by: 'div#overlay' }), /covered by div#overlay/);
  assert.match(clickBlockedBy({ inside: false }), /covered/);
  assert.match(clickBlockedBy(null), /unavailable/);
  assert.match(clickBlockedBy(undefined), /unavailable/);
});

test('start verdict: Shark City must reach play, not just fighter select', () => {
  const shark = START_PROOF['shark-city-showdown'];
  assert.equal(shark.hook, '__fcb.mode');
  assert.deepEqual(shark.values, ['play']);
  // title -> select (one press on the canvas) is NOT a start.
  assert.equal(startVerdict('shark-city-showdown', { hook: 'select', hookBefore: 'title' }).ok, false);
  assert.match(startVerdict('shark-city-showdown', { hook: 'select', hookBefore: 'title' }).why, /"select".*play/);
  assert.equal(startVerdict('shark-city-showdown', { hook: 'title', hookBefore: 'title' }).ok, false);
  assert.equal(startVerdict('shark-city-showdown', { hook: null, hookBefore: 'title' }).ok, false);
  assert.equal(startVerdict('shark-city-showdown', { hook: 'play', hookBefore: 'title' }).ok, true);
  assert.equal(startVerdict('shark-city-showdown', null).ok, false);
});

test('start verdict: NES/DOM hooks must report a play state', () => {
  for (const slug of ['pawfall', 'cat-herding', '8bitspace', 'guild-and-greed']) {
    assert.equal(START_PROOF[slug].hook, '__nesPlayer.state', slug);
    assert.equal(startVerdict(slug, { hook: 'ready', hookBefore: 'loading' }).ok, false, slug);
    assert.equal(startVerdict(slug, { hook: 'running', hookBefore: 'loading' }).ok, true, slug);
    assert.equal(startVerdict(slug, { hook: null, hookBefore: null }).ok, false, slug);
  }
  assert.equal(startVerdict('monster-league-arcade', { hook: 'PICK', hookBefore: 'HUB' }).ok, true);
  assert.equal(startVerdict('monster-league-arcade', { hook: 'HUB', hookBefore: 'HUB' }).ok, false);
});

test('start verdict: Phaser games must leave the title scene for a play scene', () => {
  assert.equal(START_PROOF['primordial-swamp'].phaser, '__psGame');
  assert.equal(startVerdict('primordial-swamp', { scenes: ['MenuScene'] }).ok, false);
  assert.equal(startVerdict('primordial-swamp', { scenes: ['CharacterSelectScene'] }).ok, true);
  assert.equal(START_PROOF['nyan-noodle'].phaser, '__nyan');
  assert.equal(startVerdict('nyan-noodle', { scenes: ['TitleScene'] }).ok, false);
  assert.equal(startVerdict('nyan-noodle', { scenes: ['PrepScene'] }).ok, true);
  assert.equal(startVerdict('nyan-noodle', { scenes: ['ServiceScene'] }).ok, true);
  assert.equal(startVerdict('nyan-noodle', { scenes: null }).ok, false);
});

test('start verdict: Space Tycoon must reach GameHUDScene, not the New Galaxy setup modal', () => {
  assert.equal(START_PROOF['space-tycoon'].scene, '__sft');
  assert.deepEqual(START_PROOF['space-tycoon'].values, ['GameHUDScene']);
  assert.equal(startVerdict('space-tycoon', { scenes: ['GalaxySetupScene'], scenesBefore: ['VideoBackdropScene'] }).ok, false);
  assert.match(startVerdict('space-tycoon', { scenes: ['GalaxySetupScene'] }).why, /GalaxySetupScene/);
  assert.equal(startVerdict('space-tycoon', { scenes: null, scenesBefore: null }).ok, false);
  assert.match(startVerdict('space-tycoon', { scenes: null }).why, /not exposed/);
  assert.equal(startVerdict('space-tycoon', { scenes: ['GalaxyMapScene', 'GameHUDScene'] }).ok, true);
  // The DOM proof must never be used for a game with a scene hook: the Play
  // button stays visible after it opens the setup modal.
  assert.equal(startVerdict('space-tycoon', { startControlPresent: false, screenVisible: true }).ok, false);
});

test('Space Tycoon gets its QA façade via a query suffix; other games do not', () => {
  assert.equal(QA_SUFFIX['space-tycoon'], '?debug=1');
  assert.equal(QA_SUFFIX.pawfall, undefined);
});

test('start verdict: a DOM game passes only when its start control is gone and the screen is visible', () => {
  for (const slug of ['void-relic', 'astrolog']) {
    assert.equal(START_PROOF[slug].dom, true, slug);
    assert.equal(startVerdict(slug, { startControlPresent: false, screenVisible: true }).ok, true, slug);
    assert.equal(startVerdict(slug, { startControlPresent: true, screenVisible: true }).ok, false, slug);
    assert.equal(startVerdict(slug, { startControlPresent: false, screenVisible: false }).ok, false, slug);
    assert.equal(startVerdict(slug, { screenVisible: true }).ok, false, slug);
    assert.equal(startVerdict(slug, null).ok, false, slug);
  }
  assert.equal(startVerdict('unknown-game', { hook: 'play' }).ok, false);
  assert.match(startVerdict('unknown-game', { hook: 'play' }).why, /no start-proof rule/);
});

test('every manifest game has a first-press selector and a start-proof rule', async () => {
  const { readFileSync } = await import('node:fs');
  const { games } = JSON.parse(readFileSync(new URL('../games.json', import.meta.url), 'utf8'));
  for (const game of games) {
    assert.ok(START_SELECTORS[game.slug], `missing start selector for ${game.slug}`);
    assert.ok(START_PROOF[game.slug], `missing start-proof rule for ${game.slug}`);
    const rule = START_PROOF[game.slug];
    assert.ok(rule.hook || rule.scene || rule.phaser || rule.dom, `${game.slug}: rule must have a hook, scene, phaser or DOM proof`);
  }
  assert.deepEqual(Object.keys(START_PROOF).sort(), games.map((g) => g.slug).sort());
});

test('readStartHook only reads two-level own values and tolerates missing hooks', () => {
  assert.equal(readStartHook({ __fcb: { mode: 'title' } }, '__fcb.mode'), 'title');
  assert.equal(readStartHook({ __nesPlayer: { state: 'running' } }, '__nesPlayer.state'), 'running');
  assert.equal(readStartHook({}, '__fcb.mode'), null);
  assert.equal(readStartHook(null, '__fcb.mode'), null);
  assert.equal(readStartHook({ __fcb: {} }, '__fcb.mode'), null);
});

test('contact sheet rejects non-image data URLs and script schemes', () => {
  const small = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
  assert.equal(safeImageSrc(small), small);
  assert.equal(safeImageSrc('javascript:alert(1)'), '');
  assert.equal(safeImageSrc('data:text/html,<script>alert(1)</script>'), '');
  assert.equal(safeImageSrc('data:image/png;base64,AAA" onerror="x'), '');
  const html = contactSheetHtml([{ label: 'x', before: 'javascript:alert(1)', after: small, detail: '' }]);
  assert.ok(!html.includes('src="javascript:'));
  assert.ok(html.includes(`src="${small}"`));
});

test('CLI narrows the run to selected games, modes and viewports', () => {
  const opts = parseArgs(['--only', 'pawfall,astrolog', '--modes', 'direct', '--viewports', 'phone-portrait']);
  assert.deepEqual(opts.only, ['pawfall', 'astrolog']);
  assert.deepEqual(opts.modes, ['direct']);
  assert.deepEqual(opts.viewports, ['phone-portrait']);
  assert.equal(opts.out, '.audit');
});

test('budgets: heavy games get large budgets, all others stay under 1 MB', () => {
  assert.equal(byteBudget('space-tycoon'), 55 * 1024 * 1024);
  assert.equal(byteBudget('shark-city-showdown'), 66 * 1024 * 1024);
  assert.equal(byteBudget('pawfall'), DEFAULT_BYTE_BUDGET);
  assert.equal(DEFAULT_BYTE_BUDGET, 1024 * 1024);
  assert.match(budgetLine('pawfall', 40976), /40976 \/ 1048576 bytes \(default 1 MB\)/);
  assert.match(budgetLine('space-tycoon', 50000000), /game-specific/);
  assert.equal(byteBudget('gnome-rangers'), 35_000_000);
  assert.deepEqual(Object.keys(BYTE_BUDGETS).sort(), ['gnome-rangers', 'shark-city-showdown', 'space-tycoon']);
});

test('sideways scroll is only reported beyond a CSS pixel of slack', () => {
  assert.equal(hasSidewaysScroll({ scrollWidth: 1366, innerWidth: 1366 }), false);
  assert.equal(hasSidewaysScroll({ scrollWidth: 1367, innerWidth: 1366 }), false);
  assert.equal(hasSidewaysScroll({ scrollWidth: 1400, innerWidth: 1366 }), true);
});

test('screen coverage counts only the visible intersection, not the full rect', () => {
  const vp = { width: 1366, height: 768 };
  assert.equal(screenCoverage({ x: 0, y: 0, width: 683, height: 384 }, vp), 0.25);
  assert.equal(screenCoverage({ x: 683, y: 0, width: 683, height: 384 }, vp), 0.25);
  const half = { x: 683, y: 0, width: 683, height: 768 };
  assert.equal(screenCoverage(half, vp), 0.5);
  assert.equal(screenCoverage({ x: 1400, y: 0, width: 100, height: 100 }, vp), 0);
  const frame = { x: 100, y: 100, width: 400, height: 300 };
  assert.equal(screenCoverage({ x: 0, y: 0, width: 1366, height: 768 }, vp, frame), 0.1144);
});

test('scroll observations after start are merged and unreadable frames fail', () => {
  const merged = mergeScroll(
    { top: { scrollWidth: 100, innerWidth: 100 }, frame: { scrollWidth: 200, innerWidth: 200 } },
    { top: { scrollWidth: 100, innerWidth: 100 }, frame: undefined }, true,
  );
  assert.equal(merged.frameAfterStart.scrollWidth, NaN);
  assert.equal(anySidewaysScroll(merged), true);
  assert.equal(anySidewaysScroll(mergeScroll({ top: { scrollWidth: 400, innerWidth: 100 } }, {}, false)), true);
  assert.equal(anySidewaysScroll(mergeScroll({ top: { scrollWidth: 100, innerWidth: 100 } }, {}, false)), true);
  const after = mergeScroll(
    { top: { scrollWidth: 100, innerWidth: 100 }, frame: { scrollWidth: 200, innerWidth: 200 } },
    { top: { scrollWidth: 100, innerWidth: 100 }, frame: { scrollWidth: 400, innerWidth: 200 } }, true,
  );
  assert.equal(anySidewaysScroll(after), true);
  assert.equal(anySidewaysScroll({ frame: { scrollWidth: NaN, innerWidth: 100 } }), true);
});

test('screen coverage is clamped, rounded and zero for a missing screen', () => {
  const vp = { width: 1366, height: 768 };
  assert.equal(screenCoverage({ width: 683, height: 384 }, vp), 0.25);
  assert.equal(screenCoverage({ width: 3000, height: 3000 }, vp), 1);
  assert.equal(screenCoverage(null, vp), 0);
  assert.equal(screenCoverage({ width: 10 }, vp), 0);
  assert.equal(screenCoverage({ width: 10, height: 10 }, { width: 0, height: 0 }), 0);
});

test('start controls must have a positive box fully inside the window', () => {
  const vp = { width: 390, height: 844 };
  assert.equal(isReachable({ x: 10, y: 100, width: 200, height: 40 }, vp), true);
  assert.equal(isReachable({ x: -20, y: 100, width: 200, height: 40 }, vp), false);
  assert.equal(isReachable({ x: 10, y: 830, width: 200, height: 40 }, vp), false);
  assert.equal(isReachable({ x: 10, y: 100, width: 0, height: 40 }, vp), false);
  assert.equal(isReachable(null, vp), false);
});

test('cabinet hub games press the hub control before the game control', () => {
  assert.deepEqual(startSteps('pawfall', 'cabinet'), ['#start']);
  assert.deepEqual(startSteps('monster-league-arcade', 'direct'), ['.gsn-setup__kick']);
  assert.deepEqual(startSteps('monster-league-arcade', 'cabinet'), [
    "a.gsn-btn--cta[href*='football']", '.gsn-setup__kick',
  ]);
});

test('canvas menu clicks are element-relative and are required for primordial-swamp', () => {
  const box = { x: 136.765, y: 253, width: 570, height: 321 };
  const positions = canvasClickPositions('primordial-swamp', box);
  assert.equal(positions.length, 1);
  const [fx, fy] = CANVAS_CLICK_STEPS['primordial-swamp'].steps[0];
  assert.ok(Math.abs(positions[0].x - 570 * fx) < 1e-9);
  assert.ok(Math.abs(positions[0].y - 321 * fy) < 1e-9);
  assert.deepEqual(canvasClickPositions('primordial-swamp', { ...box, x: 999, y: -42 }), positions);
  assert.deepEqual(canvasClickPositions('pawfall', box), []);
  assert.deepEqual(canvasClickPositions('primordial-swamp', null), []);
  assert.deepEqual(canvasClickPositions('primordial-swamp', { width: 0, height: 100 }), []);
  // A missing canvas box is a failure for primordial-swamp, never a silent skip.
  assert.equal(canvasClicksRequired('primordial-swamp'), true);
  assert.equal(canvasClicksRequired('pawfall'), false);
  assert.equal(CANVAS_CLICK_STEPS['primordial-swamp'].required, true);
});

test('Space Tycoon start is widget-driven because its canvas layout changes per viewport', async () => {
  const { CANVAS_WIDGET_STEPS: SPEC, findWidget, hasWidgetSteps, widgetCanvasPosition } = await import('../scripts/audit-lib.mjs');
  assert.equal(CANVAS_CLICK_STEPS['space-tycoon'], undefined);
  assert.equal(hasWidgetSteps('space-tycoon'), true);
  assert.equal(hasWidgetSteps('pawfall'), false);
  assert.equal(SPEC['space-tycoon'].api, '__sft');
  assert.deepEqual(SPEC['space-tycoon'].steps, [
    { testId: 'btn-new-game', waitScene: 'GalaxySetupScene' },
    { testId: 'btn-launch', waitScene: 'GameHUDScene' },
  ]);
  // Widget bounds are in the canvas backing store's pixels; the canvas CSS
  // box is what a pointer click is relative to.
  const list = [
    { testId: 'btn-continue', label: 'Continue', bounds: { x: 0, y: 0, width: 10, height: 10 } },
    { testId: 'btn-new-game', label: 'New Game', bounds: { x: 11.75, y: 1470, width: 240, height: 68 } },
  ];
  const widget = findWidget(list, 'btn-new-game');
  assert.equal(widget.testId, 'btn-new-game');
  assert.equal(findWidget(list, 'btn-launch'), null);
  assert.equal(findWidget(null, 'btn-new-game'), null);
  // Phone portrait: canvas backing 739x1600 drawn in a 336x728 CSS box.
  const portrait = widgetCanvasPosition(widget, { internalWidth: 739, internalHeight: 1600, cssWidth: 336.46875, cssHeight: 728 });
  assert.ok(Math.abs(portrait.x - (11.75 + 120) * (336.46875 / 739)) < 1e-9);
  assert.ok(Math.abs(portrait.y - (1470 + 34) * (728 / 1600)) < 1e-9);
  // Desktop: canvas backing 1438x720, layout re-flows the button to y=590.
  const desktopWidget = { testId: 'btn-new-game', bounds: { x: 361, y: 590, width: 240, height: 68 } };
  const desktop = widgetCanvasPosition(desktopWidget, { internalWidth: 1438, internalHeight: 720, cssWidth: 1348, cssHeight: 675 });
  assert.ok(Math.abs(desktop.x - 481 * (1348 / 1438)) < 1e-9);
  assert.ok(Math.abs(desktop.y - 624 * (675 / 720)) < 1e-9);
  assert.equal(widgetCanvasPosition(null, { internalWidth: 739, internalHeight: 1600, cssWidth: 336, cssHeight: 728 }), null);
  assert.equal(widgetCanvasPosition(widget, null), null);
  assert.equal(widgetCanvasPosition(widget, { internalWidth: 0, internalHeight: 1600, cssWidth: 336, cssHeight: 728 }), null);
});

test('the title-menu step is skipped when an embedded cabinet lands in setup already', async () => {
  const { pendingWidgetSteps } = await import('../scripts/audit-lib.mjs');
  const steps = [
    { testId: 'btn-new-game', waitScene: 'GalaxySetupScene' },
    { testId: 'btn-launch', waitScene: 'GameHUDScene' },
  ];
  // Direct page: title menu is shown, both presses are needed.
  assert.deepEqual(pendingWidgetSteps(steps, ['VideoBackdropScene', 'MainMenuScene']), steps);
  assert.deepEqual(pendingWidgetSteps(steps, ['VideoBackdropScene']), steps);
  // Cabinet embed auto-launches into setup: only Launch is still needed.
  assert.deepEqual(pendingWidgetSteps(steps, ['GalaxySetupScene']), [steps[1]]);
  // Already in game: nothing left to press.
  assert.deepEqual(pendingWidgetSteps(steps, ['GalaxyMapScene', 'GameHUDScene']), []);
  assert.deepEqual(pendingWidgetSteps(null, ['GalaxySetupScene']), []);
  assert.deepEqual(pendingWidgetSteps(steps, null), steps);
});

test('phone modals and canvas menus have declared start helpers', async () => {
  const { AFTER_START_KEYS } = await import('../scripts/audit-lib.mjs');
  assert.equal(PRE_START_DISMISS['primordial-swamp:phone-portrait'], '#ps-continue-portrait');
  assert.equal(PRE_START_DISMISS['space-tycoon:phone-portrait'], '[data-phone-fullscreen]');
  assert.deepEqual(AFTER_START_KEYS['space-tycoon'], ['Enter']);
  assert.deepEqual(AFTER_START_KEYS['shark-city-showdown'], ['Enter']);
  for (const [key, value] of Object.entries(CANVAS_CLICK_STEPS)) {
    assert.ok(typeof key === 'string');
    for (const [fx, fy] of value.steps) {
      assert.ok(fx >= 0 && fx <= 1 && fy >= 0 && fy <= 1);
    }
  }
});

test('summarize fails on every required condition and passes on a clean case', () => {
  assert.equal(summarize([{}]).ok, true);
  const clean = { game: 'pawfall', mode: 'direct', viewport: 'desktop', startControl: { reachable: true, computedReachability: true, clicked: true }, start: { ok: true, why: 'ok' } };
  assert.equal(summarize([clean]).ok, true);
  const unverified = summarize([{ ...clean, start: { ok: false, why: '__fcb.mode is "select", expected play' } }]);
  assert.equal(unverified.ok, false);
  assert.match(unverified.reasons[0], /game did not start.*select/);
  const bad = summarize([{
    game: 'pawfall', mode: 'direct', viewport: 'desktop',
    consoleErrors: ['boom'], failedRequests: ['/x'], httpErrors: ['500 /y'],
    sidewaysScroll: true, startControl: { reachable: false }, error: 'timeout',
  }]);
  assert.equal(bad.ok, false);
  assert.equal(bad.reasons.length, 6);
  assert.ok(bad.reasons.every((r) => r.startsWith('pawfall/direct/desktop:')));
  assert.equal(summarize([{ overBudget: true }]).ok, true);
  const incomplete = summarize([{ ...clean, incompleteBodyReads: 1 }]);
  assert.equal(incomplete.ok, false);
  assert.match(incomplete.reasons[0], /body read\(s\) did not complete/);
  // Geometry reaches the box, but a hit-test shows an overlay on top.
  const covered = summarize([{ ...clean, startControl: { reachable: true, computedReachability: false, clicked: true } }]);
  assert.equal(covered.ok, false);
  assert.match(covered.reasons[0], /unreachable/);
});

test('redactUrl redacts query strings on a base URL', () => {
  assert.equal(redactUrl('http://127.0.0.1:4173/?token=SECRET#x'), 'http://127.0.0.1:4173/');
});

test('contact sheet escapes text and embeds both screenshots as data URLs', () => {
  const html = contactSheetHtml(
    [{ label: '<img onerror>', before: 'data:image/png;base64,AAA', after: 'data:image/png;base64,BBB', detail: '& "quoted"' }],
    { base: DEFAULT_BASE, generatedAt: 'now', summary: 'ok' },
  );
  assert.match(html, /&lt;img onerror&gt;/);
  assert.doesNotMatch(html, /<img onerror>/);
  assert.match(html, /&amp; &quot;quoted&quot;/);
  assert.match(html, /data:image\/png;base64,AAA/);
  assert.match(html, /data:image\/png;base64,BBB/);
  assert.doesNotMatch(html, /<script|<link\s|<img\s+src="https?:/);
  assert.equal(escapeHtml("'<>&\""), '&#39;&lt;&gt;&amp;&quot;');
});

test('Gnome Rangers: the phone prompt and the title are not gameplay', () => {
  const slug = 'gnome-rangers';
  assert.equal(START_PROOF[slug].hook, '__gr.state');
  for (const phone of ['phone-portrait', 'phone-landscape']) {
    assert.equal(PRE_START_DISMISS[`${slug}:${phone}`], '#play-anyway');
  }
  for (const hook of [null, 'title', 'paused']) assert.equal(startVerdict(slug, { hook }).ok, false);
  assert.equal(startVerdict(slug, { hook: 'playing', hookBefore: 'title' }).ok, true);
});
