import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createElement as h } from 'react';
import { render, renderToString } from 'ink';
import { App } from '../src/tui.js';
import { logoFor, setFineLogos, supportsFine } from '../src/render.js';
import { analyse } from '../src/estimate.js';

const { models } = JSON.parse(fs.readFileSync(new URL('../data/snapshot.json', import.meta.url), 'utf8'));
const hw = { platform: 'win32', cpu: { name: 'Test CPU' }, ram: { total: 34, free: 15, bandwidth: 80 }, gpus: [], integrated: [], diskFree: 26 };
const all = analyse(hw, models, 8192);
const strip = s => s.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '');

for (const fine of [false, true]) test(`every screen size fits: nothing wider or taller than the window (${fine ? 'fine' : 'ASCII'} logos)`, () => {
  setFineLogos(fine);
  const allowed = fine ? /^[\x20-\x7e\u2800-\u28ff]*$/ : /^[\x20-\x7e]*$/;
  for (const columns of [20, 30, 40, 60, 80, 95, 96, 120, 200]) for (const rows of [8, 12, 14, 24, 50]) for (const initialOpen of [false, true]) {
    const out = strip(renderToString(h(App, { hw, models: all, ctx: 8192, size: { columns, rows }, initialOpen }), { columns })).split('\n');
    const at = `${columns}x${rows} open=${initialOpen}`;
    assert.ok(out.length <= rows, `${at}: ${out.length} lines`);
    assert.ok(out.every(l => l.length <= columns), `${at}: ${Math.max(...out.map(l => l.length))} wide`);
    assert.ok(out.every(l => allowed.test(l)), `${at}: unexpected character`);
  }
  setFineLogos(false);
});

test('fine logos exist for every lab and are skipped where they cannot be drawn', () => {
  setFineLogos(true);
  for (const m of models) assert.match(logoFor(m.lab).art.join(''), /[\u2801-\u28ff]/, m.lab);
  setFineLogos(false);
  assert.equal(supportsFine({}, 'win32'), false);
  assert.equal(supportsFine({ WT_SESSION: 'x' }, 'win32'), true);
  assert.equal(supportsFine({ TERM: 'linux' }, 'linux'), false);
  assert.equal(supportsFine({ TERM: 'xterm-256color', LANG: 'en_US.UTF-8' }, 'linux'), true);
});

function start(columns, rows, props = {}) {
  const stdout = Object.assign(new EventEmitter(), { columns, rows, isTTY: true, last: '', write(s, ...a) { if (strip(s).trim()) this.last = strip(s); a.find(x => typeof x === 'function')?.(); return true; } });
  const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode() { return this; }, ref() {}, unref() {} });
  const app = render(h(App, { hw, models: all, ctx: 8192, ...props }), { stdout, stdin, debug: true, interactive: true, patchConsole: false, exitOnCtrlC: false });
  const done = app.waitUntilExit();
  const wait = () => new Promise(r => setTimeout(r, 60));
  return { stdout, done, async press(...keys) { for (const k of keys) { stdin.write(k); await wait(); } return stdout.last; },
    async resize(c, r) { stdout.columns = c; stdout.rows = r; stdout.emit('resize'); await wait(); return stdout.last; } };
}

test('keys: search, open, go back, quit with the selected model', async () => {
  const t = start(60, 20);
  await t.press('/', ...'gemma-4-e4b');
  assert.match(t.stdout.last, /1 found/);
  await t.press('\r');
  assert.match(await t.press('\r'), /Run it/);
  assert.match(await t.press('\x1b'), /MODEL/);
  await t.press('q');
  assert.equal((await t.done).name, 'gemma-4-E4B-it');
});

test('tabs, sorting and moving', async () => {
  const t = start(80, 24);
  assert.match(await t.press('s'), /sorted by biggest/);
  assert.match(await t.press('\x1b[B', '\x1b[B'), /3 of \d+/);
  assert.match(await t.press('1'), /biggest at a usable speed/);
  assert.match(await t.press('/', 'zzzz'), /Nothing matches/);
  await t.press('\x1b', 'q');
  assert.equal(await t.done, null);
});

test('resizing switches between one and two panes', async () => {
  const t = start(120, 30);
  await t.press('g');
  assert.match(t.stdout.last, /Run it/);
  assert.doesNotMatch(await t.resize(50, 20), /Run it/);
  assert.match(await t.resize(120, 30), /Run it/);
  await t.press('q');
  assert.ok((await t.done).name);
});
