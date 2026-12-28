/**
 * Moves the scripts written into a page into files of their own.
 *
 * A Godot web export starts from a script inside index.html that holds the sizes of the
 * exported files, so it changes with every build. Our policy for such a game allows scripts
 * from this site but none inside the page, and a fingerprint of that one script would have to
 * be renewed in staticwebapp.config.json each time. As a file it needs no exception. The name
 * comes from the content, so a browser never runs the script of an older build.
 */
import { createHash } from 'node:crypto';

/** A comment, which only looks like code, or a script with its attributes and its text. */
const PIECE = /<!--[\s\S]*?-->|<script((?:\s(?:"[^"]*"|'[^']*'|[^'">])*)?)>([\s\S]*?)<\/script\s*>/gi;
/** Scripts that run at the same moment from a file. `async`, `defer` or an import map would not. */
const MOVABLE = /^\s*(?:type\s*=\s*["']?(?:module|text\/javascript|application\/javascript)["']?\s*)?$/i;
const isFile = (attrs) => /\ssrc\s*=/i.test(attrs);

/** Everything in the page that a policy without 'unsafe-inline' refuses to run. */
export function inlineCode(html) {
  const found = [];
  const rest = html.replace(PIECE, (piece, attrs, code) => {
    if (attrs !== undefined && !isFile(attrs) && code.trim()) found.push(piece);
    return '';
  });
  for (const [tag] of rest.matchAll(/<[a-z](?:"[^"]*"|'[^']*'|[^'">])*>/gi)) {
    const names = tag.replace(/=\s*(?:"[^"]*"|'[^']*')/g, '=');
    if (/\son[a-z]+\s*=/i.test(names) || /=\s*["']?\s*javascript:/i.test(tag)) found.push(tag);
  }
  return found;
}

/** The page without scripts of its own, and the files it loads instead (name to text). */
export function moveInlineScripts(html) {
  const files = new Map();
  const page = html.replace(PIECE, (piece, attrs, code) => {
    if (attrs === undefined || isFile(attrs) || !code.trim() || !MOVABLE.test(attrs)) return piece;
    const name = `inline-${createHash('sha256').update(code).digest('hex').slice(0, 16)}.js`;
    files.set(name, code);
    return `<script${attrs.trimEnd()} src="${name}"></script>`;
  });
  const left = inlineCode(page);
  if (left.length) throw new Error(`cannot move this out of the page: ${left[0].slice(0, 120)}`);
  return { page, files };
}
