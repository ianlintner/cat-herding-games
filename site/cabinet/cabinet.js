// Cat Herding Arcade — Squared-Up Cabinet Mode controller
import { createPad, resolveControls } from './pad.js';

// Small local aspect map for the cabinet Play view. Later cards should move
// these `aspect` values into games-meta.json (per-game `aspect` field).
const GAME_ASPECTS = {
  'nyan-noodle': 16 / 9,
  'monster-league-arcade': null, // page-style: fill the whole stage
  'space-tycoon': null,
  'primordial-swamp': 16 / 9,
  astrolog: null,
  'cat-herding': 256 / 240,
  '8bitspace': 256 / 240,
  pawfall: 256 / 240,
  'guild-and-greed': 256 / 240,
  'shark-city-showdown': 16 / 9,
};
const NES_LEGEND = [
  ['Arrows', 'Move'],
  ['X', 'A'],
  ['Z', 'B'],
  ['Enter', 'Start'],
  ['Shift', 'Select'],
];

// Display the keys players actually press, with the game's action label beside
// each key (e.g. J / Attack). Arrow keys use compact glyphs.
function keyLabel(code) {
  if (!code) return '';
  const named = {
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
    Enter: 'Enter', Space: 'Space', Escape: 'Esc', ShiftRight: 'Shift',
    ShiftLeft: 'Shift', ControlLeft: 'Ctrl',
  };
  if (named[code]) return named[code];
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  return code;
}

// The shared controls data only covers games the hub drives with the on-screen
// pad. These keyboard bindings are what the games themselves listen for, shown
// in the info rail when a game has no pad layout. Only keys the game really
// binds belong here: a legend row that does nothing is worse than no row.
const KEYBOARD_HINTS = {
  // Monster League ships its own in-game touch deck; the hub pad is gone, but
  // the same bindings remain the authoritative keyboard hints.
  'monster-league-arcade': [
    ['W S A D', 'Move'],
    ['J', 'A'],
    ['K', 'B'],
    ['L', 'C'],
    ['P', 'Start'],
  ],
  'shark-city-showdown': [
    ['W A S D', 'Move'],
    ['J', 'Attack'],
    ['K', 'Jump'],
    ['L', 'Special'],
    ['Enter', 'Start'],
  ],
  // Nyan Noodle: apps/game/src/service/ServiceScene.ts binds SPACE/W (heat
  // broth) and the topping keys 1-6; ESC opens the Paused overlay
  // (audio/pause.ts) with resume + audio settings.
  'nyan-noodle': [
    ['Space / W', 'Heat broth'],
    ['Space', 'Stop noodles / Serve'],
    ['1 – 6', 'Add topping'],
    ['Esc', 'Pause / audio'],
  ],
  // Primordial Swamp: CombatScene.ts bindActionKeys() binds only 1-4 and
  // their A/D/S/F alternates. Enter is bound in the title/how-to popup and
  // character select (not in combat); the node/choice screens are pointer
  // only because KEY_BINDINGS.NAVIGATION is never wired up.
  'primordial-swamp': [
    ['1 / A', 'Attack'],
    ['2 / D', 'Defend'],
    ['3 / S', 'Ability'],
    ['4 / F', 'Flee'],
    ['Enter', 'Start / dismiss'],
    ['M', 'Mute'],
    ['Mouse / touch', 'Menus & map'],
  ],
};

// Every legend row is [keys / action]. A game without a keyboard layout
// (touch or pointer driven) gets accurate guidance instead of an empty list.
function controlsLegend(game, controls) {
  if (!controls) {
    const hint = KEYBOARD_HINTS[game?.slug];
    return hint ?? [['Mouse / touch', 'Tap, drag or click to play']];
  }
  const legend = [];
  if (controls.stick) {
    const dirs = ['up', 'down', 'left', 'right'].map((d) => keyLabel(controls.stick[d])).join(' ');
    legend.push([dirs, 'Move']);
  }
  for (const b of [...controls.buttons, ...controls.meta]) {
    const key = keyLabel(b.code);
    const action = b.label || b.aria || 'Action';
    legend.push([key, action !== key ? action : 'Action']);
  }
  return legend;
}

