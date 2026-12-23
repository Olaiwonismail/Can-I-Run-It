import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createElement as h } from 'react';
import { render } from 'ink';
import { App, detailLines, helpLines, keyBar } from '../src/tui.js';
import { opener, pageUrl } from '../src/open.js';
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

test('keys: search, open, go back, quit', async () => {
  const t = start(60, 20);
  await t.press('/', ...'gemma-4-e4b');
  assert.match(t.stdout.last, /1 found/);
  await t.press('\r');
  assert.match(await t.press('\r'), /Hardware fit/);
  assert.doesNotMatch(t.stdout.last, /Run it|ollama/i);
  assert.match(await t.press('\x1b'), /MODEL/);
  await t.press('q');
  await t.done;
});

test('tabs, sorting and moving', async () => {
  const t = start(80, 24);
  assert.match(await t.press('g'), /YOUR PC[^]*CPU[^]*VRAM[^]*Recommended[^]*MODEL +TOK\/S +FIT +USE/);
  assert.match(await t.press('\t', 's'), /sorted by biggest/);
  assert.match(await t.press('\x1b[B', '\x1b[B'), /3 of \d+/);
  assert.match(await t.press('1'), /best first/);
  assert.match(await t.press('/', 'zzzz'), /Nothing matches/);
  await t.press('\x1b', 'q');
  await t.done;
});

test('filters: change, show what is active, clear', async () => {
  const t = start(80, 24);
  assert.match(await t.press('f'), /Task[^]*Size[^]*Fit[^]*License/);
  assert.match(await t.press('\x1b[C', '\x1b[C', '\r'), /filter: Coding[^]*Coder/);
  assert.match(await t.press('x'), /best first/);
  await t.press('q');
  await t.done;
});

test('right and left switch between the list and the details', async () => {
  const t = start(120, 24);
  await t.press('g');
  const name = () => t.stdout.last.split('\n').find(l => /^> +\d/.test(l)).slice(0, 30), before = name();
  assert.match(t.stdout.last, /Hardware fit/);
  await t.press('\x1b[C', ...Array(12).fill('\x1b[B'));
  assert.equal(name(), before);                               // the list stayed put
  assert.doesNotMatch(t.stdout.last, /Hardware fit/);        // the details scrolled
  assert.match(t.stdout.last, /back to list/);
  await t.press('\x1b[D', '\x1b[B');
  assert.notEqual(name(), before);
  assert.match(t.stdout.last, /Hardware fit/);
  await t.resize(60, 20);
  assert.match(await t.press('\x1b[C'), /Hardware fit/);
  assert.match(await t.press('\x1b[D'), /MODEL/);
  await t.press('q');
  await t.done;
});

test('the active side is marked in text, not only in colour', async () => {
  const t = start(120, 30);
  await t.press('g');
  assert.match(t.stdout.last, /> MODELS +=+/);
  assert.match(t.stdout.last, /  DETAILS +-+/);
  await t.press('\x1b[C');
  assert.match(t.stdout.last, /  MODELS +-+/);
  assert.match(t.stdout.last, /> DETAILS +=+/);
  await t.press('q');
  await t.done;
});

test('o opens the page of the selected model from every view, and says so when it cannot', async () => {
  const urls = [], openPage = async u => { urls.push(u); return urls.length < 4; };
  const t = start(120, 30, { openPage });
  assert.match(await t.press('o'), /Opening .+ in your browser/);
  await t.press('\x1b[C', 'o');
  await t.resize(60, 20);
  await t.press('\x1b[B', '\r', 'o');
  assert.match(await t.press('o'), /No browser to open here/);
  assert.equal(urls.length, 4);
  assert.ok(urls.every(u => /^https:\/\/huggingface\.co\/[\w.-]+\/[\w.-]+$/.test(u)));
  assert.equal(urls[0], urls[1]);
  assert.notEqual(urls[1], urls[2]);
  await t.press('/', 'o');
  assert.equal(urls.length, 4);                               // typing an "o" is just typing
  await t.press('\x1b', 'q');
  await t.done;
});

test('m measures, shows progress, keeps the selected model, and esc stops it', async () => {
  let finish, signal;
  const measure = (h, o) => { o.onStep('warming up test (2 of 3)'); signal = o.signal; return new Promise(r => { finish = r; }); };
  const t = start(140, 30, { measure, keep: (h, r) => ({ CPU: { factor: r.factor, name: r.name, at: '2026-12-22' }, exact: {} }) });
  await t.press('2', '\x1b[B', '\x1b[B');
  const title = () => t.stdout.last.split('\n').find(l => /^> (?!MODELS)/.test(l)).match(/^> +(\S+)/)[1], before = title();
  assert.match(await t.press('m'), /Speed test: warming up test \(2 of 3\)/);
  await t.press('\x1b');
  assert.ok(signal.aborted);
  assert.match(t.stdout.last, /Speed test stopped/);
  await t.press('m');
  finish({ name: 'test', tps: 9, factor: 1.4 });
  assert.match(await t.press('z'), /Adjusted to a test/);
  assert.equal(title(), before);
  await t.press('q');
  await t.done;
});

test('says when it is using the saved list', async () => {
  const t = start(120, 30, { saved: 'offline, model list from 9h ago' });
  assert.match(await t.press('j'), /YOUR PC +offline, model list from 9h ago/);
  await t.press('q');
  await t.done;
});

