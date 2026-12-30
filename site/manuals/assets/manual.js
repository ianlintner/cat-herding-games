// Retro NES-style instruction booklet viewer.
// Renders site/manuals/<slug>/manual.json (see SCHEMA.md) as a flip-through booklet.

const PW = 540; // logical page width (px)
const PH = 760; // logical page height (px)
const FLIP_MS = 650;

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const rich = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

function h(tag, attrs = {}, html = '') {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  if (html) el.innerHTML = html;
  return el;
}

// ───────────────────────── data ─────────────────────────
let library = [];
const cache = new Map();

async function loadLibrary() {
  const res = await fetch('manuals.json', { cache: 'no-cache' });
  library = (await res.json()).manuals;
}

async function loadManual(slug) {
  if (cache.has(slug)) return cache.get(slug);
  const res = await fetch(`${slug}/manual.json`, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`manual ${slug}: ${res.status}`);
  const m = await res.json();
  m.base = `${slug}/`;
  m.pages = buildPageList(m);
  await preload(m);
  cache.set(slug, m);
  return m;
}

// Decode every image once so fit() measures real heights.
async function preload(m) {
  const srcs = new Set();
  const walk = (o) => {
    if (Array.isArray(o)) return o.forEach(walk);
    if (o && typeof o === 'object') {
      if (o.kind === 'img' && o.src) srcs.add(assetSrc(m, o.src));
      if (o.kind === 'art') srcs.add(artSrc(m, o.id));
      if (o.art) srcs.add(artSrc(m, o.art));
      if (o.img) srcs.add(assetSrc(m, o.img));
      Object.values(o).forEach(walk);
    }
  };
  walk(m.pages);
  srcs.add(artSrc(m, (m.cover && m.cover.art) || 'cover'));
  await Promise.all(
    [...srcs].map(
      (u) =>
        new Promise((res) => {
          const i = new Image();
          i.onload = i.onerror = () => res();
          i.src = u;
        }),
    ),
  );
}

// Full ordered page list: cover, welcome, contents, author pages, back cover.
function buildPageList(m) {
  const pages = [{ type: 'cover' }, { type: 'welcome' }, { type: 'contents' }];
  for (const p of m.pages || []) pages.push({ type: 'content', ...p });
  // keep an even count so the back cover sits alone on the left of the last spread
  if (pages.length % 2 === 0) pages.push({ type: 'notes' });
  pages.push({ type: 'back' });
  return pages;
}

// ───────────────────────── rendering ─────────────────────────
const artSrc = (m, id) => `${m.base}art/${id}.webp`;
const assetSrc = (m, src) => (/^(https?:|\/)/.test(src) ? src : m.base + src);

function imgTag(src, alt, cls, zoomCaption) {
  return `<img class="${cls}" src="${esc(src)}" alt="${esc(alt)}" loading="eager" decoding="async" data-zoom="${esc(
    zoomCaption ?? alt,
  )}" />`;
}

function themeVars(m) {
  const t = m.theme || {};
  return {
    '--primary': t.primary || '#d8282f',
    '--secondary': t.secondary || '#1d4fa8',
    '--accent': t.accent || '#ffd23f',
    '--paper': t.paper || '#fbf4e2',
  };
}

function seal(size = 96) {
  // Parody quality seal (no Nintendo marks).
  const pts = [];
  for (let i = 0; i < 32; i++) {
    const a = (i / 32) * Math.PI * 2;
    const r = i % 2 ? 44 : 49;
    pts.push(`${50 + r * Math.cos(a)},${50 + r * Math.sin(a)}`);
  }
  return `<svg class="seal" width="${size}" height="${size}" viewBox="0 0 100 100" role="img" aria-label="Lintner Lab Seal of Quality">
    <polygon points="${pts.join(' ')}" fill="#f2c230" stroke="#8a5a00" stroke-width="1.2"/>
    <circle cx="50" cy="50" r="36" fill="#fff6c9" stroke="#8a5a00" stroke-width="1.5"/>
    <circle cx="50" cy="50" r="30" fill="none" stroke="#8a5a00" stroke-width=".8" stroke-dasharray="2 2"/>
    <defs><path id="sealArc" d="M 22 50 A 28 28 0 0 1 78 50"/><path id="sealArc2" d="M 24 52 A 26 26 0 0 0 76 52"/></defs>
    <text font-size="7.2" font-weight="900" fill="#6b3f00" letter-spacing=".6"><textPath href="#sealArc" startOffset="50%" text-anchor="middle">LINTNER LAB</textPath></text>
    <text font-size="6" font-weight="900" fill="#6b3f00" letter-spacing=".4"><textPath href="#sealArc2" startOffset="50%" text-anchor="middle">SEAL OF QUALITY</textPath></text>
    <text x="50" y="49" font-size="9" text-anchor="middle" font-weight="900" fill="#b0141c">OFFICIAL</text>
    <text x="50" y="60" font-size="12" text-anchor="middle">🐾</text>
  </svg>`;
}