const titleEl = document.getElementById('cab-title');
const unitEl = document.getElementById('cab-unit');
const switcherEl = document.getElementById('cab-switcher');
const frameEl = document.getElementById('game-frame');
const screenEl = document.getElementById('crt-screen');
const cabImg = document.getElementById('cabinet-img');
const labelEl = document.getElementById('cab-label');
const blurbEl = document.getElementById('cab-blurb');
const tagsEl = document.getElementById('cab-tags');
const directLink = document.getElementById('direct-link');
const sourceLink = document.getElementById('source-link');
const viewBtn = document.getElementById('btn-view');
const railToggle = document.getElementById('rail-toggle');
const railClose = document.getElementById('rail-close');
const legendEl = document.getElementById('cab-legend');
const playTitle = document.getElementById('play-title');
const playUnit = document.getElementById('play-unit');
const playKeys = document.getElementById('play-deck-keys');
const stageWrap = document.getElementById('stage-wrap');
const viewportEl = document.getElementById('cabinet-viewport');
const crtBtn = document.getElementById('btn-crt');
const fullBtn = document.getElementById('btn-full');
const padBtn = document.getElementById('btn-pad');
const padEl = document.getElementById('pad');
const tapHint = document.getElementById('tap-hint');

// Touch UI: coarse pointer (phones/tablets), or forced with ?pad=1 / ?pad=0.
const padParam = new URLSearchParams(window.location.search).get('pad');
const coarse = window.matchMedia('(pointer: coarse)');
const touchUi = () => (padParam === '1' ? true : padParam === '0' ? false : coarse.matches);

const pad = createPad({
  padEl,
  stickEl: document.getElementById('pad-stick'),
  knobEl: document.getElementById('stick-knob'),
  buttonsEl: document.getElementById('pad-buttons'),
  metaEl: document.getElementById('pad-meta'),
  getFrame: () => frameEl,
});

let currentLayout = null;
let padWanted = localStorage.getItem('chg-pad') !== 'off';
let pendingReadySlug = null; // set before navigating the iframe; cleared on load

function applyPadVisibility() {
  const touch = touchUi();
  const show = touch && Boolean(currentLayout) && padWanted;
  document.body.classList.toggle('touch-ui', touch);
  document.body.classList.toggle('has-pad', show);
  padEl.hidden = !show;
  padBtn.hidden = !(touch && currentLayout);
  padBtn.setAttribute('aria-pressed', String(show));
  tapHint.hidden = !(touch && !currentLayout);
  if (!show) pad.releaseAll();
  syncChromeVars();
}

/* ---------- Desktop view: Play (default) vs Full Cab ---------- */
let playAspect = null; // null = page-style game, fill the whole stage
let viewMode = localStorage.getItem('chg-view') === 'full-cab' ? 'full-cab' : 'play';

// Both view modes exist only in the desktop step-up layout (961px+ with a
// fine pointer, the same boundary as the CSS breakpoints and the view
// toggle). Touch UI and narrow layouts keep their edge-to-edge screen, so
// the stored view choice must not leak into them.
function desktopLayout() {
  return window.innerWidth >= 961 && !touchUi();
}
// Class the body should carry for the active view in the current layout:
// fallback layouts get neither class, whatever is saved in localStorage.
function effectiveView() {
  return desktopLayout() ? viewMode : null;
}

function focusGame() {
  try {
    frameEl.contentWindow?.focus();
  } catch {
    // Ignore cross-context focus errors
  }
}

function applyView() {
  const effective = effectiveView();
  const play = effective === 'play';
  const fullCab = effective === 'full-cab';
  document.body.classList.toggle('play-view', play);
  document.body.classList.toggle('full-cab', fullCab);
  if (!effective) {
    viewBtn.textContent = 'Full Cab';
    viewBtn.setAttribute('aria-pressed', 'false');
    updatePlaySize();
    return;
  }
  viewBtn.textContent = play ? 'Full Cab' : 'Back to Play';
  viewBtn.setAttribute('aria-pressed', String(!play));
  updatePlaySize();
  if (play) {
    // Class changes and the rig transition settle after a frame; recompute so
    // returning from Full Cab never leaves the old screen box behind.
    requestAnimationFrame(updatePlaySize);
  }
  focusGame(); // keep keyboard and gamepad focus in the game after a switch
}

