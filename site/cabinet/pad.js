// Cat Herding Arcade — on-screen arcade controller for touch screens.
//
// Every game runs same-origin inside the cabinet iframe, so the pad drives it by
// dispatching real KeyboardEvents into the iframe's own window. No game repo has
// to change: the NES player reads `event.code`, Phaser reads `event.keyCode`,
// hand-written games read `event.key`, and each synthetic event carries all three.

const NAMED_KEYS = {
  ArrowUp: ['ArrowUp', 38],
  ArrowDown: ['ArrowDown', 40],
  ArrowLeft: ['ArrowLeft', 37],
  ArrowRight: ['ArrowRight', 39],
  Enter: ['Enter', 13],
  Space: [' ', 32],
  Escape: ['Escape', 27],
  Tab: ['Tab', 9],
  Backspace: ['Backspace', 8],
  ShiftLeft: ['Shift', 16],
  ShiftRight: ['Shift', 16],
  ControlLeft: ['Control', 17],
};

/** KeyboardEvent.code -> { key, keyCode } for the codes a pad may send. */
export function keyInfo(code) {
  if (NAMED_KEYS[code]) return { key: NAMED_KEYS[code][0], keyCode: NAMED_KEYS[code][1] };
  let m = /^Key([A-Z])$/.exec(code);
  if (m) return { key: m[1].toLowerCase(), keyCode: m[1].charCodeAt(0) };
  m = /^Digit([0-9])$/.exec(code);
  if (m) return { key: m[1], keyCode: 48 + Number(m[1]) };
  return null;
}

