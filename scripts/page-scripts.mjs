/**
 * Moves the start script written into a page into a file of its own.
 *
 * A Godot web export starts from a script inside index.html that holds the sizes of the
 * exported files, so it changes with every build. Our policy for such a game allows scripts
 * from this site but none inside the page, and a fingerprint of that one script would have to
 * be renewed in staticwebapp.config.json each time. As a file it needs no exception. The name
 * comes from the content, so a browser never runs the script of an older build.
 *
 * A script can tell whether it runs from the page or from a file, and no tag says whether it
 * does. So only the script somebody has looked at moves: the manifest holds its fingerprint,
 * taken without the data Godot writes into it for each export. Anything else that runs from
 * inside the page, or could, stops the build.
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

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

/** The one line of Godot's start script that every export rewrites, with the sizes of its files. */
const CONFIG_LINE = /^(const GODOT_CONFIG = )(\{.*\})(;)$/m;
const isData = (text) => {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
};

/** A script's fingerprint: all of its code. Godot's config counts only if it is more than data. */
export function scriptFingerprint(code) {
  return sha256(code.replace(CONFIG_LINE, (line, start, config, end) => (isData(config) ? `${start}{}${end}` : line)));
}

/**
 * The page with its start script in a file, and that file (name to text). `known` is the
 * fingerprint of the start script that has been checked to do the same from a file.
 */
export function moveInlineScripts(page, known) {
  const all = [...elements(parse(page, { sourceCodeLocationInfo: true }))];
  const files = new Map();
  let moved = '';
  let done = 0;
  for (const { el } of all.filter(isPlain)) {
    const code = codeOf(el);
    const fingerprint = scriptFingerprint(code);
    if (fingerprint !== known) {
      throw new Error(
        `this page runs code that cannot move into a file unchecked: a script with fingerprint ${fingerprint}. ` +
          'If it does the same from a file, record that as "startScript" of the game in games.json.',
      );
    }
    const name = `inline-${sha256(code).slice(0, 16)}.js`;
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
