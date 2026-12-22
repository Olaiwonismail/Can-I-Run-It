import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { lookupGpu, lookupApple, isIntegrated } from '../src/gpus.js';
import { mac, ramBandwidth, makeGpu, override, osName, GIB } from '../src/hardware.js';
import { approximateRam, modulesFromUdev, readSpeed } from '../src/ram.js';
import { licenseOf, parseQuants, parseConfig, sizeFromName, familyKey } from '../src/catalog.js';
import { evalQuant, bestQuant, analyse, diskOk, shownSpeed } from '../src/estimate.js';
import { applyFilters, describe, fitOf, FITS, licenseLine, loadOf, nowOf, rate, profile, recommend, starNote, usesOf, why } from '../src/recommend.js';
import { logoFor, clean, speed } from '../src/render.js';

const snapshot = JSON.parse(fs.readFileSync(new URL('../data/snapshot.json', import.meta.url), 'utf8'));
const pc = (ram, gpu, extra = {}) => ({ platform: 'linux', unified: false, ram: { total: ram * GIB, free: null, bandwidth: 80 }, gpus: gpu ? [makeGpu(gpu)] : [], ...extra });
const near = (a, b, tol = 0.35) => assert.ok(Math.abs(a - b) / b <= tol, `${a.toFixed(1)} is not within ${tol * 100}% of ${b}`);
const dense8 = { params: 8, active: 8, context: 131072, arch: { kvPerToken: 131072, kvPerTokenSliding: 0 } };
const q4 = { name: 'Q4_K_M', bits: 4, size: 4.92, files: 1 };

test('GPU names resolve to the right card', () => {
  assert.equal(lookupGpu('NVIDIA GeForce RTX 4070 Ti SUPER').key, 'rtx 4070 ti super');
  assert.equal(lookupGpu('NVIDIA GeForce RTX 4070').key, 'rtx 4070');
  assert.equal(lookupGpu('NVIDIA GeForce RTX 4070 Laptop GPU').key, 'rtx 4070 laptop');
  assert.equal(lookupGpu('rtx4090').key, 'rtx 4090');
  assert.equal(lookupGpu('AMD Radeon RX 7900 XTX').key, 'rx 7900 xtx');
  assert.equal(lookupGpu('Intel(R) Arc(TM) B580 Graphics').key, 'arc b580');
  assert.equal(lookupGpu('Mystery 9000'), null);
  assert.equal(lookupApple('Apple M4 Pro').bandwidth, 273);
});

test('built-in graphics are not mistaken for real GPUs', () => {
  for (const n of ['Intel(R) Iris(R) Xe Graphics', 'Intel(R) UHD Graphics 770', 'AMD Radeon(TM) Graphics', 'AMD Radeon 780M Graphics', 'Intel(R) Arc(TM) Graphics']) assert.ok(isIntegrated(n), n);
  for (const n of ['NVIDIA GeForce RTX 3060', 'AMD Radeon RX 6600', 'Intel(R) Arc(TM) A770 Graphics']) assert.ok(!isIntegrated(n), n);
});

test('RAM bandwidth', () => {
  assert.equal(ramBandwidth(5200, 8, 'i5'), 83.2);
  assert.equal(ramBandwidth(3200, 1, 'i5'), 25.6);
  assert.equal(ramBandwidth(null, 2, 'i5'), null);
});

test('RAM modules are read from udev without root', () => {
  const two = 'MEMORY_ARRAY_NUM_DEVICES=3\nMEMORY_DEVICE_0_TYPE=LPDDR5\nMEMORY_DEVICE_0_TYPE_DETAIL=Synchronous\nMEMORY_DEVICE_0_SPEED_MTS=6400\nMEMORY_DEVICE_0_CONFIGURED_SPEED_MTS=5200\nMEMORY_DEVICE_1_PRESENT=0\nMEMORY_DEVICE_2_TYPE=LPDDR5\nMEMORY_DEVICE_2_SPEED_MTS=6400\nMEMORY_DEVICE_2_CONFIGURED_SPEED_MTS=5200\n';
  assert.deepEqual(modulesFromUdev(two), { mts: 5200, count: 2, type: 'LPDDR5' });
  assert.deepEqual(modulesFromUdev('MEMORY_DEVICE_0_TYPE=DDR4\nMEMORY_DEVICE_0_SPEED_MTS=3200\n'), { mts: 3200, count: 1, type: 'DDR4' });
  assert.equal(modulesFromUdev('MEMORY_DEVICE_0_TYPE=RAM\n'), null);     // virtual machines
  assert.equal(modulesFromUdev(''), null);
});