/** Built-in layouts; games.json `controls` picks one or spells out its own. */
export const PRESETS = {
  nes: {
    stick: { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' },
    buttons: [
      { label: 'B', code: 'KeyZ' },
      { label: 'A', code: 'KeyX' },
    ],
    meta: [
      { label: 'Select', code: 'ShiftRight' },
      { label: 'Start', code: 'Enter' },
    ],
    aspect: 256 / 240,
  },
};

/** Resolve a game's `controls` entry into a full layout, or null for tap-only games. */
export function resolveControls(game) {
  const c = game.controls ?? (game.kind === 'nes-rom' ? { preset: 'nes' } : null);
  if (!c || c.pad === false) return null;
  const base = c.preset ? PRESETS[c.preset] : {};
  const stick = c.stick === null ? null : (c.stick ?? base.stick ?? null);
  const layout = {
    stick,
    buttons: c.buttons ?? base.buttons ?? [],
    meta: c.meta ?? base.meta ?? [],
    aspect: c.aspect ?? base.aspect ?? null,
  };
  if (!layout.stick && !layout.buttons.length && !layout.meta.length) return null;
  return layout;
}

export function createPad({ padEl, stickEl, knobEl, buttonsEl, metaEl, getFrame }) {
  const held = new Map(); // code -> number of sources holding it

  function send(code, down) {
    const info = keyInfo(code);
    const frame = getFrame();
    if (!info || !frame) return;
    let win;
    let doc;
    try {
      win = frame.contentWindow;
      doc = win.document;
    } catch {
      return; // cross-origin or not loaded yet
    }
    const Ctor = win.KeyboardEvent || KeyboardEvent;
    const ev = new Ctor(down ? 'keydown' : 'keyup', {
      key: info.key,
      code,
      bubbles: true,
      cancelable: true,
      composed: true,
    });
    // keyCode/which are read-only legacy fields that the constructor ignores.
    Object.defineProperty(ev, 'keyCode', { get: () => info.keyCode });
    Object.defineProperty(ev, 'which', { get: () => info.keyCode });
    const active = doc.activeElement;
    const target =
      active && active !== doc.body && active !== doc.documentElement
        ? active
        : doc.querySelector('canvas') || doc.body || doc;
    target.dispatchEvent(ev);
  }

  function press(code) {
    const n = held.get(code) ?? 0;
    held.set(code, n + 1);
    if (n === 0) {
      send(code, true);
      navigator.vibrate?.(8);
    }
  }

  function release(code) {
    const n = held.get(code) ?? 0;
    if (n <= 1) {
      held.delete(code);
      if (n === 1) send(code, false);
    } else {
      held.set(code, n - 1);
    }
  }

  function releaseAll() {
    for (const code of held.keys()) send(code, false);
    held.clear();
    stickDirs = new Set();
    stickPointer = null;
    knobEl.style.transform = '';
    for (const el of padEl.querySelectorAll('.down')) el.classList.remove('down');
    buttonPointers.clear();
  }

  /* ---------- analog-feel 8-way stick ---------- */
  let layout = null;
  let stickDirs = new Set();
  let stickPointer = null;

  function stickUpdate(e) {
    const r = stickEl.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const radius = r.width / 2;
    let dx = e.clientX - cx;
    let dy = e.clientY - cy;
    const dist = Math.hypot(dx, dy);
    const next = new Set();
    if (dist > radius * 0.22) {
      const a = (Math.atan2(dy, dx) * 180) / Math.PI; // 0 = right, 90 = down
      if (a > -67.5 && a < 67.5) next.add(layout.stick.right);
      if (a > 22.5 && a < 157.5) next.add(layout.stick.down);
      if (a > 112.5 || a < -112.5) next.add(layout.stick.left);
      if (a > -157.5 && a < -22.5) next.add(layout.stick.up);
    }
    for (const code of stickDirs) if (!next.has(code)) release(code);
    for (const code of next) if (!stickDirs.has(code)) press(code);
    stickDirs = next;
    const max = radius * 0.42;
    if (dist > max) {
      dx = (dx / dist) * max;
      dy = (dy / dist) * max;
    }
    knobEl.style.transform = `translate(${dx}px, ${dy}px)`;
    for (const dir of ['up', 'down', 'left', 'right']) {
      stickEl.classList.toggle(`dir-${dir}`, next.has(layout.stick[dir]));
    }
  }

  function stickEnd() {
    for (const code of stickDirs) release(code);
    stickDirs = new Set();
    stickPointer = null;
    knobEl.style.transform = '';
    stickEl.classList.remove('dir-up', 'dir-down', 'dir-left', 'dir-right', 'active');
  }

  stickEl.addEventListener('pointerdown', (e) => {
    if (!layout?.stick || stickPointer !== null) return;
    e.preventDefault();
    stickPointer = e.pointerId;
    stickEl.setPointerCapture?.(e.pointerId);
    stickEl.classList.add('active');
    stickUpdate(e);
  });
  stickEl.addEventListener('pointermove', (e) => {
    if (e.pointerId === stickPointer) stickUpdate(e);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    stickEl.addEventListener(type, (e) => {
      if (e.pointerId === stickPointer) stickEnd();
    });
  }

  /* ---------- buttons: multi-touch, slide a thumb from one to the next ---------- */
  const buttonPointers = new Map(); // pointerId -> button element

  function buttonAt(x, y) {
    const el = document.elementFromPoint(x, y)?.closest?.('[data-code]');
    return el && padEl.contains(el) && !el.closest('.pad-stick') ? el : null;
  }

  function setButton(pointerId, el) {
    const prev = buttonPointers.get(pointerId) ?? null;
    if (prev === el) return;
    if (prev) {
      prev.classList.remove('down');
      release(prev.dataset.code);
    }
    if (el) {
      el.classList.add('down');
      press(el.dataset.code);
      buttonPointers.set(pointerId, el);
    } else {
      buttonPointers.delete(pointerId);
    }
  }

  for (const zone of [buttonsEl, metaEl]) {
    zone.addEventListener('pointerdown', (e) => {
      const el = buttonAt(e.clientX, e.clientY);
      if (!el) return;
      e.preventDefault();
      zone.setPointerCapture?.(e.pointerId);
      setButton(e.pointerId, el);
    });
    zone.addEventListener('pointermove', (e) => {
      if (!buttonPointers.has(e.pointerId)) return;
      setButton(e.pointerId, buttonAt(e.clientX, e.clientY) ?? buttonPointers.get(e.pointerId));
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      zone.addEventListener(type, (e) => setButton(e.pointerId, null));
    }
  }

  padEl.addEventListener('contextmenu', (e) => e.preventDefault());

  function makeButton(def, cls) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.dataset.code = def.code;
    b.textContent = def.label;
    if (def.label.length > 2) b.dataset.long = '';
    b.setAttribute('aria-label', def.aria ?? def.label);
    return b;
  }

  function configure(next) {
    releaseAll();
    layout = next;
    buttonsEl.replaceChildren();
    metaEl.replaceChildren();
    if (!layout) return;
    stickEl.hidden = !layout.stick;
    layout.buttons.forEach((def, i) => {
      const b = makeButton(def, 'pad-btn');
      b.style.setProperty('--i', String(i));
      buttonsEl.appendChild(b);
    });
    buttonsEl.dataset.count = String(layout.buttons.length);
    for (const def of layout.meta) metaEl.appendChild(makeButton(def, 'pad-meta-btn'));
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) releaseAll();
  });
  // No window 'blur' release: tapping the game screen focuses the iframe and
  // blurs this window, and that must not drop a stick the other thumb holds.

  return { configure, releaseAll, press, release };
}
