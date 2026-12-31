// The arcade floor: the filter buttons and the moving preview on each screen.
const chips = [...document.querySelectorAll('.filter-chip')];
const cards = [...document.querySelectorAll('article.card')];
const count = document.querySelector('.filter-count');

/* ---------- Filters ---------- */

const show = (filter) => {
  let visible = 0;
  for (const card of cards) {
    card.hidden = filter !== 'All' && !card.dataset.filters.split('|').includes(filter);
    if (!card.hidden) visible++;
  }
  for (const chip of chips) chip.setAttribute('aria-pressed', String(chip.dataset.filter === filter));
  return visible;
};

// ?show=nes keeps the choice in the address, so Back from a game returns to the
// same view and a filtered floor can be shared.
const asked = new URLSearchParams(location.search).get('show')?.toLowerCase();
const start = chips.find((chip) => chip.dataset.filter.toLowerCase() === asked);
if (start) show(start.dataset.filter);

for (const chip of chips) {
  chip.addEventListener('click', () => {
    const filter = chip.dataset.filter;
    const visible = show(filter);
    count.textContent = `${visible} ${visible === 1 ? 'game' : 'games'} showing`;
    const url = new URL(location.href);
    if (filter === 'All') url.searchParams.delete('show');
    else url.searchParams.set('show', filter.toLowerCase());
    history.replaceState(null, '', url);
  });
}

/* ---------- Moving previews ---------- */

// Point at a cabinet, or reach it with the keyboard, and its screen plays a few
// seconds of the game. The clip is only downloaded then. A visitor who asks for
// reduced motion or for less data gets none, and one that is running stops.
const lessMotion = matchMedia('(prefers-reduced-motion: reduce)');
// WebKit may send a mouse pointerenter when a tap moves a card under the finger.
// Check for any hover device so a tablet with a mouse keeps its previews.
const canHover = matchMedia('(any-hover: hover)');
const wantsLess = () => lessMotion.matches || Boolean(navigator.connection?.saveData);
const stops = [];
const stopIfAsked = () => {
  if (wantsLess()) for (const stop of stops) stop();
};
lessMotion.addEventListener('change', stopIfAsked);
navigator.connection?.addEventListener?.('change', stopIfAsked);
const REST_MS = 120; // sweeping the mouse across the floor starts nothing

for (const card of cards) {
  const screen = card.querySelector('.screen');
  if (!screen.dataset.clip) continue;
  let timer = 0;
  let clip = null;

  const play = () => {
    if (clip || wantsLess()) return;
    clip = document.createElement('video');
    clip.muted = true;
    clip.loop = true;
    clip.playsInline = true;
    clip.disablePictureInPicture = true;
    clip.addEventListener('playing', ({ target }) => target.classList.add('is-on'), { once: true });
    clip.src = screen.dataset.clip;
    screen.append(clip);
    clip.play().catch(() => {}); // the picture stays when a browser refuses
  };
  const stop = () => {
    clearTimeout(timer);
    clip?.remove();
    clip = null;
  };
  stops.push(stop);

  card.addEventListener('pointerenter', (e) => {
    if (e.pointerType === 'mouse' && canHover.matches) timer = setTimeout(play, REST_MS);
  });
  card.addEventListener('pointerleave', () => {
    clearTimeout(timer);
    if (!card.querySelector(':focus-visible')) stop();
  });
  card.addEventListener('focusin', (e) => {
    if (e.target.matches(':focus-visible')) play();
  });
  card.addEventListener('focusout', (e) => {
    if (!card.contains(e.relatedTarget) && !card.matches(':hover')) stop();
  });
}
