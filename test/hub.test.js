import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findModels } from '../src/catalog.js';
import { groupUploads, lookup, tidyQuery } from '../src/hub.js';
import { licenseName } from '../src/recommend.js';
import { matches } from '../src/render.js';

const real = globalThis.fetch;
test.beforeEach(() => { process.env.XDG_CACHE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'spec2model-test-')); });
test.afterEach(() => { globalThis.fetch = real; fs.rmSync(process.env.XDG_CACHE_HOME, { recursive: true, force: true }); });

const upload = (id, downloads, parent, more = {}) => ({ id, downloads, createdAt: '2025-01-01', pipeline_tag: 'text-generation', tags: ['license:mit'], gguf: { context_length: 8192, total: 8e9 }, ...(parent ? { baseModels: { relation: 'quantized', models: [{ id: parent }] } } : {}), ...more });
const UPLOADS = [
  upload('someone/Zed-3-8B-Instruct-GGUF', 900, 'mistralai/Zed-3-8B-Instruct'),
  upload('bartowski/Zed-3-8B-Instruct-GGUF', 500, 'mistralai/Zed-3-8B-Instruct'),
  upload('fan/Dolphin-Zed-3-8B-GGUF', 5000, 'mistralai/Zed-3-8B'),                  // trained from it, not a copy of it
  upload('x/Zed-3-8B-embed-GGUF', 9000), upload('x/Zed-3-8B-voice', 9000, null, { pipeline_tag: 'text-to-speech' }),
];
let asked;
const hub = list => async url => {
  const u = new URL(url), reply = d => ({ ok: true, status: 200, json: async () => d });
  asked.push(decodeURIComponent(u.pathname + u.search));
  if (u.pathname === '/api/models') return reply(list(u.searchParams.get('search')));
  if (u.pathname.includes('/tree/')) return reply([{ path: 'x-Q4_K_M.gguf', size: 5e9 }]);
  const one = UPLOADS.find(m => u.pathname === `/api/models/${m.id}`);
  return one ? reply(one) : { ok: false, status: 404 };
};
test.beforeEach(() => { asked = []; });

test('a name can be typed, pasted as a link, or copied from Ollama', () => {
  for (const [typed, want] of [['  Mistral  7b ', 'Mistral 7b'], ['llama3.1:8b', 'llama3.1 8b'], ['ollama run qwen3:latest', 'qwen3'], ['https://huggingface.co/Qwen/Qwen3-8B/tree/main?x=1', 'Qwen/Qwen3-8B'], ['hf.co/bartowski/Zed-GGUF:Q4_K_M', 'bartowski/Zed-GGUF']]) assert.equal(tidyQuery(typed), want);
});

test('copies of one model become one entry, and adapted models stay separate', () => {
  const g = groupUploads(UPLOADS);
  assert.deepEqual(g.map(m => [m.short, m.base, m.id]), [
    ['Zed-3-8B-Instruct', 'mistralai/Zed-3-8B-Instruct', 'bartowski/Zed-3-8B-Instruct-GGUF'],
    ['Dolphin-Zed-3-8B', 'fan/Dolphin-Zed-3-8B-GGUF', 'fan/Dolphin-Zed-3-8B-GGUF'],
  ]);
});

test('the maker\'s model comes first, and ones already on screen are left out', async () => {
  globalThis.fetch = hub(() => UPLOADS);
  assert.deepEqual((await lookup('zed 3')).map(m => m.name), ['Zed-3-8B-Instruct', 'Dolphin-Zed-3-8B']);
  assert.deepEqual((await lookup('zed 3', { known: [{ name: 'Zed-3-8B-Instruct' }] })).map(m => m.name), ['Dolphin-Zed-3-8B']);
});

test('a link gives that one model, and joined-up names are tried apart', async () => {
  globalThis.fetch = hub(s => (s.includes('zed 3') || s.startsWith('Zed') ? UPLOADS : []));
  assert.deepEqual((await lookup('https://huggingface.co/mistralai/Zed-3-8B-Instruct')).map(m => m.id), ['mistralai/Zed-3-8B-Instruct']);
  assert.equal((await lookup('fan/Dolphin-Zed-3-8B-GGUF')).length, 1);
  assert.equal((await lookup('zed3:8b')).length, 2);
  assert.ok(asked.some(a => a.includes('search=zed 3 8b')));
});

test('a context length in the name is not taken for the size', async () => {
  globalThis.fetch = hub(() => [upload('x/Long-1M-8B-GGUF', 5)]);
  assert.equal((await lookup('long'))[0].params, 8);
});

test('found models can be found again offline, and problems are said plainly', async () => {
  globalThis.fetch = hub(() => UPLOADS);
  await findModels('zed 3');
  globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
  assert.equal((await findModels('zed 3', { offline: true })).length, 2);
  assert.equal((await findModels('zed 3')).length, 2);
  await assert.rejects(findModels('other', { offline: true }), /needs the internet/);
  await assert.rejects(findModels('other'), /Could not reach Hugging Face/);
  globalThis.fetch = async () => ({ ok: false, status: 429 });
  await assert.rejects(findModels('other'), /busy/);
});

test('words can be left out of a name, but not matched halfway through it', () => {
  const coder = { name: 'Qwen2.5-Coder-7B-Instruct', id: 'Qwen/Qwen2.5-Coder-7B-Instruct', lab: 'Qwen' }, nano = { name: 'NemoChonk-Nano-95B-A7B', id: 'mistralai/NemoChonk-Nano-95B-A7B', lab: 'mistralai' };
  for (const q of ['qwen coder 7b', 'qwen2.5 coder', 'coder', 'alibaba']) assert.ok(matches(coder, q), q);
  assert.equal(matches(coder, 'qwen coder 14b'), false);
  assert.equal(matches(nano, 'mistral 7b'), false); assert.ok(matches(nano, 'mistral nano'));
  assert.deepEqual(['llama3.1', 'cc-by-nc-4.0', 'cc-by-4.0', 'mit', 'gpl-3.0'].map(licenseName), ['Llama 3.1', 'CC BY-NC 4.0', 'CC BY 4.0', 'MIT', 'GPL 3.0']);
});
