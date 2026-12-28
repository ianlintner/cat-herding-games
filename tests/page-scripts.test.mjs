// The start script written into a page moves into a file of its own, so the page runs under a
// policy that allows only files from this site.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { inlineCode, moveInlineScripts, scriptFingerprint } from '../scripts/page-scripts.mjs';

const nameOf = (code) => `inline-${createHash('sha256').update(code).digest('hex').slice(0, 16)}.js`;
const fileTag = (code) => `<script src="${nameOf(code)}"></script>`;
/** Moves the page's script with `code` recorded as the one that has been checked. */
const move = (page, code = 'x()') => moveInlineScripts(page, scriptFingerprint(code));
/** The addresses of a page's scripts, in the order in which the browser runs them. */
const sources = (page) => [...page.matchAll(/<script\b[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]);

const START = '\nconst GODOT_CONFIG = {"args":[],"fileSizes":{"index.pck":28463248}};\nstart("$& <b> </scr" + "ipt>");\n';
const exported = (code) => `<!DOCTYPE html>\n<body>\n<canvas></canvas>\n<script src="index.js"></script>\n<script>${code}</script>\n</body>`;

test('the checked start script moves into a file named after its content and runs in the same place', () => {
  const moved = move(exported(START), START);
  assert.deepEqual([...moved.files], [[nameOf(START), START]], 'the file holds the script, letter for letter');
  assert.equal(moved.page, exported(START).replace(`<script>${START}</script>`, () => fileTag(START)), 'nothing else changes');
  assert.deepEqual(sources(moved.page), ['index.js', nameOf(START)], 'still after index.js');
  assert.deepEqual(move(moved.page, START), { page: moved.page, files: new Map() }, 'running twice changes nothing');
});

test('a new export with other file sizes moves without any change, under another name', () => {
  const bigger = START.replace('28463248', '28500000');
  const next = move(exported(bigger), START);
  assert.deepEqual([...next.files.values()], [bigger]);
  assert.notDeepEqual([...next.files.keys()], [nameOf(START)], 'other content, other name: no browser keeps an old one');
});

test('a script nobody has checked stops the build', () => {
  for (const [code, why] of [
    ['document.title = document.scripts[0].text', 'it reads itself, and a file has no text in the page'],
    [START.replace('start(', 'begin('), 'the code changed'],
    [`${START}more();`, 'code was added'],
    [START.replace('}};\n', '}}; more({});\n'), 'code behind the config'],
    [START.replace('28463248', 'document.scripts.length'), 'the config is more than data'],
  ]) {
    assert.throws(() => move(exported(code), START), /cannot move into a file unchecked/, why);
  }
  assert.throws(() => moveInlineScripts(exported(START), undefined), new RegExp(scriptFingerprint(START)), 'it says what to record');
  assert.throws(() => move(`${exported(START)}<script>x()</script>`, START), /cannot move into a file/, 'a second script');
});

test('the checked script keeps its place among scripts from files', () => {
  const moved = move(`<script src="one.js"></script><script type='text/javascript'>x()</script><script src=two.js></script><script></script>`);
  assert.equal(moved.page, `<script src="one.js"></script>${fileTag('x()')}<script src=two.js></script><script></script>`);
  assert.deepEqual([...moved.files.values()], ['x()']);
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
    const moved = move(page);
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
    assert.deepEqual(move(page), { page, files: new Map() }, page);
  }
});

test('whatever cannot move without changing the page stops the build, checked or not', () => {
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
    const code = /<script[^>]*>([^<]*)/.exec(part)?.[1];
    assert.throws(() => move(`<!DOCTYPE html>${part}`, code), /cannot move into a file/, `${part}: ${why}`);
  }
});
