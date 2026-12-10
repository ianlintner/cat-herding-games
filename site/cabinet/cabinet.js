// Cat Herding Arcade — Squared-Up Cabinet Mode controller
import { createPad, resolveControls } from './pad.js';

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
}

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
  labelEl.textContent = game.label || 'ARCADE CABINET';
  blurbEl.textContent = game.blurb;

  tagsEl.innerHTML = '';
  for (const tag of game.tags || []) {
    const li = document.createElement('li');
    li.textContent = tag;
    tagsEl.appendChild(li);
  }

  cabImg.src = game.cabinetArt || game.thumbnail;
  cabImg.alt = `${game.title} upright 1980s arcade cabinet`;

  const gamePath = `/${game.slug}/`;
  pad.releaseAll(); // lift held keys in the old game before it unloads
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

  const url = new URL(window.location.href);
  if (url.searchParams.get('game') !== game.slug) {
    url.searchParams.set('game', game.slug);
    window.history.replaceState({}, '', url);
  }
}

async function init() {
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

viewBtn.addEventListener('click', () => {
  const fullCab = document.body.classList.toggle('full-cab');
  viewBtn.setAttribute('aria-pressed', String(fullCab));
  viewBtn.textContent = fullCab ? 'Zoom CRT' : 'Full Cab';
});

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
