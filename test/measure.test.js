import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exactId, fallback, loadMeasured, measureSpeed, saveMeasured, shortName } from '../src/measure.js';
import { evalQuant } from '../src/estimate.js';
import { makeGpu, GIB } from '../src/hardware.js';
import { describe } from '../src/recommend.js';

process.env.XDG_CACHE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'can-i-run-it-test-'));
test.after(() => fs.rmSync(process.env.XDG_CACHE_HOME, { recursive: true, force: true }));

const pc = gpu => ({ platform: 'linux', unified: false, cpu: { name: 'Test CPU' }, ram: { total: 32 * GIB, free: 20, bandwidth: 80 }, gpus: gpu ? [makeGpu(gpu)] : [], integrated: [] });
const model = { params: 8, active: 8, context: 8192, repo: 'unsloth/Test-GGUF' }, quant = { name: 'Q4_K_M', bits: 4, size: 5, files: 1 };
const entry = (name, size = 5e9, more = {}) => ({ name, size, details: { format: 'gguf', quantization_level: 'Q4_K_M' }, ...more });

/** A stand-in for Ollama that writes at a fixed speed. */
function ollama({ tags = [entry('small:latest')], tps = 9, vram = 0, info = {}, loaded = [] } = {}) {
  let busy = 0;                                               // seconds of writing so far
  const log = [], reply = d => ({ ok: true, json: async () => d });
  return { log, request: async (url, o = {}) => {
    const route = new URL(url).pathname, body = o.body && JSON.parse(o.body); log.push([route, body]);
    assert.equal(new URL(url).hostname, '127.0.0.1');
    if (route === '/api/tags') return reply({ models: tags });
    if (route === '/api/show') return reply({ capabilities: ['completion'], modelfile: 'FROM /x', model_info: { 'general.parameter_count': 8e9, ...info } });
    if (route === '/api/ps') return reply({ models: [...loaded, ...(log.some(l => l[0] === '/api/generate') ? tags : [])].map(m => ({ name: m.name, size: 100, size_vram: vram * 100 })) });
    if (!body.options) return reply({});
    const n = body.options.num_predict, secs = n / (typeof tps === 'function' ? tps(busy) : tps); busy += secs;
    return reply({ eval_count: n, eval_duration: secs * 1e9 });
  } };
}
const go = (hw, o, more) => measureSpeed(hw, { request: o.request, free: 20, fileSize: () => 5e9, ...more });

test('a result corrects every speed on that PC, and says so', async () => {
  const hw = pc(), before = evalQuant(hw, model, quant, 2048), o = ollama({ tps: before.tps * 1.5 });
  const r = await go(hw, o);
  assert.ok(Math.abs(r.factor - 1.5) < 0.01); assert.equal(r.where, 'CPU');
  const after = { ...hw, measured: saveMeasured(hw, r) }, b = evalQuant(after, model, { ...quant, size: 9 }, 2048);
  assert.ok(Math.abs(b.tps / evalQuant(hw, model, { ...quant, size: 9 }, 2048).tps - 1.5) < 0.01);
  const about = describe(after, { ...model, best: b, license: 'mit', uses: ['General'], downloads: 1 }).main;
  assert.match(about.find(x => x[0] === 'Speed source')[2], /^Adjusted to a test on this PC \(small:latest/);
  assert.deepEqual(loadMeasured(hw).CPU.factor, r.factor);                                  // saved
  assert.equal(loadMeasured({ ...hw, ram: { ...hw.ram, bandwidth: 60 } }), null);           // not for other hardware
  assert.equal(evalQuant({ ...after, simulated: true }, model, quant, 2048).tps, before.tps);  // not for a what-if PC
});

test('the exact model tested shows the measured number itself', async () => {
  const hw = pc(), r = await go(hw, ollama({ tags: [entry('small:latest'), entry('hf.co/unsloth/Test-GGUF:Q4_K_M')], tps: 7 }), { models: [model], prefer: model.repo });
  const b = evalQuant({ ...hw, measured: saveMeasured(hw, r) }, model, quant, 2048);
  assert.equal(r.name, 'Test:Q4_K_M'); assert.ok(Math.abs(b.tps - 7) < 1e-9); assert.ok(b.measured);
});

test('a graphics card test does not touch CPU speeds; a split run corrects nothing', async () => {
  const hw = pc('RTX 4090'), r = await go(hw, ollama({ tps: 100, vram: 1 }));
  assert.equal(r.where, 'GPU');
  const m = { ...hw, measured: saveMeasured(hw, r) };
  assert.notEqual(evalQuant(m, model, quant, 2048).tps, evalQuant(hw, model, quant, 2048).tps);
  assert.equal(evalQuant({ ...m, gpus: [] }, model, quant, 2048).tps, evalQuant(pc(), model, quant, 2048).tps);
  assert.equal((await go(hw, ollama({ tps: 20, vram: 0.5 }))).factor, null);
});

test('it warms up first, unloads afterwards, and leaves a model that was in use', async () => {
  const o = ollama(); await go(pc(), o);
  const runs = o.log.filter(l => l[0] === '/api/generate');
  assert.ok(runs.filter(l => l[1].options).reduce((s, l) => s + l[1].options.num_predict, 0) >= 9 * 90);
  assert.equal(runs.at(-1)[1].keep_alive, 0);
  const busy = ollama({ loaded: [entry('small:latest')] }); await go(pc(), busy);
  assert.ok(!busy.log.some(l => l[1]?.keep_alive === 0));
});

test('a laptop is rated at the speed it settles at, however long that takes', async () => {
  for (const drop of [25, 75]) {
    const r = await go(pc(), ollama({ tps: t => (t < drop ? 12 : 9) }));
    assert.ok(Math.abs(r.tps - 9) < 0.01, `${drop}s: ${r.tps}`);
  }
});

test('without a test, speeds stay estimated from the hardware', () => {
  const hw = pc();
  assert.match(fallback(hw), /estimates from your hardware/);
  assert.match(fallback({ ...hw, measured: { CPU: { factor: 1.1 } } }), /last test/);
  const b = evalQuant(hw, model, quant, 2048);
  assert.ok(b.tps > 0);
  assert.match(describe(hw, { ...model, best: b, license: 'mit', uses: ['General'], downloads: 1 }).main.find(x => x[0] === 'Speed source')[2], /^Estimate from RAM speed/);
});

test('clear messages when it cannot run, and it never downloads', async () => {
  await assert.rejects(go(pc(), { request: async () => { throw new Error('ECONNREFUSED'); } }), /Ollama is not running/);
  await assert.rejects(go(pc(), ollama({ tags: [] })), /no model to test/);
  await assert.rejects(go(pc(), ollama({ tags: [entry('big-cloud', 5e9, { remote_host: 'x' })] })), /no model to test/);
  await assert.rejects(go(pc(), ollama({ info: { 'a.expert_count': 8 } })), /no model to test/);
  await assert.rejects(go(pc(), ollama(), { free: 3 }), /free memory/);
  await assert.rejects(go(pc(), ollama({ tps: 900 })), /looks wrong/);
  await assert.rejects(go({ ...pc(), simulated: true }, ollama()), /what-if/);
  const o = ollama(); await go(pc(), o);
  assert.ok(!o.log.some(l => /pull|create|push/.test(l[0])));
  assert.equal(exactId('gemma4:e4b'), null); assert.equal(shortName('hf.co/unsloth/Test-GGUF:Q4_K_M'), 'Test:Q4_K_M');
});