test('RAM speed is timed when it is not reported', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spec2model-ram-')), old = process.env.XDG_CACHE_HOME;
  process.env.XDG_CACHE_HOME = dir;
  try {
    const quiet = async () => true, hw = { cpu: { name: 'Test CPU' }, ram: { total: 34 } };
    assert.equal(await approximateRam(hw, { quiet, read: async () => null }), null);
    assert.equal(await approximateRam(hw, { quiet: async () => false, read: async () => 30 }), 40);  // busy: used once, not kept
    assert.equal(await approximateRam(hw, { quiet, read: async () => 60 }), 80);
    assert.equal(await approximateRam(hw, { quiet, read: async () => 30 }), 80);                   // kept between runs
    assert.equal(await approximateRam(hw, { quiet, read: async () => 57, refresh: true }), 80);    // a small wobble changes nothing
    assert.equal(await approximateRam(hw, { quiet, read: async () => 30, refresh: true }), 40);
    assert.equal(await approximateRam({ ...hw, cpu: { name: 'Other' } }, { quiet, read: async () => 15 }), 20);
    assert.equal(await readSpeed({ free: 1e8 }), null);                                     // too little memory to try
    const real = await readSpeed({ threads: 2 });
    assert.ok(real > 1 && real < 1000, String(real));
  } finally {
    if (old == null) delete process.env.XDG_CACHE_HOME; else process.env.XDG_CACHE_HOME = old;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('model names give size and active size', () => {
  assert.deepEqual(sizeFromName('Qwen4-35B-A3B'), { params: 35, active: 3 });
  assert.deepEqual(sizeFromName('Mistral-Large-4-1T-A52B'), { params: 1000, active: 52 });
  assert.equal(sizeFromName('LFM2.5-230M').params, 0.23);
  assert.deepEqual(sizeFromName('gemma-4-E4B-it'), {});
  assert.equal(familyKey('deepseek-ai/DeepSeek-V4.1-Flash-1017'), familyKey('deepseek-ai/DeepSeek-V4.1-Flash-1214'));
});

test('split files add up, helper files are ignored, lookup tables are found', () => {
  const qs = parseQuants([
    { path: 'UD-Q4_K_M/m-UD-Q4_K_M-00001-of-00002.gguf', size: 24e9 }, { path: 'UD-Q4_K_M/m-UD-Q4_K_M-00002-of-00002.gguf', size: 11.52e9 },
    { path: 'engram/m-engram-IQ4_NL.gguf_file', size: 11.52e9 }, { path: 'MTP/mtp-m-Q4_K.gguf', size: 2e9 },
    { path: 'dspark/dspark-m-BF16.gguf', size: 11e9 }, { path: 'mmproj-BF16.gguf', size: 1e9 }, { path: 'm-Q8_0.gguf', size: 40e9 },
  ]);
  assert.deepEqual(qs.map(q => [q.name, q.size, q.files, q.table]), [['UD-Q4_K_M', 35.52, 2, 11.52], ['Q8_0', 40, 1, undefined]]);
});

test('config parsing handles experts, sliding windows and loops', () => {
  const moe = parseConfig({ num_hidden_layers: 48, hidden_size: 2048, num_attention_heads: 32, num_key_value_heads: 4, head_dim: 128, num_experts: 128, num_experts_per_tok: 8, moe_intermediate_size: 768 }, 30.5);
  assert.ok(moe.active > 1.9 && moe.active < 5, String(moe.active));
  const slide = parseConfig({ num_hidden_layers: 2, hidden_size: 64, num_attention_heads: 4, num_key_value_heads: 4, sliding_window: 512, layer_types: ['sliding_attention', 'full_attention'] }, 1);
  assert.equal(slide.arch.kvPerToken, slide.arch.kvPerTokenSliding);
  assert.equal(parseConfig({ num_hidden_layers: 24, loop_config: { core_start: 6, core_end: 18, num_passes: 3 } }, 1).loop, 2);
  assert.deepEqual(parseConfig(null, 1), {});
});

test('speed estimates land near published llama.cpp results', () => {
  near(evalQuant(pc(64, 'RTX 4090'), dense8, q4, 8192).tps, 110);   // Llama 8B Q4 on a 4090: ~100-130
  near(evalQuant(pc(64), dense8, q4, 8192).tps, 10);                 // dual-channel DDR5: ~8-11
  const m1max = { ...pc(64), unified: true, ram: { total: 64 * GIB, bandwidth: 400 } };
  near(evalQuant(m1max, { ...dense8, params: 7, active: 7 }, { ...q4, size: 3.83 }, 4096).tps, 61, 0.4); // M1 Max, 7B Q4_0: 61
});

test('low-power laptop chips use their sustained speed', () => {
  // Measured with Ollama on an i5-1245U, LPDDR5-5200: gemma-4-E4B Q4_0 (5.15 GB) holds ~6.5 tokens/s
  const u = pc(32, null, { cpu: { name: '12th Gen Intel Core i5-1245U' } });
  u.ram.bandwidth = 83.2;
  near(evalQuant(u, { ...dense8, params: 7.5, active: 7.5 }, { ...q4, size: 5.15 }, 8192).tps, 6.5, 0.15);
});

test('placement: GPU, then split, then CPU, then no', () => {
  const big = { ...dense8, params: 70, active: 70 }, q = { ...q4, size: 42 };
  assert.equal(evalQuant(pc(32, 'RTX 4090'), dense8, q4, 8192).where, 'GPU');
  assert.equal(evalQuant(pc(64, 'RTX 4090'), big, q, 8192).where, 'GPU+CPU');
  assert.equal(evalQuant(pc(64), big, q, 8192).where, 'CPU');
  assert.equal(evalQuant(pc(16), big, q, 8192).fits, false);
});

test('a lookup table spills to SSD instead of blocking the model', () => {
  const m = { ...dense8, params: 35, active: 3 }, q = { ...q4, size: 35.2, table: 11.5, files: 2 };
  assert.equal(evalQuant(pc(32), m, q, 8192).ssd, true);
  assert.equal(evalQuant(pc(64), m, q, 8192).ssd, false);
});

test('more memory never hurts, on every model in the snapshot', () => {
  for (const m of snapshot.models) {
    let fit = false;
    for (const ram of [8, 16, 32, 64, 128, 512, 4096]) {
      const b = bestQuant(pc(ram), m, 8192);
      assert.ok(!fit || b.fits, `${m.name} stopped fitting at ${ram} GB`);
      if (b.fits) { fit = true; assert.ok(b.tps > 0 && Number.isFinite(b.tps), m.name); assert.ok(b.need > 0); }
    }
    assert.ok(fit, `${m.name} never fits`);
    assert.ok(m.active > 0 && m.active <= m.params, m.name);
    assert.ok(logoFor(m.lab).art.length > 3, m.lab);
  }
});

test('recommendations are distinct, runnable, best first, and never empty when something fits', () => {
  for (const [ram, gpu] of [[8], [16, 'RTX 4060'], [32], [64, 'RTX 4090']]) {
    const hw = pc(ram, gpu, { diskFree: 60 }), list = recommend(rate(hw, analyse(hw, snapshot.models, 8192)));
    assert.equal(new Set(list.map(m => m.id)).size, list.length);
    assert.ok(list.length >= 5 && list.length <= 10, `${ram} GB: ${list.length}`);
    assert.ok(list.every(m => m.best.fits && why(hw, m).length));
    const order = list.map(m => FITS.indexOf(m.fit));
    assert.deepEqual(order, [...order].sort((a, b) => a - b));
  }
});

test('fit combines memory, speed and quality, not what is free right now', () => {
  const hw = pc(32), good = { fits: true, tps: 20, bits: 4, size: 5 };
  assert.equal(fitOf(hw, good), 'Excellent');
  assert.equal(fitOf(hw, { ...good, tps: 8 }), 'Good');
  assert.equal(fitOf(hw, { ...good, tight: true }), 'Excellent');
  assert.equal(fitOf(hw, { ...good, tps: 3 }), 'Limited');
  assert.equal(fitOf(hw, { ...good, bits: 2 }), 'Limited');
  assert.equal(fitOf({ ...hw, diskFree: 4 }, good), 'Excellent');       // free space is not the hardware's fault
  assert.equal(fitOf(hw, { ...good, fits: false }), 'Too big');
});

test('what is free right now is reported separately from the fit', () => {
  const b = { fits: true, tps: 20, bits: 4, size: 5, where: 'CPU' }, hw = pc(32, null, { diskFree: 50 });
  hw.ram.free = 10;
  assert.deepEqual(nowOf(hw, b), { memory: 'Enough, 10.0 GB RAM free', disk: null, tight: false, short: false });
  assert.match(nowOf(hw, { ...b, tight: true }).memory, /^Insufficient/);
  assert.equal(nowOf({ ...hw, diskFree: 4 }, b).disk, 'Insufficient, needs 7.0 GB (file + 2 GB spare), 4.0 GB free');
  assert.equal(nowOf({ ...hw, diskFree: 24.12 }, { ...b, size: 22.14 }).disk, 'Insufficient, needs 24.2 GB (file + 2 GB spare), 24.1 GB free');
  assert.match(nowOf(hw, { ...b, where: 'GPU' }).memory, /Not checked/);
  assert.equal(nowOf({ ...hw, simulated: true }, b).short, false);
  const ok = { best: b, low: false }, ram = { best: { ...b, tight: true }, low: true };
  assert.equal(starNote(hw, [ok]), '');
  assert.equal(starNote(hw, [ok, ram]), '* not enough free RAM right now');
  assert.equal(starNote({ ...hw, diskFree: 4 }, [{ best: b, low: true }]), '* not enough free disk right now');
  assert.equal(starNote({ ...hw, diskFree: 4 }, [ram]), '* not enough free RAM or disk right now');
});

test('speeds say whether they come from benchmarks, and reproduce them', () => {
  const llama7b = { params: 7, active: 7, context: 4096 }, q = { ...q4, size: 3.82 };
  for (const [gpu, tps] of [['RTX 4090', 186], ['RTX 3060', 76], ['RX 7900 XTX', 183], ['Arc B580', 70]]) {
    const b = evalQuant(pc(32, gpu), llama7b, q, 2048);
    near(b.tps, tps, 0.02); assert.equal(b.bench, gpu);
  }
  assert.equal(evalQuant(pc(32, 'RTX 3050'), llama7b, q, 2048).bench, null);      // no published result
  assert.equal(evalQuant(pc(32), llama7b, q, 2048).bench, null);                    // CPU
  assert.equal(evalQuant(pc(64, 'RTX 4090'), dense8, { ...q4, size: 40 }, 2048).bench, null); // split with the CPU
  assert.deepEqual(lookupApple('Apple M4 Max').bench, { chip: 'M4 Max', tps: 70 });
});

test('details separate the model limit from what this PC can hold', () => {
  const hw = pc(16), [m] = rate(hw, analyse(hw, [{ ...dense8, name: 'x', license: 'mit', downloads: 1, uses: ['General'], quants: [q4] }], 8192));
  const c = Object.fromEntries(describe(hw, m).context.map(r => [r[0], r[2]]));
  assert.equal(c['Model limit'], '128K tokens');
  assert.match(c['On your PC'], /^up to 32K, using \d+\.\d GB$/);
});

test('licenses are named, not filed under "other"', () => {
  assert.equal(licenseOf({ license: 'other', license_name: 'LFM1.0' }), 'lfm1.0');
  assert.equal(licenseOf(null, ['license:mit']), 'mit');
  assert.equal(licenseLine('apache-2.0'), 'Apache 2.0');
  assert.equal(licenseLine('gpl-3.0'), 'GPL 3.0');
  assert.equal(licenseLine('openmdw-1.1'), 'OpenMDW 1.1');
  assert.equal(licenseLine('lfm1.0'), 'LFM 1.0 (custom terms)');
});

test('uses come from the name first, then tags', () => {
  assert.deepEqual(usesOf('Qwen3-Coder-30B-A3B-Instruct'), ['Coding']);
  assert.deepEqual(usesOf('Kimi-K2.7-Code', [], true), ['Coding', 'Images']);
  assert.deepEqual(usesOf('medgemma-2-E4B-it', [], true), ['Medical', 'Images']);
  assert.deepEqual(usesOf('Beam-1.0-501B-A23B', ['reasoning', 'code']), ['General', 'Coding', 'Reasoning']);
  assert.deepEqual(usesOf('gemma-4-12B-it'), ['General']);
});

test('filters', () => {
  const hw = pc(32), all = rate(hw, analyse(hw, snapshot.models, 8192));
  assert.ok(applyFilters(all, { task: 'Coding' }).every(m => m.uses.includes('Coding')));
  assert.ok(applyFilters(all, { fit: 'Good' }).every(m => ['Excellent', 'Good'].includes(m.fit)));
  const sizes = ['Small', 'Medium', 'Large'].map(size => applyFilters(all, { size }).length);
  assert.equal(sizes.reduce((a, b) => a + b), all.length);
  assert.ok(applyFilters(all, { license: 'Open' }).every(m => /^(apache|mit|openmdw)/.test(m.license)));
  assert.equal(applyFilters(all, { task: 'Any' }).length, all.length);
  assert.ok(recommend(all, { task: 'Medical' }).length);
});

test('system names people recognise', () => {
  assert.equal(osName('win32', '10.0.26200', 'Windows 11 Pro'), 'Windows 11 Pro');
  assert.equal(osName('darwin', '24.1.0', 'x'), 'macOS 15');
  assert.equal(osName('darwin', '25.0.0', 'x'), 'macOS 26');
});

test('what-if flags', () => {
  assert.equal(override(pc(16), { gpu: 'RTX 4090' }).gpus[0].bandwidth, 1008);
  assert.equal(override(pc(16, 'RTX 4090'), { gpu: 'none' }).gpus.length, 0);
  assert.throws(() => override(pc(16), { gpu: 'Banana 3000' }), /--vram/);
  assert.equal(clean('evil\x1b[2Jname'), 'evil[2Jname');
});

const cli = fileURLToPath(new URL('../bin/cli.js', import.meta.url));
const env = { ...process.env, XDG_CACHE_HOME: fileURLToPath(new URL('./no-such-cache', import.meta.url)) };
test('CLI works offline and prints pure ASCII', () => {
  const out = execFileSync(process.execPath, [cli, '--offline', '--no-color', '--ram', '32'], { encoding: 'utf8', env });
  assert.match(out, /YOUR PC|WHAT-IF PC[^]*MODELS THAT FIT YOUR PC[^]*BEST MATCH/);
  assert.ok(/^[\x0a\x20-\x7e]*$/.test(out), 'non-ASCII output');
});
test('CLI rejects bad input with a readable message', () => {
  for (const a of [['--ram', 'lots'], ['--bogus'], ['--task', 'cooking'], ['zzzznotamodel']]) {
    const r = spawnSync(process.execPath, [cli, '--offline', ...a], { encoding: 'utf8', env });
    assert.equal(r.status, 1); assert.match(r.stderr, /Error:/); assert.doesNotMatch(r.stderr, /\n\s+at /);
  }
});

test('the speed source says how the RAM speed is known', () => {
  const src = ram => { const hw = { ...pc(32), ram: { ...pc(32).ram, ...ram } }, m = rate(hw, analyse(hw, snapshot.models, 8192)).find(x => x.best.fits); return JSON.stringify(describe(hw, m, 8192)); };
  assert.match(src({}), /Estimate from RAM speed, \+\/-30%/);
  assert.match(src({ timed: true }), /Estimate from timed RAM speed, \+\/-40%/);
  assert.match(src({ assumed: true }), /RAM speed unknown/);
});

test('Macs', async () => {
  const run = async (brand, reports = {}, arch = 'arm64') => {
    const hw = { platform: 'darwin', os: 'macOS 26', cpu: { name: '' }, ram: { total: 16 * GIB, free: 1, bandwidth: null, type: null, assumed: false }, gpus: [], integrated: [], unified: false };
    await mac(hw, async (cmd, args) => (cmd.endsWith('sysctl') ? (args[1].includes('brand') ? brand : '8') : reports[args[0]] ? JSON.stringify({ [args[0]]: reports[args[0]] }) : ''), arch);
    return { hw, facts: Object.fromEntries(profile(hw, { clean, mem: x => `${Math.round(x / GIB)} GB` })) };
  };
  const m4 = await run('Apple M4 Pro\n');
  assert.deepEqual([m4.hw.unified, m4.hw.ram.bandwidth, m4.hw.ram.bench.tps, m4.hw.ram.assumed, m4.facts.GPU, m4.facts.VRAM], [true, 273, 49.6, false, 'Apple GPU', 'Shared memory']);
  const neo = await run('Apple A18 Pro');                                // MacBook Neo: a phone chip
  assert.deepEqual([neo.hw.ram.bandwidth, neo.hw.ram.bench, neo.hw.ram.assumed], [60, null, false]);
  const next = await run('Apple M9 Max');                                // newer than the table: newest known Max
  assert.deepEqual([next.hw.ram.bandwidth, next.hw.ram.bench, next.hw.ram.assumed], [614, null, true]);
  const rosetta = await run('VirtualApple @ 2.50GHz processor', { SPHardwareDataType: [{ chip_type: 'Apple M2 Max' }] }, 'x64');
  assert.deepEqual([rosetta.hw.cpu.name, rosetta.hw.unified, rosetta.hw.ram.bandwidth], ['Apple M2 Max', true, 400]);
  assert.equal((await run('')).hw.ram.bandwidth, 100);                   // nothing readable

  const stick = { dimm_size: '8 GB', dimm_speed: '2667 MHz', dimm_type: 'DDR4' };
  const intel = await run('Intel(R) Core(TM) i7-9750H CPU @ 2.60GHz', {
    SPMemoryDataType: [{ _name: 'Memory Slots', _items: [stick, stick, { dimm_size: 'empty', dimm_speed: 'empty', dimm_type: 'empty' }] }],
    SPDisplaysDataType: [{ sppci_model: 'Intel UHD Graphics 630' }, { sppci_model: 'AMD Radeon Pro 5300M' }] }, 'x64');
  assert.deepEqual([intel.hw.unified, intel.hw.ram.bandwidth, intel.facts.RAM], [false, 42.672, '16 GB DDR4-2667']);
  assert.deepEqual([intel.facts.GPU, intel.facts.VRAM], ['Intel UHD Graphics 630 + AMD Radeon Pro 5300M', 'Not used on Intel Macs']);
  assert.equal(rate(intel.hw, analyse(intel.hw, snapshot.models, 8192)).find(m => m.best.fits).best.where, 'CPU');
  assert.equal(rate(m4.hw, analyse(m4.hw, snapshot.models, 8192)).find(m => m.best.fits).best.where, 'GPU');
});

test('how heavy a model is on the PC', () => {
  const b = (need, where = 'CPU', gpuShare = 0) => ({ fits: true, need, where, gpuShare, ctx: 8192 });
  assert.equal(loadOf(pc(32), { fits: false }), null);
  assert.deepEqual([4, 12, 24].map(n => loadOf(pc(32), b(n)).level), ['Light', 'Medium', 'Heavy']);
  assert.equal(loadOf(pc(32), b(12.4)).text, 'Medium, 12.4 GB of 32 GB RAM');
  assert.match(loadOf(pc(32), b(12.4)).notes[0], /^With 8K of context it leaves about 20 GB of RAM/);
  const card = loadOf(pc(16, 'RTX 4090'), b(20, 'GPU', 1));               // bigger than RAM, but none of it is in RAM
  assert.equal(card.text, 'Light, 20.0 GB, 78% of video memory');
  assert.equal(loadOf(pc(32, 'RTX 4090'), { ...b(30, 'GPU', 1), table: 12 }).text, 'Medium, 12.0 GB RAM + 18.0 GB video memory');   // the table stays in RAM
  assert.equal(loadOf(pc(32, 'RTX 4090'), { ...b(18, 'GPU', 1), table: 40, ssd: true }).text, 'Light, 18.0 GB, 70% of video memory');
  assert.match(card.notes[1], /graphics card is busy/);
  const both = loadOf(pc(32, 'RTX 4090'), b(40, 'GPU+CPU', 0.5));
  assert.equal(both.text, 'Heavy, 20.0 GB RAM + 20.0 GB video memory');
  assert.match(both.notes[1], /processor and graphics card are busy/);
  assert.match(loadOf({ ...pc(32), unified: true }, b(20, 'GPU', 1)).text, /^Heavy, 20\.0 GB of 32 GB RAM$/);
});

test('the rating agrees with the speed that is shown', () => {
  const at = tps => fitOf(pc(32), { fits: true, bits: 4, tps });
  assert.deepEqual([5.94, 5.96, 6.02, 14.4, 14.6, 15].map(at), ['Limited', 'Good', 'Good', 'Good', 'Excellent', 'Excellent']);
  for (const t of [1.23, 5.96, 9.9, 14.6, 71.2]) assert.equal(speed(t), `~${t < 10 ? shownSpeed(t).toFixed(1) : shownSpeed(t)}`);
});