function controllerSVG() {
  const marks = [
    [1, 66, 64],
    [2, 133, 98],
    [3, 167, 98],
    [4, 215, 84],
    [5, 257, 84],
  ];
  return `<svg class="pad-svg" viewBox="0 0 300 160" role="img" aria-label="Controller diagram">
    <g transform="translate(0 28)">
    <rect x="2" y="2" width="296" height="126" rx="8" fill="#c9c9c9" stroke="#222" stroke-width="2"/>
    <rect x="14" y="14" width="272" height="102" rx="4" fill="#1b1b1b"/>
    <rect x="22" y="22" width="256" height="86" rx="2" fill="none" stroke="#8a8a8a" stroke-width="1"/>
    <g transform="translate(66 66)">
      <rect x="-10" y="-30" width="20" height="60" rx="2" fill="#3a3a3a" stroke="#777"/>
      <rect x="-30" y="-10" width="60" height="20" rx="2" fill="#3a3a3a" stroke="#777"/>
      <rect x="-9" y="-9" width="18" height="18" fill="#3a3a3a"/>
      <circle r="5" fill="#222"/>
      <path d="M0 -26 l-4 6 h8z M0 26 l-4 -6 h8z M-26 0 l6 -4 v8z M26 0 l-6 -4 v8z" fill="#9a9a9a"/>
    </g>
    <rect x="118" y="40" width="64" height="8" rx="4" fill="#bdbdbd"/>
    <rect x="118" y="56" width="64" height="8" rx="4" fill="#bdbdbd"/>
    <rect x="122" y="70" width="22" height="9" rx="4.5" fill="#333" stroke="#777"/>
    <rect x="156" y="70" width="22" height="9" rx="4.5" fill="#333" stroke="#777"/>
    <text x="133" y="92" font-size="7" fill="#e33" text-anchor="middle" font-weight="700">SELECT</text>
    <text x="167" y="92" font-size="7" fill="#e33" text-anchor="middle" font-weight="700">START</text>
    <rect x="198" y="52" width="34" height="34" rx="4" fill="#dcdcdc"/><circle cx="215" cy="69" r="13" fill="#d8282f" stroke="#7a0b0f" stroke-width="1.5"/>
    <rect x="240" y="52" width="34" height="34" rx="4" fill="#dcdcdc"/><circle cx="257" cy="69" r="13" fill="#d8282f" stroke="#7a0b0f" stroke-width="1.5"/>
    <text x="215" y="100" font-size="9" fill="#e33" text-anchor="middle" font-weight="900">B</text>
    <text x="257" y="100" font-size="9" fill="#e33" text-anchor="middle" font-weight="900">A</text>
    </g>
    ${marks
      .map(
        ([n, x, y]) => `<line x1="${x}" y1="20" x2="${x}" y2="${y}" stroke="#000" stroke-width="1.5" stroke-dasharray="3 2"/>
      <circle cx="${x}" cy="12" r="9" style="fill:var(--primary)" stroke="#000" stroke-width="1.5"/>
      <text x="${x}" y="16" text-anchor="middle" font-family="PressStart, monospace" font-size="9" fill="#fff">${n}</text>`,
      )
      .join('')}
  </svg>`;
}