viewBtn.addEventListener('click', () => {
  viewMode = viewMode === 'play' ? 'full-cab' : 'play';
  localStorage.setItem('chg-view', viewMode);
  applyView();
});

/* ---------- Info rail: collapsed toggle on narrower desktops ---------- */
let railPreference = localStorage.getItem('chg-rail'); // 'open' | 'closed' | null

function applyRail({ moveFocus = false } = {}) {
  const desktop = desktopLayout();
  const narrow = window.innerWidth < 1500;
  // The rail only collapses on desktop layouts; touch and small layouts keep
  // the original markup untouched (pixel-identical phones).
  const collapsed = desktop && (narrow || railPreference === 'closed');
  const open = narrow ? railPreference === 'open' : railPreference !== 'closed';
  document.body.classList.toggle('rail-collapsed', collapsed);
  document.body.classList.toggle('rail-open', open);
  // Only one control is shown at a time: the edge toggle when the rail is
  // collapsed and closed, the close button when it is open. At 961-1499px
  // showing both would wrap the info panel into a new grid row and collapse
  // the stage; on wide desktops the toggle by itself would be a dead control.
  railToggle.hidden = !collapsed || open;
  railClose.hidden = !desktop || !open;
  railToggle.setAttribute('aria-expanded', String(open));
  updatePlaySize();
  if (moveFocus) focusGame();
}

railToggle.addEventListener('click', () => {
  railPreference = document.body.classList.contains('rail-open') ? 'closed' : 'open';
  localStorage.setItem('chg-rail', railPreference);
  applyRail({ moveFocus: true });
});

railClose.addEventListener('click', () => {
  railPreference = 'closed';
  localStorage.setItem('chg-rail', railPreference);
  applyRail({ moveFocus: true });
});

/* Size the Play screen from the window and the game's own shape.
 * Page-style games use the whole stage. The artwork only bleeds behind. */
function updatePlaySize() {
  // Play sizing belongs to the desktop step-up layout only. Touch UI and
  // narrow layouts keep their edge-to-edge screen untouched.
  if (!desktopLayout() || effectiveView() !== 'play' || !viewportEl || !stageWrap) return;
  const stageW = Math.max(1, viewportEl.clientWidth - 8);
  const stageTop = stageWrap.getBoundingClientRect().top + 6;
  const windowH = window.innerHeight;
  // Marquee (~37px + 10px gap) + deck (34px + 6px gap) + stage padding (12px).
  const chrome = 37 + 10 + 34 + 6 + 12;
  const availH = Math.max(1, windowH - stageTop - chrome);
  const centerY = 47 + availH / 2; // screen center relative to the rig/viewport
  let w;
  let h;
  if (playAspect) {
    // Big as the game's shape allows, but always inside the available box.
    h = availH;
    w = h * playAspect;
    if (w > stageW) {
      w = stageW;
      h = w / playAspect;
    }
  } else {
    w = stageW;
    h = availH;
  }
  const root = viewportEl.style;
  root.setProperty('--play-w', `${Math.floor(w)}px`);
  root.setProperty('--play-h', `${Math.floor(h)}px`);
  root.setProperty('--play-top', `${Math.round(centerY)}px`);
  root.setProperty('--play-aspect', playAspect ? String(playAspect) : 'auto');
  viewportEl.dataset.playSized = '1';
}

window.addEventListener('resize', () => {
  applyView();
  applyRail();
});

function applyControls(game) {
  currentLayout = resolveControls(game);
  pad.configure(currentLayout);
  const aspect = currentLayout?.aspect ?? game.controls?.aspect ?? null;
  if (aspect) document.documentElement.style.setProperty('--game-aspect', String(aspect));
  else document.documentElement.style.removeProperty('--game-aspect');
  document.body.classList.toggle('fixed-aspect', Boolean(aspect));
  applyPadVisibility();
}

padBtn.addEventListener('click', () => {
  padWanted = !padWanted;
  localStorage.setItem('chg-pad', padWanted ? 'on' : 'off');
  applyPadVisibility();
});
coarse.addEventListener?.('change', applyPadVisibility);