test('m without Ollama falls back to the estimates and says so', async () => {
  const t = start(80, 24, { measure: async () => { throw new Error('Ollama is not running (see ollama.com).'); } });
  assert.match(await t.press('m'), /Ollama is not running \(see ollama\.com\)\. Using estimates from your hardware\./);
  await t.press('q');
  await t.done;
});

test('links: safe ids only, and no opener over SSH or without a desktop', () => {
  assert.equal(pageUrl({ id: 'Qwen/Qwen3.5-9B' }), 'https://huggingface.co/Qwen/Qwen3.5-9B');
  assert.equal(pageUrl({ id: 'a/b&calc' }), null);
  assert.equal(opener('win32', {})[0], 'rundll32');
  assert.equal(opener('darwin', {})[0], 'open');
  assert.equal(opener('linux', { DISPLAY: ':0' })[0], 'xdg-open');
  assert.equal(opener('linux', {}), null);
  assert.equal(opener('win32', { SSH_CONNECTION: 'x' }), null);
});

test('resizing switches between one and two panes', async () => {
  const t = start(120, 30);
  await t.press('g');
  assert.match(t.stdout.last, /Hardware fit/);
  assert.doesNotMatch(await t.resize(50, 20), /Hardware fit/);
  assert.match(await t.resize(120, 30), /Hardware fit/);
  await t.press('q');
  await t.done;
});

test('? explains the keys and the words, and goes back to where you were', async () => {
  const t = start(80, 24);
  await t.press('\x1b[B', '\r');
  const before = t.stdout.last;
  assert.match(before, /\? +help/);
  assert.match(await t.press('?'), /HELP +more below[^]*Keys:[^]*up\/down/);
  assert.match(await t.press('G', ' '), /Context +How much text/);
  assert.equal(await t.press('\x1b'), before);
  await t.press('/', '?');
  assert.doesNotMatch(t.stdout.last, /HELP/);                 // typing a "?" is just typing
  for (const w of [20, 39, 40, 79, 200]) assert.ok(helpLines(w).every(l => l.reduce((n, s) => n + s.t.length, 0) <= w), `help at ${w}`);
  await t.press('\x1b', 'q');
  await t.done;
});

test('details: ratings stand out, points are separate, long lines stay readable', () => {
  const m = rate(hw, all).find(x => x.best.fits && x.quants.length > 5), lines = detailLines(hw, m, 8192, 200), text = lines.map(l => l.map(s => s.t).join(''));
  const load = lines.find(l => l[0].t.startsWith('Load on PC'));
  assert.match(load[1].t, /^(Light|Medium|Heavy)$/);
  assert.ok(load[1].p.color && !load[2].p?.color);
  assert.ok(text.filter(l => l.startsWith('- ')).length >= 5);
  assert.ok(text.slice(text.indexOf('Versions:')).every(l => l.length <= 58));
  assert.ok(text.indexOf('Versions:') > text.indexOf('While it runs:'));
});

test('spare height becomes space between the parts, then between the models', async () => {
  const gaps = s => { const l = s.split('\n'), at = l.findIndex(x => /^> +1 /.test(x)); return { list: !l[at + 1].slice(0, 45).trim(), heading: !l[at - 2].slice(0, 45).trim() }; };
  const t = start(108, 23);
  assert.deepEqual(gaps(await t.resize(108, 24)), { list: false, heading: false });
  assert.deepEqual(gaps(await t.resize(108, 30)), { list: false, heading: true });
  assert.deepEqual(gaps(await t.resize(108, 60)), { list: true, heading: true });
  await t.press('q');
  await t.done;
});

test('search also looks on Hugging Face, below the matches from the list', async () => {
  const other = { ...models[0], id: 'someone/Zed-3-8B', repo: 'x/Zed-3-8B-GGUF', name: 'Zed-3-8B', lab: 'someone' }, asked = [];
  let answer;
  const find = (q, o) => { asked.push([q, o.known.length]); return new Promise((ok, no) => { answer = { ok, no }; }); };
  const t = start(110, 30, { find }), settle = () => new Promise(r => setTimeout(r, 60));
  await t.press('/', ...'zed');
  assert.match(t.stdout.last, /0 found/); assert.match(t.stdout.last, /search Hugging Face too/); assert.equal(asked.length, 0);
  assert.match(await t.press('\r'), /Searching Hugging Face/);
  answer.ok([other]); await settle();
  assert.match(t.stdout.last, /1 more on Hugging Face/); assert.match(t.stdout.last, /by someone/);
  assert.match(await t.press('/', '-'), /0 found/);                     // another name, so those answers no longer apply
  await t.press('\x1b', '/', ...'gemma', '\r');
  assert.ok(asked.at(-1)[1] > 0);                                       // told what is already on screen
  answer.ok([other]); await settle();
  assert.match(t.stdout.last, /\d+ found, 1 more on Hugging Face/);
  await t.press('\x1b', '/', ...'nope', '\r'); answer.ok([]); await settle();
  assert.match(t.stdout.last, /Not on Hugging Face either/);
  await t.press('\x1b', '/', ...'fails', '\r'); answer.no(new Error('Could not reach Hugging Face to look it up.')); await settle();
  assert.match(t.stdout.last, /Could not reach Hugging Face/);
  await t.press('q', 'q');
});