function renderBlock(m, b) {
  switch (b.kind) {
    case 'h':
      return `<h3 class="b-h">${rich(b.text)}</h3>`;
    case 'p':
      return `<p class="b-p">${rich(b.text)}</p>`;
    case 'list': {
      const tag = b.ordered ? 'ol' : 'ul';
      return `<${tag} class="b-list">${(b.items || []).map((i) => `<li>${rich(i)}</li>`).join('')}</${tag}>`;
    }
    case 'img': {
      const frame = b.frame || 'screenshot';
      const imageClass = m.browser && frame === 'screenshot' ? 'web-shot' : 'pix';
      return `<figure class="b-img frame-${esc(frame)}">${imgTag(assetSrc(m, b.src), b.caption || '', imageClass, b.caption)}${
        b.caption ? `<figcaption>${rich(b.caption)}</figcaption>` : ''
      }${frame === 'map' ? '<span class="zoom-hint">🔍 TAP TO ZOOM</span>' : ''}</figure>`;
    }
    case 'art':
      return `<figure class="b-art ${b.float ? 'float-' + esc(b.float) : ''}">${imgTag(artSrc(m, b.id), b.caption || '', 'art')}${
        b.caption ? `<figcaption>${rich(b.caption)}</figcaption>` : ''
      }</figure>`;
    case 'controller': {
      const bt = b.buttons || {};
      const rows = [
        ['1', 'Control Pad', bt.dpad],
        ['2', 'SELECT', bt.select],
        ['3', 'START', bt.start],
        ['4', 'B Button', bt.b],
        ['5', 'A Button', bt.a],
      ].filter((r) => r[2]);
      return `<div class="b-controller">${controllerSVG()}<dl>${rows
        .map(([n, k, v]) => `<div><dt><span class="num">${n}</span>${k}</dt><dd>${rich(v)}</dd></div>`)
        .join('')}</dl>${b.note ? `<p class="b-note">${rich(b.note)}</p>` : ''}</div>`;
    }
    case 'grid': {
      const raw = Number(b.cols);
      const fallbackCols = (b.items || []).length > 4 ? 3 : 2;
      const cols = Number.isInteger(raw) && raw >= 1 && raw <= 6 ? raw : fallbackCols;
      return `<div class="b-grid cols-${cols}">${(b.items || [])
        .map((it) => {
          const pic = it.art
            ? imgTag(artSrc(m, it.art), it.name, 'art')
            : it.img
              ? imgTag(assetSrc(m, it.img), it.name, 'pix')
              : '';
          return `<div class="g-item">${pic ? `<div class="g-pic">${pic}</div>` : ''}<div class="g-name">${esc(
            it.name,
          )}</div><div class="g-text">${rich(it.text)}</div></div>`;
        })
        .join('')}</div>`;
    }
    case 'table':
      return `<table class="b-table"><thead><tr>${(b.head || []).map((c) => `<th>${rich(c)}</th>`).join('')}</tr></thead><tbody>${(
        b.rows || []
      )
        .map((r) => `<tr>${r.map((c) => `<td>${rich(c)}</td>`).join('')}</tr>`)
        .join('')}</tbody></table>`;
    case 'callout': {
      const icon = { tip: '★', warning: '!', note: 'i' }[b.tone] || '★';
      const title = b.title || { tip: 'HOT TIP!', warning: 'WARNING!', note: 'NOTE' }[b.tone] || 'TIP';
      return `<aside class="b-callout tone-${esc(b.tone || 'tip')}"><span class="c-icon">${icon}</span><div><b>${rich(
        title,
      )}</b> ${rich(b.text)}</div></aside>`;
    }
    case 'spacer':
      return '<div class="b-spacer"></div>';
    default:
      return '';
  }
}

function pageShell(m, cls, inner, num) {
  const el = h('article', { class: `page ${cls}` });
  for (const [k, v] of Object.entries(themeVars(m))) el.style.setProperty(k, v);
  el.innerHTML = inner + (num ? `<footer class="folio"><span>${num}</span></footer>` : '');
  return el;
}

