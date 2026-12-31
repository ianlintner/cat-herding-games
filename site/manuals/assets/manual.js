// Retro NES-style instruction booklet viewer.
// Renders site/manuals/<slug>/manual.json (see SCHEMA.md) as a flip-through booklet.

const PW = 540; // logical page width (px)
const PH = 760; // logical page height (px)
const FLIP_MS = 650;

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const rich = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>');
const stripMd = (s) => String(s ?? '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/\*(.+?)\*/g, '$1');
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

function textImgTag(src, alt, cls, zoomCaption) {
  const label = zoomCaption || alt || 'Image';
  return `<button type="button" class="t-zoom" data-zoom-btn="${esc(label)}" aria-label="Enlarge: ${esc(label)}">${imgTag(
    src,
    alt,
    cls,
    zoomCaption,
  )}</button>`;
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

function renderBlock(m, b, textMode = false) {
  const renderPic = textMode ? textImgTag : imgTag;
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
      const hint = textMode ? 'TAP / ENTER TO ZOOM' : '🔍 TAP TO ZOOM';
      return `<figure class="b-img frame-${esc(frame)}">${renderPic(assetSrc(m, b.src), b.caption || '', imageClass, b.caption)}${
        b.caption ? `<figcaption>${rich(b.caption)}</figcaption>` : ''
      }${frame === 'map' ? `<span class="zoom-hint" aria-hidden="true">${hint}</span>` : ''}</figure>`;
    }
    case 'art':
      return `<figure class="b-art ${b.float ? 'float-' + esc(b.float) : ''}">${renderPic(artSrc(m, b.id), b.caption || '', 'art', b.caption)}${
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
            ? renderPic(artSrc(m, it.art), it.name, 'art', it.name)
            : it.img
              ? renderPic(assetSrc(m, it.img), it.name, 'pix', it.name)
              : '';
          return `<div class="g-item">${pic ? `<div class="g-pic">${pic}</div>` : ''}<div class="g-name">${esc(
            it.name,
          )}</div><div class="g-text">${rich(it.text)}</div></div>`;
        })
        .join('')}</div>`;
    }
    case 'table': {
      const head = b.head || [];
      const table = `<table class="b-table"><thead><tr>${head
        .map((c) => `<th scope="col">${rich(c)}</th>`)
        .join('')}</tr></thead><tbody>${(b.rows || [])
        .map(
          (r) =>
            `<tr>${r
              .map((c, ci) => {
                const lbl = textMode && head[ci] !== undefined ? ` data-label="${esc(stripMd(head[ci]))}"` : '';
                return `<td${lbl}>${rich(c)}</td>`;
              })
              .join('')}</tr>`,
        )
        .join('')}</tbody></table>`;
      return textMode ? `<div class="table-wrap">${table}</div>` : table;
    }
    case 'callout': {
      const icon = { tip: '★', warning: '!', note: 'i' }[b.tone] || '★';
      const title = b.title || { tip: 'HOT TIP!', warning: 'WARNING!', note: 'NOTE' }[b.tone] || 'TIP';
      return `<aside class="b-callout tone-${esc(b.tone || 'tip')}"><span class="c-icon" aria-hidden="true">${icon}</span><div><b>${rich(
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
  // Some team colors wash out on the tinted table cards. Use a darker
  // print ink in the reader, leaving covers and the original spreads alone.
  const print = el.matches('.text-page.inner');
  for (const [k, v] of Object.entries(themeVars(m))) {
    const ink = print && (k === '--primary' || k === '--secondary');
    el.style.setProperty(k, ink ? `color-mix(in srgb, ${v} 78%, black)` : v);
  }
  el.innerHTML = inner + (num ? `<footer class="folio"><span>${num}</span></footer>` : '');
  return el;
}

function welcomeInner(m) {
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
  return `<div class="page-body">
    ${intro}
    <div class="advisory"><b>ADVISORY</b> — Read before using your entertainment system. A very small portion of the
    population may experience epileptic seizures when viewing certain kinds of flashing lights or patterns.
    If you experience dizziness, altered vision or muscle twitching while playing, stop immediately and consult your doctor.</div>
    <div class="welcome-meta"><span>${esc(m.players || '1 Player')}</span><span>${esc(m.model || '')}</span></div>
  </div>`;
}

function contentsItems(m) {
  return m.pages
    .map((pg, i) => ({ pg, i }))
    .filter(({ pg }) => pg.type === 'content')
    .map(
      ({ pg, i }) =>
        `<li><a href="#/${esc(m.slug)}/${i}" data-goto="${i}"><span>${esc(pg.title)}</span><i></i><b>${i}</b></a></li>`,
    )
    .join('');
}

function pageTitle(m, idx) {
  const p = m.pages[idx];
  if (!p) return '';
  if (p.type === 'cover') return 'Cover';
  if (p.type === 'welcome') return 'Welcome';
  if (p.type === 'contents') return 'Contents';
  if (p.type === 'notes') return 'Notes';
  if (p.type === 'back') return 'Back Cover';
  return p.title || `Page ${idx}`;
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
    case 'welcome':
      return pageShell(m, 'inner welcome', welcomeInner(m), num);
    case 'contents':
      return pageShell(
        m,
        'inner contents',
        `<header class="banner banner-secondary"><h2>CONTENTS</h2></header><div class="page-body"><ol class="toc">${contentsItems(m)}</ol></div>`,
        num,
      );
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

function renderCover(m, textMode = false) {
  const series = (m.genre || 'Action').toUpperCase();
  const fallback = assetSrc(m, (m.cover && m.cover.fallback) || 'img/title.png');
  const artImg = `<img class="art" src="${esc(artSrc(m, (m.cover && m.cover.art) || 'cover'))}" alt="${esc(
    m.title,
  )} cover art" data-zoom="${esc(m.title)}" data-fallback="${esc(fallback)}" data-fallback-class="pix" />`;
  const art = textMode
    ? `<button type="button" class="t-zoom" data-zoom-btn="${esc(m.title)}" aria-label="Enlarge: ${esc(m.title)} cover art">${artImg}</button>`
    : artImg;
  const heading = textMode
    ? `<h1 class="cover-title" tabindex="-1"><span>${esc(m.title)}</span></h1>`
    : `<h1 class="cover-title"><span>${esc(m.title)}</span></h1>`;
  const cls = textMode ? 'cover text-page' : 'cover';
  return pageShell(
    m,
    cls,
    `<div class="cover-grid"></div>
     <div class="cover-top"><span class="series"><i></i>${esc(series)} SERIES</span><span class="sys">${m.browser ? 'WEB EDITION' : '8-BIT HOMEBREW'}</span></div>
     <div class="cover-art">${art}</div>
     ${heading}
     ${m.cover && m.cover.tagline ? `<p class="cover-tag">${esc(m.cover.tagline)}</p>` : ''}
     <div class="cover-bottom"><div class="booklet">INSTRUCTION BOOKLET<small>${esc(m.model || '')}</small></div>${seal(textMode ? 76 : 92)}</div>`,
  );
}

