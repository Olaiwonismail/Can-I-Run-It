import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadCatalog } from '../src/catalog.js';

const real = globalThis.fetch;
const shipped = JSON.parse(fs.readFileSync(new URL('../data/snapshot.json', import.meta.url), 'utf8'));
test.beforeEach(() => { process.env.XDG_CACHE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'can-i-run-it-test-')); });
test.afterEach(() => { globalThis.fetch = real; fs.rmSync(process.env.XDG_CACHE_HOME, { recursive: true, force: true }); });

const refused = async () => { throw new TypeError('fetch failed'); };
/** A small stand-in for Hugging Face. */
const online = async url => {
  const reply = d => ({ ok: true, status: 200, json: async () => d }), p = new URL(url).pathname;
  if (p === '/api/models') return reply([1, 2, 3, 4, 5, 6].map(n => ({ id: `unsloth/Fresh${n}-8B-GGUF`, createdAt: '2026-12-0' + n, downloads: n, pipeline_tag: 'text-generation', tags: ['license:mit'], gguf: { context_length: 8192, total: 8e9 }, baseModels: { models: [{ id: `lab${n}/Fresh${n}-8B` }] } })));
  if (p.includes('/tree/')) return reply([{ type: 'file', path: 'x-Q4_K_M.gguf', size: 5e9 }]);
  return reply({});
};

test('a new install with no internet uses the list that came with it', async () => {
  globalThis.fetch = refused;
  const c = await loadCatalog();
  assert.equal(c.source, 'saved'); assert.ok(c.error);
  assert.equal(c.models.length, shipped.models.length); assert.ok(c.models.length >= 40);
});

test('each online run saves its list, and the next offline run uses it', async () => {
  globalThis.fetch = online;
  assert.equal((await loadCatalog()).source, 'live');
  const file = path.join(process.env.XDG_CACHE_HOME, 'can-i-run-it', 'models.json'), kept = JSON.parse(fs.readFileSync(file, 'utf8'));
  globalThis.fetch = refused;
  const later = await loadCatalog({ refresh: true });
  assert.equal(later.source, 'saved');
  assert.deepEqual(later.models, kept.models);
  fs.writeFileSync(file, '{"version":3,"mod');                   // cut off while saving
  assert.equal((await loadCatalog()).models.length, shipped.models.length);
});

test('a connection that hangs gives way to the saved list after one try', async () => {
  let calls = 0;
  const keep = setInterval(() => {}, 1000);
  globalThis.fetch = (u, o) => { calls++; return new Promise((_, no) => o.signal.addEventListener('abort', () => no(o.signal.reason))); };
  const c = await loadCatalog({ wait: 50 });
  clearInterval(keep);
  assert.equal(c.source, 'saved'); assert.equal(calls, 2);          // the two list requests
});
