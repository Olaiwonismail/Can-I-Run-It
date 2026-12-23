import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readBrowser } from '../page/browser.js';
import { listChips, chipName, lookupApple, lookupGpu } from '../src/gpus.js';

const win = v => `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${v}.0.0.0 Safari/537.36`;
const macOs = tail => `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) ${tail}`;
const angle = (maker, name) => `ANGLE (${maker}, ${name} (0x00002882) Direct3D11 vs_5_0 ps_5_0, D3D11)`;

test('Chrome gives the real card and memory', () => {
  const a = readBrowser({ ua: win(156), memory: 32, threads: 16, renderer: angle('NVIDIA', 'NVIDIA GeForce RTX 4060 Laptop GPU') });
  assert.deepEqual([a.gpu, a.ram, a.sure.ram], ['rtx 4060 laptop', 32, false]);
  assert.equal(a.says, 'Your browser reports RTX 4060 Laptop, 32 GB of memory or more and 16 processor threads. Change anything it got wrong.');
  const b = readBrowser({ ua: win(156), memory: 16, threads: 12, renderer: angle('Intel', 'Intel(R) Iris(R) Xe Graphics') });
  assert.deepEqual([b.gpu, b.ram, b.sure.ram], ['none', 16, true]);
  assert.match(b.says, /Intel Iris Xe Graphics, 16 GB of memory and/);
  assert.equal(readBrowser({ ua: win(156), memory: 16, renderer: angle('AMD', 'AMD Radeon RX 7900 XTX') }).gpu, 'rx 7900 xtx');
  assert.equal(readBrowser({ ua: win(156), memory: 16, renderer: angle('Intel', 'Intel(R) Arc(TM) B580 Graphics') }).gpu, 'arc b580');
  assert.equal(readBrowser({ ua: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/156.0', memory: 16, renderer: 'ANGLE (NVIDIA Corporation, NVIDIA GeForce RTX 3090/PCIe/SSE2, OpenGL 4.5.0)' }).gpu, 'rtx 3090');
  assert.equal(readBrowser({ ua: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/156.0', memory: 16, renderer: 'ANGLE (AMD, AMD Radeon RX 6800 XT (radeonsi, navi21, LLVM 17.0.6), OpenGL 4.6)' }).gpu, 'rx 6800 xt');
});

test('"8 GB" from an older Chrome means 8 or more, so it is not used', () => {
  const a = readBrowser({ ua: win(140), memory: 8, threads: 8, renderer: angle('NVIDIA', 'NVIDIA GeForce RTX 3060') });
  assert.deepEqual([a.ram, a.gpu], [null, 'rtx 3060']);
  assert.match(a.says, /8 GB of memory or more.*won’t say your exact memory size/);
  assert.equal(readBrowser({ ua: win(156), memory: 8, renderer: angle('NVIDIA', 'NVIDIA GeForce RTX 3060') }).ram, 8);
});

test('Macs: the chip from Chrome, nothing from Safari, no graphics on Intel', () => {
  const m = readBrowser({ ua: macOs('Chrome/156.0.0.0 Safari/537.36'), memory: 16, renderer: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Pro, Unspecified Version)' });
  assert.deepEqual([m.gpu, m.ram], ['m4 pro', 16]);
  assert.match(m.says, /reports Apple M4 Pro and 16 GB of memory\. /);
  const s = readBrowser({ ua: macOs('Version/19.0 Safari/605.1.15'), threads: 8, renderer: 'Apple GPU' });
  assert.deepEqual([s.gpu, s.ram], [null, null]);
  assert.match(s.says, /won’t say your chip and memory size, so pick those/);
  assert.equal(readBrowser({ ua: macOs('Chrome/156.0.0.0'), memory: 16, renderer: 'ANGLE (ATI Technologies Inc., AMD Radeon Pro 5500M OpenGL Engine, OpenGL 4.1)' }).gpu, 'none');
});

test('stand-ins, software drawing and phones are never taken for the real thing', () => {
  const f = readBrowser({ ua: 'Mozilla/5.0 (Windows NT 10.0; rv:150.0) Gecko/20100101 Firefox/150.0', threads: 16, renderer: 'ANGLE (NVIDIA, NVIDIA GeForce GTX 980 Direct3D11 vs_5_0 ps_5_0), or similar' });
  assert.deepEqual([f.gpu, f.ram], [null, null]);
  assert.doesNotMatch(f.says, /980/);
  assert.equal(readBrowser({ ua: win(156), memory: 16, renderer: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)' }).gpu, null);
  assert.equal(readBrowser({ ua: win(156) }).gpu, null);
  for (const p of [{ ua: 'Mozilla/5.0 (Linux; Android 16) Chrome/156.0 Mobile', memory: 8, renderer: 'Adreno (TM) 750' }, { ua: macOs('Version/19.0 Safari'), touch: true, renderer: 'Apple GPU' }]) assert.ok(readBrowser(p).phone);
});

test('every chip in the picker is one the tool knows', () => {
  const all = listChips().flatMap(([, k]) => k);
  assert.ok(all.length > 80 && new Set(all).size === all.length);
  for (const k of all) assert.ok(lookupApple(k)?.key === k || lookupGpu(k)?.key === k, k);
  assert.deepEqual(['rtx 4060 ti', 'rx 7900 xtx', 'arc b580', 'm4 pro', 'rtx 4070 ti super', 'rtx 5000 ada'].map(chipName), ['RTX 4060 Ti', 'RX 7900 XTX', 'Arc B580', 'M4 Pro', 'RTX 4070 Ti Super', 'RTX 5000 Ada']);
});

test('every page counts a visit exactly once', () => {
  const docs = new URL('../docs/', import.meta.url), pages = fs.readdirSync(docs, { recursive: true }).filter(f => f.endsWith('.html') && !/^google/.test(f));
  assert.ok(pages.length > 200);
  for (const f of pages) assert.equal(fs.readFileSync(new URL(f.replaceAll('\\', '/'), docs), 'utf8').split('src="/_vercel/insights/script.js"').length, 2, f);
});
