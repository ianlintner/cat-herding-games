// Track each label, not a fraction averaged over the entire fight. A float
// on a dying unit fades with its parent even if its own opacity is still 1.
export function recordLabels(combat: Element) {
  type Reading = { key: string; since?: number; clearMs: number; collision: string };
  const history: Reading[] = [];
  const current = new WeakMap<Element, Reading>();
  const opacity = (el: Element) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return 0;
    let value = 1;
    for (let node: Element | null = el; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') return 0;
      value *= Number(style.opacity);
    }
    return value;
  };
  const overlap = (a: DOMRect, b: DOMRect) =>
    Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
  let live = new Set<Reading>();
  let raf = 0;
  let quietSince: number | undefined;
  // After a killing blow, the enemy row changes size while buffs can add
  // a line on the heroes. A collapsed plate can't collide with a float,
  // so check that the plate and its contents still fit in their own row.
  const clipped = new Set<string>();
  const checkHeroes = () => {
    const status = combat.querySelector('.status-line');
    if (!status) return;
    const limit = status.getBoundingClientRect().top + 1;
    for (const el of combat.querySelectorAll('.hero .plate, .hero .bar, .hero .unit-name, .hero .badge')) {
      const unit = el.closest<HTMLElement>('.hero');
      if (!unit || unit.classList.contains('dead') || getComputedStyle(el).display === 'none') continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || r.bottom > limit) clipped.add(`${unit.dataset.uid}: ${el.className}`);
    }
  };
  const tick = (now: number) => {
    checkHeroes();
    const labels = [...combat.querySelectorAll<HTMLElement>('.float, [data-testid="relic-callout"]:not([hidden])')];
    const previous = live;
    live = new Set();
    if (labels.length) quietSince = undefined;
    else quietSince ??= now;
    const ui = [...combat.querySelectorAll('.hud, .console, .plate, .intent, .badge, .unit-name, .status-line, .hand .card.selected')];
    for (const el of labels) {
      const key = el.dataset.calloutRelic || el.textContent!;
      let rec = current.get(el);
      if (!rec || rec.key !== key) {
        rec = { key, clearMs: 0, collision: '' };
        current.set(el, rec);
        history.push(rec);
      }
      if (opacity(el) < 0.5) continue;
      const r = el.getBoundingClientRect();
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
    for (const rec of previous) delete rec.since;
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return {
    done: () => history.length > 0 && quietSince !== undefined && performance.now() - quietSince > 600,
    stop() { cancelAnimationFrame(raf); return { labels: history, clipped: [...clipped] }; },
  };
}