function renderPage(m, idx) {
  const p = m.pages[idx];
  if (!p) return null;
  const num = idx; // cover is 0; inner pages numbered from 1 like real booklets
  switch (p.type) {
    case 'cover':
      return renderCover(m);
    case 'back':
      return renderBack(m);
    case 'welcome': {
      const intro = m.browser
        ? `<p class="thanks">${esc(m.browser.intro)}</p>
          <div class="precautions"><h3>BEFORE YOU PLAY</h3><ol>${m.browser.tips
            .map((tip) => `<li>${esc(tip)}</li>`)
            .join('')}</ol></div>`
        : `<p class="thanks">Thank you for selecting the <b>${esc(m.publisher || 'Lintner Lab Games')}</b>
          <i>“${esc(m.title)}”</i> Game Pak for your 8-bit home entertainment system.</p>
          <p class="b-p">Please read this instruction booklet thoroughly to ensure maximum enjoyment of your new game.
          Then save this booklet for future reference. (Or at least keep it away from the cat.)</p>
          <div class="precautions"><h3>PRECAUTIONS</h3><ol>
            <li>This is a high precision game. Do not store it in places that are very hot or cold. Never hit it or drop it. Do not take it apart.</li>
            <li>Avoid touching the connectors. Do not get them wet or dirty. Doing so may damage the game.</li>
            <li>Do not clean with benzene, paint thinner, alcohol or other such solvents.</li>
            <li>Do not let cats sleep on the cartridge slot, however warm it may be.</li>
          </ol></div>`;
      return pageShell(
        m,
        'inner welcome',
        `<div class="page-body">
          ${intro}
          <div class="advisory"><b>ADVISORY</b> — Read before using your entertainment system. A very small portion of the
          population may experience epileptic seizures when viewing certain kinds of flashing lights or patterns.
          If you experience dizziness, altered vision or muscle twitching while playing, stop immediately and consult your doctor.</div>
          <div class="welcome-meta"><span>${esc(m.players || '1 Player')}</span><span>${esc(m.model || '')}</span></div>
        </div>`,
        num,
      );
    }
    case 'contents': {
      const items = m.pages
        .map((pg, i) => ({ pg, i }))
        .filter(({ pg }) => pg.type === 'content')
        .map(
          ({ pg, i }) =>
            `<li><a href="#/${esc(m.slug)}/${i}" data-goto="${i}"><span>${esc(pg.title)}</span><i></i><b>${i}</b></a></li>`,
        )
        .join('');
      return pageShell(
        m,
        'inner contents',
        `<header class="banner banner-secondary"><h2>CONTENTS</h2></header><div class="page-body"><ol class="toc">${items}</ol></div>`,
        num,
      );
    }
    case 'notes':
      return pageShell(
        m,
        'inner notes',
        `<header class="banner banner-accent"><h2>NOTES</h2></header><div class="page-body">
          <p class="b-p">Use this page to jot down passwords, high scores, secret routes and the names of every cat who helped.</p>
          <div class="ruled"></div></div>`,
        num,
      );
    default: {
      const banner = p.banner || 'primary';
      const body = (p.blocks || []).map((b) => renderBlock(m, b)).join('');
      return pageShell(
        m,
        'inner content',
        `<header class="banner banner-${esc(banner)}"><h2>${esc(p.title)}</h2></header><div class="page-body">${body}</div>`,
        num,
      );
    }
  }
}

function renderCover(m) {
  const series = (m.genre || 'Action').toUpperCase();
  const fallback = assetSrc(m, (m.cover && m.cover.fallback) || 'img/title.png');
  return pageShell(
    m,
    'cover',
    `<div class="cover-grid"></div>
     <div class="cover-top"><span class="series"><i></i>${esc(series)} SERIES</span><span class="sys">${m.browser ? 'WEB EDITION' : '8-BIT HOMEBREW'}</span></div>
     <div class="cover-art"><img class="art" src="${esc(artSrc(m, (m.cover && m.cover.art) || 'cover'))}" alt="${esc(
       m.title,
     )} cover art" data-zoom="${esc(m.title)}" data-fallback="${esc(fallback)}" data-fallback-class="pix" /></div>
     <h1 class="cover-title"><span>${esc(m.title)}</span></h1>
     ${m.cover && m.cover.tagline ? `<p class="cover-tag">${esc(m.cover.tagline)}</p>` : ''}
     <div class="cover-bottom"><div class="booklet">INSTRUCTION BOOKLET<small>${esc(m.model || '')}</small></div>${seal(92)}</div>`,
  );
}

