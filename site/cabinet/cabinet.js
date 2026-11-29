// Cat Herding Arcade — Cabinet Mode controller
const titleEl = document.getElementById('cab-title');
const unitEl = document.getElementById('cab-unit');
const switcherEl = document.getElementById('cab-switcher');
const frameEl = document.getElementById('game-frame');
const bezelEl = document.getElementById('crt-bezel');
const leftImg = document.getElementById('pillar-img-left');
const rightImg = document.getElementById('pillar-img-right');
const labelEl = document.getElementById('cab-label');
const blurbEl = document.getElementById('cab-blurb');
const tagsEl = document.getElementById('cab-tags');
const directLink = document.getElementById('direct-link');
const sourceLink = document.getElementById('source-link');
const crtBtn = document.getElementById('btn-crt');
const dimBtn = document.getElementById('btn-dim');
const fullBtn = document.getElementById('btn-full');

function loadGame(game) {
  document.documentElement.style.setProperty('--cab-accent', game.accent || '#00E5FF');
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

  const artSrc = game.cabinetArt || game.thumbnail;
  leftImg.src = artSrc;
  leftImg.alt = `${game.title} arcade cabinet artwork`;
  rightImg.src = artSrc;
  rightImg.alt = `${game.title} arcade cabinet side panel`;

  const gamePath = `/${game.slug}/`;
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

crtBtn.addEventListener('click', () => {
  const on = document.body.classList.toggle('crt-on');
  crtBtn.setAttribute('aria-pressed', String(on));
});

dimBtn.addEventListener('click', () => {
  const dim = document.body.classList.toggle('lights-dim');
  dimBtn.setAttribute('aria-pressed', String(dim));
});

fullBtn.addEventListener('click', () => {
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  } else {
    bezelEl.requestFullscreen?.().catch(() => {});
  }
});

frameEl.addEventListener('load', () => {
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