// ---- NES audio: the iframe hides its own bar in cabinet mode, so the
// cabinet topbar carries the same controls and mirrors them over postMessage.
const audioEl = document.getElementById('cab-audio');
const muteBtn = document.getElementById('cab-mute');
const volEl = document.getElementById('cab-volume');
const VOLUME_KEY = 'chg-nes-volume';
const MUTE_KEY = 'chg-nes-muted';
let nesAudioReady = false;
let cabVolume = 0.6;
let cabMuted = false;
try {
  const savedVol = Number(localStorage.getItem(VOLUME_KEY));
  if (isFinite(savedVol) && localStorage.getItem(VOLUME_KEY) !== null) cabVolume = Math.max(0, Math.min(1, savedVol));
  cabMuted = localStorage.getItem(MUTE_KEY) === '1';
} catch { /* storage disabled */ }

function renderAudio() {
  muteBtn.textContent = cabMuted ? '🔇' : '🔊';
  muteBtn.setAttribute('aria-pressed', String(cabMuted));
  muteBtn.setAttribute('aria-label', cabMuted ? 'Unmute game audio' : 'Mute game audio');
  volEl.value = String(Math.round(cabVolume * 100));
  volEl.setAttribute('aria-valuetext', `${Math.round(cabVolume * 100)} percent`);
}

function sendAudio() {
  try {
    frameEl.contentWindow?.postMessage({ type: 'nes-audio-set', volume: cabVolume, muted: cabMuted }, window.location.origin);
  } catch { /* iframe not ready */ }
}

function setCabAudio(next) {
  if (typeof next.volume === 'number' && isFinite(next.volume)) {
    cabVolume = Math.max(0, Math.min(1, next.volume));
    try { localStorage.setItem(VOLUME_KEY, String(cabVolume)); } catch { /* ignore */ }
  }
  if (typeof next.muted === 'boolean') {
    cabMuted = next.muted;
    try { localStorage.setItem(MUTE_KEY, cabMuted ? '1' : '0'); } catch { /* ignore */ }
  }
  renderAudio();
}

muteBtn.addEventListener('click', () => {
  setCabAudio({ muted: !cabMuted });
  sendAudio();
});
volEl.addEventListener('input', () => {
  const v = Math.max(0, Math.min(1, Number(volEl.value) / 100));
  setCabAudio({ volume: v, muted: v > 0 ? false : cabMuted });
  sendAudio();
});
window.addEventListener('message', (e) => {
  if (e.origin !== window.location.origin || e.source !== frameEl.contentWindow) return;
  if (e.data?.type === 'nes-audio-state') setCabAudio({ volume: e.data.volume, muted: e.data.muted });
});
renderAudio();

// Tell the CSS the real header + audio-bar height so the short landscape
// viewport can drop the audio overlay into the strip the header leaves instead
// of on top of the controller buttons. Defined after the audio elements, and
// called again whenever their size or the pad layout changes.
function syncChromeVars() {
  const root = document.documentElement;
  const topbar = document.querySelector('.cab-topbar');
  if (topbar) root.style.setProperty('--cab-topbar-h', `${topbar.getBoundingClientRect().height}px`);
  if (audioEl) root.style.setProperty('--cab-audio-h', `${audioEl.getBoundingClientRect().height}px`);
}
window.addEventListener('resize', syncChromeVars);
document.fonts?.ready?.then(syncChromeVars).catch(() => { /* ignore */ });