function renderBack(m) {
  return pageShell(
    m,
    'back',
    `<div class="cover-grid"></div><div class="back-inner">
      <div class="back-logo">${esc(m.publisher || 'Lintner Lab Games')}</div>
      <p>${esc(m.title)} © ${new Date().getFullYear()} ${esc(m.publisher || 'Lintner Lab Games')}. ${m.browser
        ? 'Play the browser edition at Cat Herding Games.'
        : 'Homebrew software for 8-bit hardware. Not affiliated with, endorsed or licensed by any console manufacturer.'}</p>
      ${seal(110)}
      <div class="barcode" aria-hidden="true">${Array.from({ length: 38 }, (_, i) => `<i style="width:${1 + ((i * 7) % 4)}px"></i>`).join('')}</div>
      <p class="printed">PRINTED IN THE LAB · ${esc(m.model || '')}</p>
    </div>`,
  );
}

// Shrink text until a page fits its fixed height.
function fit(el) {
  const host = $('#measure');
  host.appendChild(el);
  const body = el.querySelector('.page-body');
  if (body) {
    const steps = [1, 0.94, 0.88, 0.82, 0.76, 0.7, 0.64, 0.58, 0.52];
    for (const s of steps) {
      el.style.setProperty('--fs', s);
      if (body.scrollHeight <= body.clientHeight + 1) break;
    }
    if (body.scrollHeight > body.clientHeight + 1) el.classList.add('overflowing');
  }
  host.removeChild(el);
  return el;
}

// ───────────────────────── reader ─────────────────────────
const state = { m: null, idx: 0, busy: false, spread: true };
let flipTimer;
const book = $('#book');

// Handle cover-art fallback without building JavaScript from JSON strings.
// Capture on the document so shelf covers (outside #book) are covered too.
document.addEventListener(
  'error',
  (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement)) return;
    const fallback = img.dataset.fallback;
    if (!fallback || img.dataset.fallbackApplied) {
      if (img.hasAttribute('data-zoom')) img.classList.add('missing');
      return;
    }
    img.dataset.fallbackApplied = '1';
    img.src = fallback;
    if (img.dataset.fallbackClass) img.classList.add(img.dataset.fallbackClass);
  },
  true,
);
const stage = $('#stage');

function isSpread() {
  return innerWidth / Math.max(innerHeight - 110, 1) > 1.05 && innerWidth >= 760;
}

// In spread mode the view anchor is the left page index of a spread: -1|1|3|5...
function spreadOf(i) {
  return i === 0 ? [null, 0] : i % 2 ? [i, i + 1] : [i - 1, i];
}

function pageEl(i) {
  const m = state.m;
  if (i === null || i < 0 || i >= m.pages.length) return blank();
  return fit(renderPage(m, i));
}
function blank() {
  return h('div', { class: 'page blank' });
}

function slot(side, el) {
  const s = h('div', { class: `slot slot-${side}` });
  s.appendChild(el);
  return s;
}

function layout() {
  state.spread = isSpread();
  const w = state.spread ? PW * 2 : PW;
  const availW = stage.clientWidth - 16;
  const availH = stage.clientHeight - 16;
  const scale = Math.min(availW / w, availH / PH);
  book.style.width = `${w}px`;
  book.style.height = `${PH}px`;
  book.style.transform = `scale(${scale})`;
  book.classList.toggle('single', !state.spread);
  state.scale = scale;
}

function centre(closedFront, closedBack) {
  const off = state.spread ? (PW * state.scale) / 2 : 0;
  book.style.translate = closedFront ? `${-off}px 0` : closedBack ? `${off}px 0` : '0 0';
}

function draw() {
  layout();
  book.replaceChildren();
  const i = state.idx;
  if (state.spread) {
    const [l, r] = spreadOf(i);
    book.append(slot('left', l === null ? blank() : pageEl(l)), slot('right', r >= state.m.pages.length ? blank() : pageEl(r)));
    book.classList.toggle('closed-front', l === null);
    book.classList.toggle('closed-back', r >= state.m.pages.length);
    centre(l === null, r >= state.m.pages.length);
  } else {
    book.classList.remove('closed-front', 'closed-back');
    centre(false, false);
    book.append(slot('right', pageEl(i)));
  }
  updateChrome();
}

