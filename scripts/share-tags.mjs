/**
 * Link previews. This is the one place that builds the Open Graph and Twitter
 * tags for the front page, the cabinet pages and the game pages, so a link
 * pasted into a chat shows the game instead of a bare address.
 */
export const SITE_URL = 'https://games.cat-herding.net';

export const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * The tags of one page. `path` and `image` are site paths such as "/nyan-noodle/".
 * `own` names the tags that the page already has. A title, text or picture of its own
 * stays alone, without a size or text that belongs to ours. When a page has one only for
 * Twitter, ours is added for everybody else.
 */
export function shareTags({ title, description, path, image }, own = new Set()) {
  const has = (key) => {
    const part = key.match(/title|description|image/)?.[0];
    if (!part) return own.has(key);
    return own.has(`og:${part}`) || (key.startsWith('twitter:') && own.has(key));
  };
  const rows = [
    ['property', 'og:type', 'website'],
    ['property', 'og:site_name', 'Cat Herding Games'],
    ['property', 'og:title', title],
    ['property', 'og:description', description],
    ['property', 'og:url', SITE_URL + path],
    ['property', 'og:image', SITE_URL + image],
    ['property', 'og:image:width', '1200'],
    ['property', 'og:image:height', '630'],
    ['property', 'og:image:alt', title],
    ['name', 'twitter:card', 'summary_large_image'],
    ['name', 'twitter:title', title],
    ['name', 'twitter:description', description],
    ['name', 'twitter:image', SITE_URL + image],
  ];
  return rows
    .filter(([, key]) => !has(key))
    .map(([kind, key, value]) => `  <meta ${kind}="${key}" content="${esc(value)}">`)
    .join('\n');
}

/** What a link to this game shows, on its own page (`path`) or in the cabinet. */
export const gameShare = (game, path) => ({
  title: `${game.title} — Cat Herding Games`,
  description: game.blurb,
  path,
  image: `/share/${game.slug}.jpg`,
});

/**
 * Add the tags to a built game page. What a game brings itself stays, the rest is
 * added. The NES games share one player page with a generic title, which gets the
 * game's name here because link previews do not run the player's script.
 */
export function addShareTags(html, game) {
  let page = html;
  if (game.kind === 'nes-rom') {
    page = page.replace(/<title>[^<]*<\/title>/, () => `<title>${esc(game.title)} — Cat Herding Games</title>`);
  }
  const metas = page.replace(/<!--[\s\S]*?-->/g, '').match(/<meta\s[^>]*>/gi) ?? [];
  const own = new Set(metas.map((tag) => tag.match(/\s(?:property|name)\s*=\s*["']?((?:og|twitter):[\w:]+)/i)?.[1].toLowerCase()).filter(Boolean));
  if (!/<\/head\s*>/i.test(page)) throw new Error(`${game.slug}: index.html has no </head> for the share tags`);
  const tags = shareTags(gameShare(game, `/${game.slug}/`), own);
  return tags ? page.replace(/<\/head\s*>/i, (end) => `${tags}\n${end}`) : page;
}
