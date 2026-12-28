/**
 * Moves the scripts written into a page into files of their own.
 *
 * A Godot web export starts from a script inside index.html that holds the sizes of the
 * exported files, so it changes with every build. Our policy for such a game allows scripts
 * from this site but none inside the page, and a fingerprint of that one script would have to
 * be renewed in staticwebapp.config.json each time. As a file it needs no exception. The name
 * comes from the content, so a browser never runs the script of an older build.
 *
 * Only plain scripts move, because only they run the same way from a file. Anything else that
 * runs from inside the page, or could, stops the build.
 */
import { createHash } from 'node:crypto';
import { html, parse } from 'parse5';

/** The elements a browser makes of the page. `inert` ones wait inside a <template>. */
function* elements(node, inert = false) {
  for (const child of node.childNodes ?? []) {
    if (child.tagName) yield { el: child, inert };
    yield* elements(child, inert);
    if (child.content) yield* elements(child.content, true);
  }
}

const has = (el, name) => el.attrs.some((a) => a.name === name);
const codeOf = (el) => el.childNodes.map((text) => text.value).join('');
/** A script with its code in the page. `src` counts in HTML only, SVG does not know it. */
const isInline = (el) => el.tagName === 'script' && codeOf(el) !== '' && !(el.namespaceURI === html.NS.HTML && has(el, 'src'));
/** As the browser reads an address: spaces around it and line breaks in it do not count. */
const isScriptAddress = (value) => /^[\0- ]*javascript:/i.test(value.replace(/[\t\n\r]/g, ''));

/** Everything in the page that a policy without 'unsafe-inline' refuses to run. */
export function inlineCode(page) {
  const found = [];
  for (const { el } of elements(parse(page))) {
    if (isInline(el)) found.push(`<${el.tagName}> ${codeOf(el).trim()}`);
    for (const { name, value } of el.attrs) {
      if (/^on/.test(name) || name === 'srcdoc' || isScriptAddress(value)) found.push(`<${el.tagName} ${name}="${value}">`);
    }
  }
  return found;
}

/** Runs the same from a file: a plain script with no attribute but its type, that never asks where it is. */
function isPlain({ el, inert }) {
  return (
    isInline(el) &&
    !inert &&
    el.namespaceURI === html.NS.HTML &&
    el.sourceCodeLocation.endTag &&
    el.attrs.every((a) => a.name === 'type' && /^(text|application)\/javascript$/i.test(a.value)) &&
    !codeOf(el).includes('currentScript')
  );
}

/** The page without scripts of its own, and the files it loads instead (name to text). */
export function moveInlineScripts(page) {
  const all = [...elements(parse(page, { sourceCodeLocationInfo: true }))];
  const files = new Map();
  let moved = '';
  let done = 0;
  for (const { el } of all.filter(isPlain)) {
    const code = codeOf(el);
    const name = `inline-${createHash('sha256').update(code).digest('hex').slice(0, 16)}.js`;
    files.set(name, code);
    moved += `${page.slice(done, el.sourceCodeLocation.startOffset)}<script src="${name}"></script>`;
    done = el.sourceCodeLocation.endOffset;
  }
  moved += page.slice(done);
  const left = inlineCode(moved);
  if (files.size && all.some(({ el }) => el.tagName === 'base' && has(el, 'href'))) left.push('<base> sends the browser elsewhere for the files');
  if (left.length) throw new Error(`this page runs code that cannot move into a file: ${left[0].slice(0, 160)}`);
  return { page: moved, files };
}