function updateChrome() {
  const n = state.m.pages.length;
  let label;
  if (state.spread) {
    const [l, r] = spreadOf(state.idx);
    label = l === null ? 'COVER' : r >= n ? 'BACK' : `${l}–${r} / ${n - 1}`;
  } else label = state.idx === 0 ? 'COVER' : state.idx === n - 1 ? 'BACK' : `${state.idx} / ${n - 1}`;
  $('.page-label').textContent = label;
  const scrub = $('#scrub');
  scrub.max = String(n - 1);
  scrub.value = String(state.idx);
  const hash = `#/${state.m.slug}/${state.idx}`;
  if (location.hash !== hash) history.replaceState(null, '', hash);
}

function normalise(i) {
  const n = state.m.pages.length;
  i = Math.max(0, Math.min(n - 1, i));
  if (state.spread && i > 0 && i % 2 === 0) i -= 1; // anchor on left page
  return i;
}

function go(target, animate = true) {
  if (state.busy) return;
  const from = normalise(state.idx);
  const to = normalise(target);
  if (to === from) return;
  if (!animate || reduceMotion) {
    state.idx = to;
    draw();
    return;
  }
  flip(from, to);
}

function step(dir) {
  const i = normalise(state.idx);
  if (state.spread) go(dir > 0 ? (i === 0 ? 1 : i + 2) : i === 1 ? 0 : i - 2);
  else go(i + dir);
}

function flip(from, to) {
  state.busy = true;
  const fwd = to > from;
  const n = state.m.pages.length;
  layout();
  book.replaceChildren();
  let leaf;
  if (state.spread) {
    const [fl, fr] = spreadOf(from);
    const [tl, tr] = spreadOf(to);
    const left = fwd ? fl : tl;
    const right = fwd ? tr : fr;
    book.append(
      slot('left', left === null ? blank() : pageEl(left)),
      slot('right', right >= n ? blank() : pageEl(right)),
    );
    const front = fwd ? fr : fl;
    const back = fwd ? tl : tr;
    leaf = h('div', { class: `leaf ${fwd ? 'leaf-right' : 'leaf-left'}` });
    const fa = h('div', { class: 'face face-front' });
    const fb = h('div', { class: 'face face-back' });
    fa.appendChild(front === null || front >= n ? blank() : pageEl(front));
    fb.appendChild(back === null || back >= n ? blank() : pageEl(back));
    leaf.append(fa, fb);
    book.classList.toggle('closed-front', (fwd ? fl : tl) === null);
    book.classList.toggle('closed-back', (fwd ? tr : fr) >= n);
    centre(false, false);
  } else {
    book.append(slot('right', pageEl(fwd ? to : from)));
    leaf = h('div', { class: `leaf leaf-right single-leaf` });
    const fa = h('div', { class: 'face face-front' });
    const fb = h('div', { class: 'face face-back' });
    fa.appendChild(pageEl(fwd ? from : to));
    fb.appendChild(blank());
    leaf.append(fa, fb);
    if (!fwd) leaf.classList.add('reverse');
  }
  book.appendChild(leaf);
  leaf.getBoundingClientRect();
  leaf.classList.add('turning');
  flipTimer = setTimeout(() => {
    state.idx = to;
    state.busy = false;
    draw();
  }, FLIP_MS + 20);
}

// ───────────────────────── shelf ─────────────────────────
async function showShelf() {
  clearTimeout(flipTimer);
  state.busy = false;
  state.m = null;
  book.replaceChildren();
  $('#reader').hidden = true;
  $('.book-controls').hidden = true;
  $('#shelf').hidden = false;
  document.title = 'Game Manuals · Cat Herding Games';
  const row = $('#shelf-row');
  if (row.childElementCount) return;
  for (const entry of library) {
    let m;
    try {
      m = await loadManual(entry.slug);
    } catch (e) {
      console.warn(e);
      continue;
    }
    const noteId = entry.shelfNote ? `shelf-note-${entry.slug}` : undefined;
    const label = entry.shelfNote
      ? `Open the ${m.title} manual. ${entry.shelfNote}`
      : `Open the ${m.title} manual`;
    const a = h('a', {
      class: 'shelf-item',
      href: `#/${entry.slug}/0`,
      'aria-label': label,
      'aria-describedby': noteId,
    });
    const wrap = h('div', { class: 'shelf-cover' });
    const cover = renderCover(m);
    wrap.appendChild(cover);
    a.append(wrap, h('span', { class: 'shelf-name' }, esc(m.title)));
    if (entry.shelfNote) a.append(h('span', { class: 'shelf-note', id: noteId }, esc(entry.shelfNote)));
    row.appendChild(a);
  }
}

