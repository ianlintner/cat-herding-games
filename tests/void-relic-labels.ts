// Track each label, not a fraction averaged over the entire fight. A float
// on a dying unit fades with its parent even if its own opacity is still 1.
export function recordLabels(combat: Element) {
  type Reading = { key: string; since?: number; clearMs: number; collision: string };
  type BadgeEntry = { cls: string; text: string };
  type HeroTrack = {
    uid: string;
    def: string;
    frames: number;
    hpFrames: number;
    presentAtEnd: boolean;
    lastHp: string;
    lastBadges: BadgeEntry[];
    badgesSinceLabel: Map<string, Set<string>>;
  };
  type EnemyTrack = {
    uid: string;
    name: string;
    frames: number;
    playerPhaseFrames: number;
    intentFrames: number;
    presentAtEnd: boolean;
    reappeared: boolean;
    wasAbsent: boolean;
    intentAll: Set<string> | null;
    lastIntents: string[];
    intentsSinceLabel: Map<string, Set<string>>;
  };
  const history: Reading[] = [];
  const current = new WeakMap<Element, Reading>();
  const isHiddenClipPath = (clipPath: string) =>
    /^(inset\(\s*50%|circle\(\s*0|ellipse\(\s*0|polygon\(\s*\)|rect\(\s*0)/i.test(clipPath.trim());
  const isTransparent = (color: string) => {
    const c = color.trim().toLowerCase();
    if (c === 'transparent') return true;
    const rgba = /^rgba\(\s*[^,]+,\s*[^,]+,\s*[^,]+,\s*([0-9.]+)\s*\)$/.exec(c);
    if (rgba) return Number(rgba[1]) < 0.5;
    const slash = /\/\s*([0-9.]+)(%?)\s*\)$/.exec(c);
    if (!slash) return false;
    const alpha = slash[2] === '%' ? Number(slash[1]) / 100 : Number(slash[1]);
    return alpha < 0.5;
  };
  const opacity = (el: Element) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return 0;
    let value = 1;
    for (let node: Element | null = el; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return 0;
      if (style.clip === 'rect(0px, 0px, 0px, 0px)') return 0;
      if (style.clipPath && style.clipPath !== 'none' && isHiddenClipPath(style.clipPath)) return 0;
      value *= Number(style.opacity);
      if (value === 0) return 0;
    }
    return value;
  };
  const visibleTextRect = (el: Element): DOMRect | null => {
    const doc = el.ownerDocument;
    const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    let found = false;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.nodeValue || !node.nodeValue.trim()) continue;
      const parent = node.parentElement;
      if (!parent || opacity(parent) < 0.5) continue;
      const style = getComputedStyle(parent);
      if (parseFloat(style.fontSize) < 1 || isTransparent(style.color)) continue;
      const range = doc.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        if (rect.width < 1 || rect.height < 1) continue;
        found = true;
        left = Math.min(left, rect.left);
        top = Math.min(top, rect.top);
        right = Math.max(right, rect.right);
        bottom = Math.max(bottom, rect.bottom);
      }
    }
    return found ? new DOMRect(left, top, right - left, bottom - top) : null;
  };
  const overlap = (a: DOMRect, b: DOMRect) =>
    Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
  const clipReason = (
    el: Element,
    area: { left: number; top: number; right: number; bottom: number },
    overlays: DOMRect[],
    requireText: boolean,
  ): string => {
    if (opacity(el) < 0.5) return 'hidden';
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return 'collapsed';
    const box = requireText ? visibleTextRect(el) : r;
    if (!box) return 'invisible text';
    if (box.left < area.left || box.top < area.top || box.right > area.right || box.bottom > area.bottom) {
      return `outside combat area (${Math.round(box.left)},${Math.round(box.top)}..${Math.round(box.right)},${Math.round(box.bottom)} vs ${Math.round(area.left)},${Math.round(area.top)}..${Math.round(area.right)},${Math.round(area.bottom)})`;
    }
    // Walk clipping ancestors along the containing-block chain so absolutely
    // positioned badges (e.g. .b-block anchored on .hero) are checked against
    // real clipping ancestors rather than static wrappers like .plate/.badges.
    let cur: Element | null = el;
    while (cur) {
      const pos: string = getComputedStyle(cur).position;
      if (pos === 'fixed') break;
      const anc: Element | null = pos === 'absolute'
        ? (cur instanceof HTMLElement ? cur.offsetParent : cur.parentElement)
        : cur.parentElement;
      if (!anc || anc === el.ownerDocument.body || anc === el.ownerDocument.documentElement) break;
      const as = getComputedStyle(anc);
      const ar = anc.getBoundingClientRect();
      if (/(hidden|clip|scroll|auto)/.test(as.overflowX) && (box.left < ar.left - 1 || box.right > ar.right + 1)) {
        return `clipped horizontally by ${anc.className || anc.tagName}`;
      }
      if (/(hidden|clip|scroll|auto)/.test(as.overflowY) && (box.top < ar.top - 1 || box.bottom > ar.bottom + 1)) {
        return `clipped vertically by ${anc.className || anc.tagName}`;
      }
      cur = anc;
    }
    for (const ov of overlays) {
      if (overlap(box, ov)) return 'obscured';
    }
    return '';
  };

  let live = new Set<Reading>();
  let raf = 0;
  let quietSince: number | undefined;
  let frames = 0;
  let playerPhaseFrames = 0;
  const clipped = new Set<string>();
  const heroTracks = new Map<string, HeroTrack>();
  const enemyTracks = new Map<string, EnemyTrack>();
  const seenLabelKeys = new Set<string>();
  const intersect = (prev: Set<string> | undefined, next: Set<string>) =>
    prev === undefined ? new Set(next) : new Set([...prev].filter((k) => next.has(k)));

  // After a killing blow, the enemy row changes size while buffs can add
  // a line on the heroes. Check that hero HP text, badges, and live enemy
  // intents are visibly painted and inside the unobscured combat area.
  const checkUnits = (overlays: DOMRect[], priorLabelKeys: Set<string>) => {
    frames++;
    const playerPhase = combat.getAttribute('data-phase') === 'player';
    if (playerPhase) playerPhaseFrames++;
    const hud = combat.querySelector('.hud');
    const status = combat.querySelector('.status-line');
    if (!hud || !status || opacity(hud) < 0.5 || opacity(status) < 0.5) {
      clipped.add('missing or hidden hud/status-line');
      return;
    }
    const combatRect = combat.getBoundingClientRect();
    const hudRect = hud.getBoundingClientRect();
    const statusRect = status.getBoundingClientRect();
    const area = {
      left: Math.max(0, combatRect.left) - 1,
      top: Math.max(0, combatRect.top, hudRect.bottom) - 1,
      right: Math.min(innerWidth, combatRect.right) + 1,
      bottom: Math.min(innerHeight, combatRect.bottom, statusRect.top) + 1,
    };

    const heroes = [...combat.querySelectorAll<HTMLElement>('.hero:not(.dead)')];
    if (heroes.length === 0) clipped.add('no live heroes');
    const seenHeroes = new Set<string>();
    for (const unit of heroes) {
      const uid = unit.dataset.uid ?? '';
      const def = unit.dataset.def ?? '';
      seenHeroes.add(uid);
      let track = heroTracks.get(uid);
      if (!track) {
        track = {
          uid,
          def,
          frames: 0,
          hpFrames: 0,
          presentAtEnd: false,
          lastHp: '',
          lastBadges: [],
          badgesSinceLabel: new Map(),
        };
        if (frames > 1) {
          for (const key of priorLabelKeys) track.badgesSinceLabel.set(key, new Set());
        }
        heroTracks.set(uid, track);
      }
      track.frames++;
      track.presentAtEnd = true;

      // An opaque shield can cover an HP digit or Heat while every label is
      // inside the viewport. Check the badge background, not just its number:
      // the shield icon can obscure text even when the '5' itself is clear.
      const badges = [...unit.querySelectorAll('.badge')];
      const painted = badges.filter((el) => opacity(el) >= 0.5)
        .map((el) => ({ el, box: el.getBoundingClientRect() }));
      const textOverlays = [...overlays, ...painted.map(({ box }) => box)];
      for (const [sel, requireText] of [
        ['.plate', false],
        ['.bar', false],
        ['.unit-name', true],
      ] as const) {
        const el = unit.querySelector(sel);
        if (!el) {
          clipped.add(`${uid}: missing ${sel}`);
          continue;
        }
        const reason = clipReason(el, area, requireText ? textOverlays : overlays, requireText);
        if (reason) clipped.add(`${uid}: ${el.className} (${reason})`);
      }

      const barText = unit.querySelector('.bar-text');
      if (!barText) {
        clipped.add(`${uid}: missing .bar-text`);
      } else {
        const reason = clipReason(barText, area, textOverlays, true);
        if (reason) clipped.add(`${uid}: ${barText.className} (${reason})`);
        else {
          track.hpFrames++;
          track.lastHp = (barText.textContent ?? '').trim();
        }
      }

      const frameBadges = new Set<string>();
      const visibleBadges: BadgeEntry[] = [];
      for (const badge of badges) {
        const cls = [...badge.classList].find((c) => c !== 'badge') ?? 'badge';
        const text = (badge.textContent ?? '').trim();
        const others = painted.filter(({ el }) => el !== badge).map(({ box }) => box);
        const reason = clipReason(badge, area, [...overlays, ...others], true);
        if (reason) clipped.add(`${uid}: ${badge.className} (${reason})`);
        else {
          frameBadges.add(`${cls}:${text}`);
          visibleBadges.push({ cls, text });
        }
      }
      track.lastBadges = visibleBadges;
      for (const key of seenLabelKeys) {
        track.badgesSinceLabel.set(key, intersect(track.badgesSinceLabel.get(key), frameBadges));
      }
    }
    for (const track of heroTracks.values()) {
      if (seenHeroes.has(track.uid)) continue;
      track.presentAtEnd = false;
      track.lastHp = '';
      track.lastBadges = [];
      clipped.add(`${track.uid}: hero absent`);
      for (const key of seenLabelKeys) {
        track.badgesSinceLabel.set(key, new Set());
      }
    }

    const seenEnemies = new Set<string>();
    for (const unit of combat.querySelectorAll<HTMLElement>('.enemy:not(.dead)')) {
      const uid = unit.dataset.uid ?? '';
      const name = (unit.querySelector('.unit-name')?.textContent ?? '').trim();
      seenEnemies.add(uid);
      let track = enemyTracks.get(uid);
      if (!track) {
        track = {
          uid,
          name,
          frames: 0,
          playerPhaseFrames: 0,
          intentFrames: 0,
          presentAtEnd: false,
          reappeared: false,
          wasAbsent: false,
          intentAll: frames > 1 ? new Set() : null,
          lastIntents: [],
          intentsSinceLabel: new Map(),
        };
        if (frames > 1) {
          for (const key of priorLabelKeys) track.intentsSinceLabel.set(key, new Set());
        }
        enemyTracks.set(uid, track);
      }
      if (track.wasAbsent) {
        track.reappeared = true;
        track.intentAll = new Set();
        for (const key of seenLabelKeys) track.intentsSinceLabel.set(key, new Set());
        clipped.add(`${uid}: enemy reappeared after absence`);
      }
      track.frames++;
      track.presentAtEnd = true;
      if (!playerPhase) continue;
      track.playerPhaseFrames++;

      const intent = unit.querySelector<HTMLElement>('.intent');
      const intentBtn = intent?.querySelector('.intent-btn') ?? null;
      const chipNums = intent ? [...intent.querySelectorAll('.chip .num')] : [];
      if (!intent || intent.hidden || !intentBtn || chipNums.length === 0) {
        clipped.add(`${uid}: missing or hidden intent`);
        track.lastIntents = [];
        track.intentAll = new Set();
        for (const key of seenLabelKeys) track.intentsSinceLabel.set(key, new Set());
        continue;
      }

      let intentOk = true;
      for (const el of [intent, intentBtn]) {
        const reason = clipReason(el, area, overlays, false);
        if (reason) {
          clipped.add(`${uid}: ${el.className} (${reason})`);
          intentOk = false;
        }
      }

      const frameIntents = new Set<string>();
      for (const num of chipNums) {
        const text = (num.textContent ?? '').trim();
        const reason = clipReason(num, area, overlays, true);
        if (reason) {
          clipped.add(`${uid}: intent ${text || 'chip'} (${reason})`);
          intentOk = false;
        } else {
          frameIntents.add(text);
        }
      }

      if (intentOk && frameIntents.size > 0) track.intentFrames++;
      track.lastIntents = [...frameIntents];
      track.intentAll = track.intentAll === null
        ? frameIntents
        : new Set([...track.intentAll].filter((k) => frameIntents.has(k)));
      for (const key of seenLabelKeys) {
        track.intentsSinceLabel.set(key, intersect(track.intentsSinceLabel.get(key), frameIntents));
      }
    }
    for (const track of enemyTracks.values()) {
      if (seenEnemies.has(track.uid)) continue;
      track.presentAtEnd = false;
      track.wasAbsent = true;
      track.lastIntents = [];
      for (const key of seenLabelKeys) {
        track.intentsSinceLabel.set(key, new Set());
      }
    }
  };

  const tick = (now: number) => {
    const priorLabelKeys = new Set(seenLabelKeys);
    const labels = [...combat.querySelectorAll<HTMLElement>('.float, [data-testid="relic-callout"]:not([hidden])')];
    const previous = live;
    live = new Set();
    if (labels.length) quietSince = undefined;
    else quietSince ??= now;
    const ui = [...combat.querySelectorAll(
      '.hud, .console, .plate, .bar-text, .intent, .intent .chip, .intent .chip .num, .badge, .unit-name, .status-line, .hand .card.selected',
    )];
    const overlays: DOMRect[] = [];
    for (const el of labels) {
      const key = el.dataset.calloutRelic || el.textContent!;
      let rec = current.get(el);
      if (!rec || rec.key !== key) {
        rec = { key, clearMs: 0, collision: '' };
        current.set(el, rec);
        history.push(rec);
      }
      if (opacity(el) < 0.5) continue;
      seenLabelKeys.add(key);
      const r = el.getBoundingClientRect();
      overlays.push(r);
      if (r.left < -0.55 || r.top < -0.55 || r.right > innerWidth + 0.55 || r.bottom > innerHeight + 0.55) {
        rec.collision = 'outside viewport';
      }
      for (const other of [...ui, ...labels]) {
        if (other !== el && overlap(r, other.getBoundingClientRect()) && opacity(other) >= 0.5) {
          rec.collision = `over ${other.getAttribute('class')}`;
        }
      }
      if (!previous.delete(rec)) rec.since = now;
      live.add(rec);
      rec.clearMs = Math.max(rec.clearMs, now - rec.since!);
    }
    const detail = combat.querySelector<HTMLElement>('.hud-detail:not([hidden])');
    if (detail && opacity(detail) >= 0.5) overlays.push(detail.getBoundingClientRect());
    checkUnits(overlays, priorLabelKeys);
    for (const rec of previous) delete rec.since;
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return {
    done: () => history.length > 0 && quietSince !== undefined && performance.now() - quietSince > 600,
    stop() {
      cancelAnimationFrame(raf);
      return {
        frames,
        playerPhaseFrames,
        labels: history,
        clipped: [...clipped],
        heroes: [...heroTracks.values()].map((h) => ({
          uid: h.uid,
          def: h.def,
          frames: h.frames,
          hpFrames: h.hpFrames,
          presentAtEnd: h.presentAtEnd,
          lastHp: h.lastHp,
          badgesSinceLabel: Object.fromEntries([...h.badgesSinceLabel.entries()].map(([k, v]) => [k, [...v]])),
          lastBadges: h.lastBadges,
        })),
        enemies: [...enemyTracks.values()].map((e) => ({
          uid: e.uid,
          name: e.name,
          frames: e.frames,
          playerPhaseFrames: e.playerPhaseFrames,
          intentFrames: e.intentFrames,
          presentAtEnd: e.presentAtEnd,
          reappeared: e.reappeared,
          intentTextsAllFrames: e.intentAll ? [...e.intentAll] : [],
          intentsSinceLabel: Object.fromEntries([...e.intentsSinceLabel.entries()].map(([k, v]) => [k, [...v]])),
          lastIntentTexts: e.lastIntents,
        })),
      };
    },
  };
}