function renderBack(m, textMode = false) {
  const cls = textMode ? 'back text-page' : 'back';
  const heading = textMode
    ? `<h2 class="back-logo" tabindex="-1">${esc(m.publisher || 'Lintner Lab Games')}</h2>`
    : `<div class="back-logo">${esc(m.publisher || 'Lintner Lab Games')}</div>`;
  return pageShell(
    m,
    cls,
    `<div class="cover-grid"></div><div class="back-inner">
      ${heading}
      <p>${esc(m.title)} © ${new Date().getFullYear()} ${esc(m.publisher || 'Lintner Lab Games')}. ${m.browser
        ? 'Play the browser edition at Cat Herding Games.'
        : 'Homebrew software for 8-bit hardware. Not affiliated with, endorsed or licensed by any console manufacturer.'}</p>
      ${seal(textMode ? 96 : 110)}
      <div class="barcode" aria-hidden="true">${Array.from({ length: 38 }, (_, i) => `<i style="width:${1 + ((i * 7) % 4)}px"></i>`).join('')}</div>
      <p class="printed">PRINTED IN THE LAB · ${esc(m.model || '')}</p>
    </div>`,
  );
}

function renderTextPager(m, idx) {
  const n = m.pages.length;
  const prevTitle = idx > 0 ? pageTitle(m, idx - 1) : '';
  const nextTitle = idx < n - 1 ? pageTitle(m, idx + 1) : '';
  const nav = h('nav', { class: 'text-pager', 'aria-label': 'Page navigation' });
  nav.innerHTML = `
    <button type="button" class="tp-btn tp-prev" data-text-goto="${idx - 1}" ${idx === 0 ? 'disabled' : ''}>
      <span class="tp-dir">◀ Previous</span>
      ${prevTitle ? `<span class="tp-sub">${esc(prevTitle)}</span>` : ''}
    </button>
    <button type="button" class="tp-btn tp-toc" data-text-goto="2" ${idx === 2 ? 'aria-current="page"' : ''}>
      <span class="tp-dir">☰ Contents</span>
    </button>
    <button type="button" class="tp-btn tp-next" data-text-goto="${idx + 1}" ${idx >= n - 1 ? 'disabled' : ''}>
      <span class="tp-dir">Next ▶</span>
      ${nextTitle ? `<span class="tp-sub">${esc(nextTitle)}</span>` : ''}
    </button>
  `;
  return nav;
}