function loadGame(game) {
  const root = document.documentElement;
  root.style.setProperty('--cab-accent', game.accent || '#00E5FF');
  const rect = game.screenRect || { left: 22.5, top: 30.5, width: 55.0, height: 22.0 };
  root.style.setProperty('--scr-l', `${rect.left}%`);
  root.style.setProperty('--scr-t', `${rect.top}%`);
  root.style.setProperty('--scr-w', `${rect.width}%`);
  root.style.setProperty('--scr-h', `${rect.height}%`);

  document.title = `${game.title} — Cat Herding Arcade`;
  titleEl.textContent = game.title;
  unitEl.textContent = `CAB-${game.number}`;
  playTitle.textContent = game.title;
  playUnit.textContent = `CAB-${game.number}`;
  labelEl.textContent = game.label || 'ARCADE CABINET';
  blurbEl.textContent = game.blurb;

  playAspect = game.aspect ?? GAME_ASPECTS[game.slug] ?? (game.kind === 'nes-rom' ? 256 / 240 : null);
  const controls = resolveControls(game);
  const legend =
    game.controls?.preset === 'nes' || (game.kind === 'nes-rom' && !game.controls)
      ? NES_LEGEND
      : controlsLegend(game, controls);
  legendEl.replaceChildren();
  for (const [key, meaning] of legend) {
    const dt = document.createElement('dt');
    dt.textContent = key;
    const dd = document.createElement('dd');
    dd.textContent = meaning;
    legendEl.append(dt, dd);
  }
  playKeys.textContent = legend.map(([key]) => key).join(' · ');

  tagsEl.innerHTML = '';
  for (const tag of game.tags || []) {
    const li = document.createElement('li');
    li.textContent = tag;
    tagsEl.appendChild(li);
  }

  cabImg.src = game.cabinetArt || game.thumbnail;
  cabImg.alt = `${game.title} upright 1980s arcade cabinet`;

  const gamePath = `/${game.slug}/`;
  // Hiding the player's in-iframe bar leaves NES games without audio controls;
  // the cabinet bar is the single control surface for these games.
  nesAudioReady = game.kind === 'nes-rom' || game.controls?.preset === 'nes';
  audioEl.hidden = !nesAudioReady;
  if (nesAudioReady) renderAudio();
  syncChromeVars();
  pad.releaseAll(); // lift held keys in the old game before it unloads
  window.__cabinetReady = false; // never report ready for the previous game
  pendingReadySlug = game.slug;
  frameEl.src = gamePath;
  frameEl.title = `${game.title} playable arcade screen`;
  directLink.href = gamePath;

  if (game.repo && !game.private) {
    sourceLink.href = `https://github.com/${game.repo}`;
    sourceLink.hidden = false;
  } else {
    sourceLink.hidden = true;
  }

  switcherEl.value = game.slug;
  applyControls(game);
  applyRail();
  applyView();
  syncChromeVars();
  focusGame();

  const url = new URL(window.location.href);
  if (url.searchParams.get('game') !== game.slug) {
    url.searchParams.set('game', game.slug);
    window.history.replaceState({}, '', url);
  }
}

async function init() {
  // Signals to tests that metadata has arrived and the requested game's
  // iframe has loaded; the view classes alone are not sufficient.
  window.__cabinetReady = false;
  applyView();
  applyRail();
  const res = await fetch('/cabinet/games-meta.json');
  if (!res.ok) throw new Error(`games-meta.json HTTP ${res.status}`);
  const meta = await res.json();
  const games = meta.games || [];

  switcherEl.innerHTML = '';
  for (const g of games) {
    const opt = document.createElement('option');
    opt.value = g.slug;
    opt.textContent = g.title;
    switcherEl.appendChild(opt);
  }

  const requested = new URLSearchParams(window.location.search).get('game');
  const current =
    games.find((g) => g.slug === requested) ||
    games.find((g) => g.slug === meta.featured) ||
    games[0];

  if (current) loadGame(current);

  switcherEl.addEventListener('change', () => {
    const next = games.find((g) => g.slug === switcherEl.value);
    if (next) loadGame(next);
  });
}

crtBtn.addEventListener('click', () => {
  const on = document.body.classList.toggle('crt-on');
  crtBtn.setAttribute('aria-pressed', String(on));
});

fullBtn.addEventListener('click', () => {
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
    return;
  }
  // On touch screens go fullscreen with the controller, not just the CRT.
  const target = document.body.classList.contains('touch-ui') ? document.documentElement : screenEl;
  const req = target.requestFullscreen || target.webkitRequestFullscreen;
  Promise.resolve(req?.call(target))
    .then(() => {
      if (target === document.documentElement) screen.orientation?.lock?.('landscape').catch(() => {});
    })
    .catch(() => {});
});

frameEl.addEventListener('load', () => {
  pad.releaseAll();
  // The requested game's iframe is now loaded; only then is it safe to
  // measure or capture its screen.
  window.__cabinetReady = pendingReadySlug;
  pendingReadySlug = null;
  if (nesAudioReady) setTimeout(sendAudio, 0); // seed the new player's audio state
  try {
    frameEl.contentWindow?.focus();
  } catch {
    // Ignore cross-context focus errors
  }
});

init().catch((err) => {
  titleEl.textContent = 'Cabinet Offline';
  blurbEl.textContent = String(err);
});