async function showBook(slug, page) {
  // Only slugs advertised by manuals.json may be fetched.
  if (!library.some((entry) => entry.slug === slug)) {
    location.hash = '#/';
    return;
  }
  let m;
  try {
    m = await loadManual(slug);
  } catch {
    location.hash = '#/';
    return;
  }
  $('#shelf').hidden = true;
  $('#reader').hidden = false;
  $('.book-controls').hidden = false;
  document.title = `${m.title} — Instruction Booklet`;
  const changed = state.m !== m;
  state.m = m;
  const target = Number.isFinite(page) ? page : 0;
  if (changed) {
    state.idx = 0;
    layout();
    state.idx = normalise(target);
    draw();
  } else if (normalise(target) !== normalise(state.idx)) go(target);
}

function route() {
  const [, slug, page] = location.hash.match(/^#\/([^/]+)(?:\/(\d+))?/) || [];
  if (slug) showBook(slug, page === undefined ? 0 : Number(page));
  else showShelf();
}

// ───────────────────────── events ─────────────────────────
document.addEventListener('click', (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act) {
    if (act === 'next') step(1);
    else if (act === 'prev') step(-1);
    else if (act === 'first') go(0);
    else if (act === 'last') go(state.m.pages.length - 1);
    else if (act === 'toc') go(2);
    else if (act === 'fullscreen') {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen?.();
    }
    return;
  }
  const gotoEl = e.target.closest('[data-goto]');
  if (gotoEl && book.contains(gotoEl)) {
    e.preventDefault();
    go(Number(gotoEl.dataset.goto));
    return;
  }
  const z = e.target.closest('img[data-zoom]');
  if (z && book.contains(z) && !z.classList.contains('missing')) {
    openLightbox(z.currentSrc || z.src, z.dataset.zoom, z.classList.contains('pix'));
    return;
  }
  if (book.contains(e.target) && !state.busy) {
    const r = book.getBoundingClientRect();
    step(e.clientX > r.left + r.width / 2 ? 1 : -1);
  }
});

$('#scrub').addEventListener('change', (e) => go(Number(e.target.value), false));

addEventListener('keydown', (e) => {
  if (!$('#lightbox').hidden) {
    if (e.key === 'Escape') closeLightbox();
    return;
  }
  if ($('#reader').hidden) return;
  if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') step(1);
  else if (e.key === 'ArrowLeft' || e.key === 'PageUp') step(-1);
  else if (e.key === 'Home') go(0);
  else if (e.key === 'End') go(state.m.pages.length - 1);
  else if (e.key === 'Escape') location.hash = '#/';
  else return;
  e.preventDefault();
});

let touchX = null;
stage.addEventListener('pointerdown', (e) => (touchX = e.pointerType === 'mouse' ? null : e.clientX));
stage.addEventListener('pointerup', (e) => {
  if (touchX === null) return;
  const dx = e.clientX - touchX;
  touchX = null;
  if (Math.abs(dx) > 50) step(dx < 0 ? 1 : -1);
});

let resizeT;
addEventListener('resize', () => {
  clearTimeout(resizeT);
  resizeT = setTimeout(() => {
    if (!state.m || $('#reader').hidden) return;
    state.idx = normalise(state.idx);
    draw();
  }, 120);
});

function openLightbox(src, caption, pixel) {
  const lb = $('#lightbox');
  const img = $('img', lb);
  img.src = src;
  img.classList.toggle('pix', pixel);
  $('.lb-caption', lb).textContent = caption || '';
  lb.hidden = false;
  img.onclick = () => img.classList.toggle('zoomed');
}
function closeLightbox() {
  const lb = $('#lightbox');
  lb.hidden = true;
  $('img', lb).classList.remove('zoomed');
}
$('#lightbox').addEventListener('click', (e) => {
  if (e.target.tagName !== 'IMG') closeLightbox();
});

// Test/debug hook
window.__manuals = { state, go, step, pages: () => state.m?.pages.length };

await loadLibrary();
addEventListener('hashchange', route);
route();