function renderTextPage(m, idx) {
  const p = m.pages[idx];
  if (!p) return null;
  const num = idx;
  let el;
  switch (p.type) {
    case 'cover':
      el = renderCover(m, true);
      break;
    case 'back':
      el = renderBack(m, true);
      break;
    case 'welcome':
      el = pageShell(
        m,
        'inner welcome text-page',
        `<header class="banner banner-primary"><h2 tabindex="-1">WELCOME</h2></header>${welcomeInner(m)}`,
        num,
      );
      break;
    case 'contents':
      el = pageShell(
        m,
        'inner contents text-page',
        `<header class="banner banner-secondary"><h2 tabindex="-1">CONTENTS</h2></header><div class="page-body"><ol class="toc">${contentsItems(m)}</ol></div>`,
        num,
      );
      break;
    case 'notes':
      el = pageShell(
        m,
        'inner notes text-page',
        `<header class="banner banner-accent"><h2 tabindex="-1">NOTES</h2></header><div class="page-body">
          <p class="b-p">Use this page to jot down passwords, high scores, secret routes and the names of every cat who helped.</p>
          <div class="ruled"></div></div>`,
        num,
      );
      break;
    default: {
      const banner = p.banner || 'primary';
      const body = (p.blocks || []).map((b) => renderBlock(m, b, true)).join('');
      el = pageShell(
        m,
        'inner content text-page',
        `<header class="banner banner-${esc(banner)}"><h2 tabindex="-1">${esc(p.title)}</h2></header><div class="page-body">${body}</div>`,
        num,
      );
      break;
    }
  }
  const folio = el.querySelector('.folio');
  const pager = renderTextPager(m, idx);
  if (folio) el.insertBefore(pager, folio);
  else el.appendChild(pager);
  return el;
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
const state = { m: null, idx: 0, busy: false, spread: true, textMode: false };
let flipTimer;
// A flip that has been accepted but has not committed yet. Switching modes
// must commit it, not silently drop the turn.
let pendingFlip = null;
// Bumped on every hashchange. Bookmark writes and flip completions capture
// the epoch when they start and drop their result if a newer link has won
// since, so a resize redraw or a late flip cannot overwrite a deep link that
// is still loading.
let navEpoch = 0;
let lastLightboxOpener = null;
const book = $('#book');
const textReader = $('#text-reader');
const scrub = $('#scrub');
const modeBtn = $('[data-act="text-mode"]');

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

// Keep the linked page exact. Only display and page-turn steps need a left anchor.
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

function syncModeChrome() {
  const active = Boolean(state.textMode && state.m && !$('#reader').hidden);
  document.body.classList.toggle('in-text-mode', active);
  if (modeBtn) {
    modeBtn.setAttribute('aria-pressed', String(state.textMode));
    modeBtn.title = state.textMode ? 'Switch back to flip-through booklet' : 'Switch to legible text reading mode';
  }
}

// ───────────────────────── focus preservation ─────────────────────────
// Redraws rebuild the page DOM, which drops focus to <body> when the focused
// element is removed (or hidden by a breakpoint). Capture a lightweight
// descriptor before a redraw and re-focus the equivalent control after it.
function describeFocus(el) {
  if (!(el instanceof Element) || el === document.body) return null;
  const tg = el.closest?.('[data-text-goto]');
  if (tg) return { kind: 'text-goto', goto: tg.dataset.textGoto };
  const goto = el.closest?.('[data-goto]');
  if (goto) {
    return {
      kind: 'goto',
      goto: goto.dataset.goto,
      container: textReader.contains(goto) ? 'text' : 'book',
    };
  }
  if (el.dataset?.act) return { kind: 'act', act: el.dataset.act };
  if (el.dataset?.zoomBtn !== undefined) {
    return { kind: 'zoom-btn', index: [...textReader.querySelectorAll('[data-zoom-btn]')].indexOf(el) };
  }
  if (textReader.contains(el) && el.matches('h1, h2')) return { kind: 'heading' };
  return null;
}

function captureFocus() {
  return describeFocus(document.activeElement);
}

function isVisible(el) {
  if (!el.isConnected) return false;
  const cs = getComputedStyle(el);
  if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return false;
  // offsetParent is null for fixed-position ancestors (the topbar), so use
  // the rendered box instead.
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

function restoreFocus(saved, focusHeading = false) {
  // An explicit heading focus (pager / Contents / text-mode navigation)
  // wins over restoring the control that triggered the redraw.
  if (focusHeading) {
    focusTextHeading();
    return;
  }
  if (!saved) return;
  let target = null;
  if (saved.kind === 'goto') {
    const root = saved.container === 'text' ? textReader : book;
    target = root.querySelector(`[data-goto="${saved.goto}"]`);
  } else if (saved.kind === 'act') {
    target = $(`[data-act="${saved.act}"]`);
  } else if (saved.kind === 'text-goto') {
    target = textReader.querySelector(`[data-text-goto="${saved.goto}"]`);
  } else if (saved.kind === 'zoom-btn') {
    target = textReader.querySelectorAll('[data-zoom-btn]')[saved.index];
  } else if (saved.kind === 'heading') {
    target = textReader.querySelector('h1, h2');
  }
  if (target && isVisible(target) && !target.disabled) {
    target.focus({ preventScroll: true });
    if (target.matches('h1, h2')) scrollTextToHeading(target);
    return;
  }
  // This page no longer has the control. Stay in the current reading mode:
  // land on the new heading, or the persistent Contents button in the booklet.
  if (state.textMode) focusTextHeading();
  else $('[data-act="toc"]').focus({ preventScroll: true });
}

function focusTextHeading() {
  const heading = textReader.querySelector('h1, h2');
  if (!heading) return;
  heading.focus({ preventScroll: true });
  scrollTextToHeading(heading);
}

function scrollTextToHeading(heading) {
  // preventScroll focus leaves a heading below the fold when the reader was
  // reset to the top; bring it into view inside the text reader.
  const r = heading.getBoundingClientRect();
  const cr = textReader.getBoundingClientRect();
  if (r.top < cr.top + 4 || r.bottom > cr.bottom - 4) {
    textReader.scrollTop += r.top - cr.top - 12;
  }
}

function drawText(focusHeading = false) {
  const saved = captureFocus();
  // Captured before the rebuild drops focus to <body>: whether the user was
  // navigating from inside the reader decides heading focus.
  const focusWasInside = textReader.contains(document.activeElement);
  stage.hidden = true;
  scrub.hidden = true;
  book.replaceChildren();
  textReader.hidden = false;
  const el = renderTextPage(state.m, state.idx);
  textReader.replaceChildren(...(el ? [el] : []));
  textReader.scrollTop = 0;
  updateChrome();
  restoreFocus(saved, focusHeading || focusWasInside);
}

function draw() {
  const saved = captureFocus();
  if (state.textMode) {
    drawText(false);
    return;
  }
  textReader.hidden = true;
  textReader.replaceChildren();
  stage.hidden = false;
  scrub.hidden = false;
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
  restoreFocus(saved);
}

function updateChrome() {
  const n = state.m.pages.length;
  let label;
  let atStart;
  let atEnd;
  if (state.textMode) {
    label = state.idx === 0 ? 'COVER' : state.idx === n - 1 ? 'BACK' : `${state.idx} / ${n - 1}`;
    atStart = state.idx <= 0;
    atEnd = state.idx >= n - 1;
  } else if (state.spread) {
    const [l, r] = spreadOf(state.idx);
    label = l === null ? 'COVER' : r >= n ? 'BACK' : `${l}–${r} / ${n - 1}`;
    atStart = l === null;
    atEnd = r >= n;
  } else {
    label = state.idx === 0 ? 'COVER' : state.idx === n - 1 ? 'BACK' : `${state.idx} / ${n - 1}`;
    atStart = state.idx <= 0;
    atEnd = state.idx >= n - 1;
  }
  $('.page-label').textContent = label;
  scrub.max = String(n - 1);
  scrub.value = String(state.idx);
  const setDisabled = (act, dis) => {
    const b = $(`[data-act="${act}"]`);
    if (b) b.disabled = dis;
  };
  setDisabled('first', atStart);
  setDisabled('prev', atStart);
  setDisabled('next', atEnd);
  setDisabled('last', atEnd);
  syncModeChrome();
  updateBookmark(`#/${state.m.slug}/${state.idx}`);
}

// WebKit limits same-document history updates. Render every key repeat,
// but coalesce fast turns while keeping the final page shareable.
let bookmarkTimer;
let lastBookmark = -Infinity;
// Only the manual that owns the URL can rewrite it. Superseded fetches
// must not release another request's guard (even on failure).
let displayedHash = null;
function updateBookmark(hash) {
  clearTimeout(bookmarkTimer);
  const before = displayedHash;
  const epoch = navEpoch;
  if (location.hash !== before || before === hash) return;
  const write = () => {
    // A newer hashchange owns the URL now: drop this write instead of
    // clobbering the requested manual.
    if (epoch !== navEpoch || location.hash !== before) return;
    history.replaceState(null, '', hash);
    displayedHash = hash;
    lastBookmark = performance.now();
  };
  const wait = 160 - (performance.now() - lastBookmark);
  if (wait > 0) bookmarkTimer = setTimeout(write, wait);
  else write();
}

function pageIndex(i) {
  return Math.max(0, Math.min(state.m.pages.length - 1, i));
}

function go(target, animate = true, focusHeading = false) {
  if (!state.m || state.busy) return;
  const from = state.idx;
  const to = pageIndex(target);
  if (state.textMode) {
    if (from !== to || focusHeading) {
      state.idx = to;
      drawText(focusHeading || textReader.contains(document.activeElement));
    }
    return;
  }
  if (from === to || (state.spread && spreadOf(from)[0] === spreadOf(to)[0])) {
    // An even page can be on screen already. Still update the bookmark and scrubber.
    state.idx = to;
    updateChrome();
  } else if (!animate || reduceMotion) {
    state.idx = to;
    draw();
  } else {
    flip(from, to);
  }
}

function step(dir) {
  if (state.textMode || !state.spread) return go(state.idx + dir);
  const left = spreadOf(state.idx)[0];
  if (left === null) return go(dir > 0 ? 1 : 0);
  go(left + dir * 2);
}

function setTextMode(on) {
  // A flip accepted before the switch still lands: commit its target first
  // instead of cancelling the timer and staying on the old page.
  if (pendingFlip) {
    state.idx = pendingFlip.to;
    pendingFlip = null;
  }
  clearTimeout(flipTimer);
  state.busy = false;
  state.textMode = on;
  draw();
}

function flip(from, to) {
  state.busy = true;
  const fwd = to > from;
  const n = state.m.pages.length;
  layout();
  // A flip replaces the focused link *before* draw() runs. Move focus now,
  // never in the timer: the reader may choose another control during the turn.
  if (book.contains(document.activeElement)) $('[data-act="toc"]').focus({ preventScroll: true });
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
  const epoch = navEpoch;
  pendingFlip = { to };
  flipTimer = setTimeout(() => {
    pendingFlip = null;
    // Always retire the animated leaf, even while another manual loads.
    // A new manual cancels this timer before it takes over the display.
    if (epoch === navEpoch) state.idx = to;
    state.busy = false;
    draw();
  }, FLIP_MS + 20);
}

// ───────────────────────── shelf ─────────────────────────
async function showShelf() {
  const previous = state.m?.slug;
  const leavingBook = $('#reader').contains(document.activeElement) || $('.book-controls').contains(document.activeElement);
  clearTimeout(flipTimer);
  pendingFlip = null;
  state.busy = false;
  state.m = null;
  book.replaceChildren();
  textReader.replaceChildren();
  textReader.hidden = true;
  $('#reader').hidden = true;
  $('.book-controls').hidden = true;
  $('#shelf').hidden = false;
  syncModeChrome();
  document.title = 'Game Manuals · Cat Herding Games';
  const row = $('#shelf-row');
  if (leavingBook) {
    const item = [...row.querySelectorAll('a')].find(a => a.hash === `#/${previous}/0`);
    (item || $('.shelf-link')).focus();
  }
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
  const bookmark = location.hash;
  const epoch = navEpoch;
  let m;
  try {
    m = await loadManual(slug);
    if (location.hash !== bookmark || epoch !== navEpoch) return;
  } catch {
    if (location.hash === bookmark && epoch === navEpoch) location.hash = '#/';
    return;
  }
  displayedHash = bookmark;
  const fromShelf = $('#shelf').contains(document.activeElement);
  $('#shelf').hidden = true;
  $('#reader').hidden = false;
  $('.book-controls').hidden = false;
  document.title = `${m.title} — Instruction Booklet`;
  clearTimeout(flipTimer);
  pendingFlip = null;
  const changed = state.m !== m || state.busy;
  state.busy = false;
  state.m = m;
  const target = Number.isFinite(page) ? page : 0;
  if (changed) {
    state.idx = pageIndex(target);
    draw();
  } else {
    go(target);
  }
  if (fromShelf) {
    if (state.textMode) focusTextHeading();
    else $('[data-act="next"]:enabled, [data-act="prev"]:enabled').focus({ preventScroll: true });
  }
}

function route() {
  // A new link invalidates bookmark writes and flip completions scheduled
  // against the previous display.
  navEpoch++;
  clearTimeout(bookmarkTimer);
  pendingFlip = null;
  displayedHash = null;
  lastControl = document.activeElement?.closest('.book-controls button');
  if (lightbox.open) closeLightbox();
  const [, slug, page] = location.hash.match(/^#\/([^/]+)(?:\/(\d+))?/) || [];
  if (slug) showBook(slug, page === undefined ? 0 : Number(page));
  else showShelf();
}

// ───────────────────────── events ─────────────────────────
document.addEventListener('click', (e) => {
  const actBtn = e.target.closest('[data-act]');
  const act = actBtn?.dataset.act;
  if (act) {
    if (act === 'next') step(1);
    else if (act === 'prev') step(-1);
    else if (act === 'first') go(0);
    else if (act === 'last') go(state.m.pages.length - 1);
    else if (act === 'toc') go(2, true, state.textMode);
    else if (act === 'text-mode') setTextMode(!state.textMode);
    else if (act === 'fullscreen') {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen?.();
    }
    if (state.textMode && actBtn.disabled) {
      focusTextHeading();
    }
    return;
  }
  const textGotoEl = e.target.closest('[data-text-goto]');
  if (textGotoEl && textReader.contains(textGotoEl)) {
    e.preventDefault();
    go(Number(textGotoEl.dataset.textGoto), false, true);
    return;
  }
  const gotoEl = e.target.closest('[data-goto]');
  if (gotoEl && book.contains(gotoEl)) {
    e.preventDefault();
    go(Number(gotoEl.dataset.goto));
    return;
  }
  if (gotoEl && textReader.contains(gotoEl)) {
    e.preventDefault();
    go(Number(gotoEl.dataset.goto), false, true);
    return;
  }
  const zb = e.target.closest('[data-zoom-btn]');
  if (zb && textReader.contains(zb)) {
    const img = zb.querySelector('img[data-zoom]');
    if (img && !img.classList.contains('missing')) {
      openLightbox(img.currentSrc || img.src, img.dataset.zoom, img.classList.contains('pix'), zb);
    }
    return;
  }
  const z = e.target.closest('img[data-zoom]');
  if (z && book.contains(z) && !z.classList.contains('missing')) {
    openLightbox(z.currentSrc || z.src, z.dataset.zoom, z.classList.contains('pix'), z);
    return;
  }
  if (book.contains(e.target) && !state.busy) {
    const r = book.getBoundingClientRect();
    step(e.clientX > r.left + r.width / 2 ? 1 : -1);
  }
});

scrub.addEventListener('change', (e) => go(Number(e.target.value), false));

addEventListener('keydown', (e) => {
  if (lightbox.open) return;
  if ($('#reader').hidden) return;
  const target = e.target instanceof Element ? e.target : null;
  const inField = target && (target.matches('input, textarea, select') || target.isContentEditable);
  if (inField || e.altKey || e.ctrlKey || e.metaKey) return;
  // Let the browser activate the focused control instead of turning a page.
  if (e.key === ' ' && target?.closest('button')) return;
  if (state.textMode) {
    if (e.key === 'ArrowRight') step(1);
    else if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'Escape') location.hash = '#/';
    else return;
    e.preventDefault();
    return;
  }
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

// A breakpoint can hide a focused button and move focus to body before
// resize fires. Keep its identity only until the user moves on.
let lastControl;
document.addEventListener('focusin', (e) => {
  lastControl = e.target.closest('.book-controls button');
});
document.addEventListener('pointerdown', () => { lastControl = null; }, true);

let resizeT;
addEventListener('resize', () => {
  clearTimeout(resizeT);
  resizeT = setTimeout(() => {
    if (!state.m || $('#reader').hidden) return;
    const active = document.activeElement;
    if (lastControl && !isVisible(lastControl) && (active === document.body || active === lastControl)) {
      const act = { first: 'prev', last: 'next' }[lastControl.dataset.act];
      restoreFocus({ kind: 'act', act: act || 'text-mode' });
    }
    if (!state.textMode && !state.busy) draw();
    if (state.textMode && active !== textReader && textReader.contains(active)) {
      active.scrollIntoView({ block: 'nearest' });
    }
  }, 120);
});

const lightbox = $('#lightbox');
const closeButton = $('.lb-close', lightbox);
const zoomButton = $('.lb-zoom', lightbox);
const lbScroll = $('.lb-scroll', lightbox);
const lbCaption = $('.lb-caption', lightbox);
const photo = $('img', lightbox);
function lightboxPan(key, region) {
  const step = Math.max(40, Math.min(region.clientWidth, region.clientHeight) - 40);
  switch (key) {
    case 'ArrowLeft': region.scrollBy(-step, 0); break;
    case 'ArrowRight': region.scrollBy(step, 0); break;
    case 'ArrowUp': region.scrollBy(0, -step); break;
    case 'ArrowDown': region.scrollBy(0, step); break;
    case 'PageUp': region.scrollBy(0, -region.clientHeight); break;
    case 'PageDown': region.scrollBy(0, region.clientHeight); break;
    case 'Home': region.scrollTo(0, 0); break;
    case 'End': region.scrollTo(region.scrollWidth, region.scrollHeight); break;
    default: return false;
  }
  return true;
}
function openLightbox(src, caption, pixel, opener = null) {
  lastLightboxOpener = opener || document.activeElement;
  photo.src = src;
  photo.classList.toggle('pix', pixel);
  lbCaption.textContent = caption || '';
  lightbox.showModal();
  lbCaption.scrollTop = 0;
  lbScroll.scrollTo(0, 0);
  closeButton.focus({ preventScroll: true });
}
function closeLightbox() {
  lightbox.close();
  photo.classList.remove('zoomed');
  zoomButton.setAttribute('aria-pressed', 'false');
  if (lastLightboxOpener?.isConnected) lastLightboxOpener.focus();
  lastLightboxOpener = null;
}
lightbox.addEventListener('cancel', (e) => {
  e.preventDefault();
  closeLightbox();
});
lightbox.addEventListener('keydown', (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === 'Tab') {
    const stops = [closeButton, zoomButton, lbScroll, lbCaption];
    e.preventDefault();
    const i = stops.indexOf(document.activeElement);
    const next = stops[(i + (e.shiftKey ? -1 : 1) + stops.length) % stops.length];
    next?.focus({ preventScroll: true });
    return;
  }
  // Buttons pan the image; a focused caption scrolls independently.
  if (lightboxPan(e.key, e.target === lbCaption ? lbCaption : lbScroll)) e.preventDefault();
});
lightbox.addEventListener('click', (e) => {
  if (e.target === photo || e.target === zoomButton) {
    zoomButton.setAttribute('aria-pressed', String(photo.classList.toggle('zoomed')));
    lbScroll.scrollTo(0, 0);
  } else if (e.target !== lbCaption) {
    closeLightbox();
  }
});

window.__manuals = { state, go, step, pages: () => state.m?.pages.length };

await loadLibrary();
addEventListener('hashchange', route);
route();
