// Scripts written into a page move into files of their own, so the page runs under a policy
// that allows only files from this site.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { inlineCode, moveInlineScripts } from '../scripts/page-scripts.mjs';

const nameOf = (code) => `inline-${createHash('sha256').update(code).digest('hex').slice(0, 16)}.js`;
/** The addresses of a page's scripts, in the order in which the browser runs them. */
const sources = (html) => [...html.matchAll(/<script\b[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]);

test('a script in the page moves into a file named after its content and runs in the same place', () => {
  const code = '\nconst CONFIG = {"index.pck":28463248};\nstart("$& <b>");\n';
  const page = `<body>\n<canvas></canvas>\n<script src="index.js"></script>\n<script>${code}</script>\n</body>`;
  const moved = moveInlineScripts(page);
  assert.deepEqual([...moved.files], [[nameOf(code), code]], 'the file holds the script, letter for letter');
  assert.equal(moved.page, page.replace(`<script>${code}</script>`, () => `<script src="${nameOf(code)}"></script>`));
  assert.deepEqual(sources(moved.page), ['index.js', nameOf(code)], 'still after index.js');

  const next = moveInlineScripts(page.replace('28463248', '28500000'));
  assert.notDeepEqual([...next.files.keys()], [...moved.files.keys()], 'other content, other name: no browser keeps an old one');
  assert.equal(moveInlineScripts(moved.page).page, moved.page, 'running twice changes nothing');
});

test('several scripts keep their order, and comments and empty tags stay', () => {
  const page =
    '<!-- the <script> below sets up --><script>one()</script><script src="two.js"></script>' +
    "<script type='module'>three()</script><script src=four.js></script><script></script>";
  const moved = moveInlineScripts(page);
  assert.equal(
    moved.page,
    `<!-- the <script> below sets up --><script src="${nameOf('one()')}"></script><script src="two.js"></script>` +
      `<script type='module' src="${nameOf('three()')}"></script><script src=four.js></script><script></script>`,
  );
  assert.deepEqual([...moved.files.values()], ['one()', 'three()']);
});

test('whatever cannot move without changing the page stops the build', () => {
  for (const [part, why] of [
    ['<script async>x()</script>', 'a file would run at another time'],
    ['<script defer>x()</script>', 'a file would run at another time'],
    ['<script type="importmap">{"imports":{}}</script>', 'an import map cannot be a file'],
    ['<script type="application/json" id="data">{}</script>', 'data is read from the page'],
    ['<button onclick="x()">Go</button>', 'a handler is a script too'],
    ["<body class='a' onload = 'x()'>", 'a handler is a script too'],
    ['<a href=" javascript:x()">Go</a>', 'a link can be a script too'],
  ]) {
    assert.ok(inlineCode(part).length > 0, `found: ${part}`);
    assert.throws(() => moveInlineScripts(`<html>${part}</html>`), /cannot move/, `${part}: ${why}`);
  }
  assert.deepEqual(inlineCode('<!-- onclick="x()" --><p title="on = off">on=1</p><script src="a.js"></script>'), []);
});
