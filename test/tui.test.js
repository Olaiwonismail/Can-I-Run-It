import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createElement as h } from 'react';
import { render } from 'ink';
import { App, detailLines, keyBar } from '../src/tui.js';
import { rate } from '../src/recommend.js';
import { logoColumn, logoFor, setFineLogos, supportsFine } from '../src/render.js';
import { analyse } from '../src/estimate.js';

const { models } = JSON.parse(fs.readFileSync(new URL('../data/snapshot.json', import.meta.url), 'utf8'));
const hw = { platform: 'win32', cpu: { name: 'Test CPU' }, ram: { total: 34, free: 15, bandwidth: 80 }, gpus: [], integrated: [], diskFree: 26 };
const all = analyse(hw, models, 8192);
Object.assign(hw, { os: 'Windows 11 Pro' });
const strip = s => s.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '');

test('fine logos exist for every lab and are skipped where they cannot be drawn', () => {
  setFineLogos(true);
  for (const m of models) assert.match(logoFor(m.lab).art.join(''), /[\u2801-\u28ff]/, m.lab);
  setFineLogos(false);
  assert.equal(supportsFine({}, 'win32'), false);
  assert.equal(supportsFine({ WT_SESSION: 'x' }, 'win32'), true);
  assert.equal(supportsFine({ TERM: 'linux' }, 'linux'), false);
  assert.equal(supportsFine({ TERM: 'xterm-256color', LANG: 'en_US.UTF-8' }, 'linux'), true);
});

test('every logo sits on the right, starting on the first line, whatever the lab', () => {
  const rated = rate(hw, all), labs = [...new Map(rated.map(m => [m.lab, m])).values()];
  for (const fine of [true, false]) {
    setFineLogos(fine);
    for (const width of fine ? [44, 50, 65, 80, 120] : [68, 80, 120]) for (const m of labs) {
      const lines = detailLines(hw, m, 8192, width).map(l => l.map(s => s.t).join(''));
      const col = logoColumn(width), at = `${m.lab} at ${width}`;
      assert.ok(lines[0].startsWith(m.name.slice(0, 10)), at);
      assert.ok(lines.slice(0, 3).some(l => l.slice(col.text + 3).trim()), at);
      assert.ok(lines.every(l => l.length <= width && !/^[A-Z][a-z. ]+\.\. /.test(l)), at);
    }
  }
  setFineLogos(false);
});

test('key bar drops whole hints, never cuts one', () => {
  const keys = [['up/down', 'move', 1], ['enter', 'details', 3], ['q', 'quit', 2]], text = w => keyBar(keys, w).map(s => s.t).join('');
  assert.equal(text(80), ' up/down  move   enter  details   q  quit');
  assert.equal(text(30), ' enter  details   q  quit');
  assert.equal(text(16), ' enter  details');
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
  assert.match(await t.press('g'), /YOUR PC[^]*CPU[^]*VRAM[^]*Recommended[^]*MODEL +TOK\/S +FIT +USE/);
  assert.match(await t.press('\t', 's'), /sorted by biggest/);
  assert.match(await t.press('\x1b[B', '\x1b[B'), /3 of \d+/);
  assert.match(await t.press('1'), /best first/);
  assert.match(await t.press('/', 'zzzz'), /Nothing matches/);
  await t.press('\x1b', 'q');
  assert.equal(await t.done, null);
});

test('filters: change, show what is active, clear', async () => {
  const t = start(80, 24);
  assert.match(await t.press('f'), /Task[^]*Size[^]*Fit[^]*License/);
  assert.match(await t.press('\x1b[C', '\x1b[C', '\r'), /filter: Coding[^]*Coder/);
  assert.match(await t.press('x'), /best first/);
  await t.press('q');
  await t.done;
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
