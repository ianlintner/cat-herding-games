// Scripts written into a page move into files of their own, so the page runs under a policy
// that allows only files from this site.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { inlineCode, moveInlineScripts } from '../scripts/page-scripts.mjs';

const nameOf = (code) => `inline-${createHash('sha256').update(code).digest('hex').slice(0, 16)}.js`;
const fileTag = (code) => `<script src="${nameOf(code)}"></script>`;
/** The addresses of a page's scripts, in the order in which the browser runs them. */
const sources = (page) => [...page.matchAll(/<script\b[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]);

test('a script in the page moves into a file named after its content and runs in the same place', () => {
  const code = '\nconst CONFIG = {"index.pck":28463248};\nstart("$& <b> </scr" + "ipt>");\n';
  const page = `<!DOCTYPE html>\n<body>\n<canvas></canvas>\n<script src="index.js"></script>\n<script>${code}</script>\n</body>`;
  const moved = moveInlineScripts(page);
  assert.deepEqual([...moved.files], [[nameOf(code), code]], 'the file holds the script, letter for letter');
  assert.equal(moved.page, page.replace(`<script>${code}</script>`, () => fileTag(code)), 'nothing else changes');
  assert.deepEqual(sources(moved.page), ['index.js', nameOf(code)], 'still after index.js');

  const next = moveInlineScripts(page.replace('28463248', '28500000'));
  assert.notDeepEqual([...next.files.keys()], [...moved.files.keys()], 'other content, other name: no browser keeps an old one');
  assert.deepEqual(moveInlineScripts(moved.page), { page: moved.page, files: new Map() }, 'running twice changes nothing');
});

test('several scripts keep their order', () => {
  const moved = moveInlineScripts(
    `<script>one()</script><script src="two.js"></script><script type='text/javascript'>three()</script><script src=four.js></script><script></script>`,
  );
  assert.equal(moved.page, `${fileTag('one()')}<script src="two.js"></script>${fileTag('three()')}<script src=four.js></script><script></script>`);
  assert.deepEqual([...moved.files.values()], ['one()', 'three()']);
});

test('a plain script moves however it is written', () => {
  for (const [page, want] of [
    ['<SCRIPT>x()</SCRIPT>', fileTag('x()')],
    ['<script\n>x()</script\n>', fileTag('x()')],
    ['<script/>x()</script foo>', fileTag('x()')],
    ['<script type="TEXT/JavaScript">x()</script>', fileTag('x()')],
    ['<!--><script>x()</script><!-- -->', `<!-->${fileTag('x()')}<!-- -->`],
    ['<!-- a --!><script>x()</script><!-- b -->', `<!-- a --!>${fileTag('x()')}<!-- b -->`],
    ['<table><script>x()</script></table>', `<table>${fileTag('x()')}</table>`],
  ]) {
    const moved = moveInlineScripts(page);
    assert.equal(moved.page, want, page);
    assert.deepEqual([...moved.files.values()], ['x()'], page);
  }
});

test('text that only looks like a script stays as it is', () => {
  for (const page of [
    '<!-- <script>x()</script> <a onclick="x()"> -->',
    '<textarea><script>x()</script></textarea>',
    '<title><script>x()</script></title>',
    '<p title="<script>x()</script>">on = off, onclick="x()"</p>',
    '<style>a > b { content: "<x onclick=1>" }</style>',
    '<noscript><p onclick="x()"><script>x()</script></p></noscript>',
    '<a href="?next=javascript:x()" data-onclick="x()">Go</a>',
  ]) {
    assert.deepEqual(inlineCode(page), [], page);
    assert.deepEqual(moveInlineScripts(page), { page, files: new Map() }, page);
  }
});

test('whatever cannot move without changing the page stops the build', () => {
  for (const [part, why] of [
    ['<script async>x()</script>', 'a file would run at another time'],
    ['<script defer>x()</script>', 'a file would run at another time'],
    ['<script nomodule>x()</script>', 'new browsers skip it'],
    ['<script type="module">import("./a.js")</script>', 'a module knows its own address, and the page can hold only one of each address'],
    ['<script type="importmap">{"imports":{}}</script>', 'an import map cannot be a file'],
    ['<script type="application/json" id="data">{}</script>', 'data is read from the page'],
    ['<script id="start">x()</script>', 'something may look for it'],
    ['<script data-src="a.js">x()</script>', 'something may look for it'],
    ['<script title=" src=a.js">x()</script>', 'src inside a value is no src'],
    ['<script>document.currentScript.before("x")</script>', 'it asks which script it is'],
    ['<script>x()', 'no end tag'],
    ['<svg><script>x()</script></svg>', 'a script in a drawing'],
    ['<svg><script src="a.js">x()</script></svg>', 'a drawing does not know src'],
    ['<template><script>x()</script></template>', 'it runs when somebody copies it'],
    ['<base href="/elsewhere/"><script>x()</script>', 'the file would be looked for elsewhere'],
    ['<button onclick="x()">Go</button>', 'a handler is a script too'],
    ["<body class='a' onload = 'x()'>", 'a handler is a script too'],
    ['<script src="a.js" onload="x()"></script>', 'a handler is a script too'],
    ['<svg/onload=x()>', 'a slash is a space'],
    ['<img src="a.png"onerror="x()">', 'the space may be missing'],
    ['<img alt="a > b"\nONERROR\n=\nx()>', 'capitals and lines do not matter'],
    ['<a href=" javascript:x()">Go</a>', 'a link can be a script too'],
    ['<a href="java\tscript:x()">Go</a>', 'a browser skips tabs and lines in an address'],
    ['<a href="&#106;avascript&colon;x()">Go</a>', 'a browser reads the letters behind the codes'],
    ['<form action="JavaScript:x()"></form>', 'a form can be a script too'],
    ['<iframe srcdoc="<script>x()</script>"></iframe>', 'a page inside the page'],
  ]) {
    assert.throws(() => moveInlineScripts(`<!DOCTYPE html>${part}`), /cannot move into a file/, `${part}: ${why}`);
  }
});
