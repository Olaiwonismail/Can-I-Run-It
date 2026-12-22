// RAM speed for PCs that don't report it (mostly Linux without root, and
// virtual machines).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';

const MB = 1 << 20;
/** Programs never reach the speed RAM is sold at, and the rest of the maths uses
 *  the sold speed. An i5-1245U (83 GB/s) read 59 GB/s here on Windows and 52 under
 *  WSL. Chips range from roughly 0.65 to 0.9, and a warm laptop
 *  reads up to a third too low. */
const REACHED = 0.75;

/** systemd 248 and later publish the memory modules to every user, no root needed. */
export function modulesFromUdev(text) {
  const get = what => [...text.matchAll(new RegExp(`MEMORY_DEVICE_\\d+_${what}=(\\S+)`, 'g'))].map(m => m[1]);
  const speeds = [get('CONFIGURED_SPEED_MTS'), get('SPEED_MTS')].find(l => l.length) || [];
  return speeds.length ? { mts: +speeds[0], count: speeds.length, type: get('TYPE').find(t => /DDR\d/.test(t)) || null } : null;
}

// Each thread scans its own block for a byte that isn't there, which reads all of it.
const SCAN = `
const { parentPort, workerData: { data, ctl, i, len } } = require('node:worker_threads');
const block = Buffer.from(data, i * len, len), c = new Int32Array(ctl), step = ${MB};
block.fill(1);
parentPort.postMessage('ready');
Atomics.wait(c, 0, 0);
for (let at = 0; Atomics.load(c, 0) === 1; at = (at + step) % len) { block.subarray(at, at + step).indexOf(255); Atomics.add(c, i + 1, 1); }`;

/** Reads RAM with every core for about 0.4 s and returns the best GB/s, or null. */
export async function readSpeed({ threads = Math.min(32, os.availableParallelism()), free = process.availableMemory() } = {}) {
  const len = Math.max(32, Math.ceil(256 / threads)) * MB;                 // far bigger than the CPU's own cache
  if (free < threads * len * 2) return null;
  const data = new SharedArrayBuffer(threads * len), ctl = new SharedArrayBuffer(4 * (threads + 1)), c = new Int32Array(ctl);
  const sleep = ms => new Promise(done => { setTimeout(done, ms); });
  const workers = [];
  let timer;
  try {
    const ready = Array.from({ length: threads }, (_, i) => new Promise((ok, bad) => {
      const w = new Worker(SCAN, { eval: true, workerData: { data, ctl, i, len } });
      workers.push(w); w.once('message', ok); w.on('error', bad);
    }));
    await Promise.race([Promise.all(ready), new Promise((_, bad) => { timer = setTimeout(() => bad(new Error('too slow')), 4000); })]);
    Atomics.store(c, 0, 1); Atomics.notify(c, 0);
    const look = () => { let n = 0; for (let i = 1; i <= threads; i++) n += Atomics.load(c, i); return { n, t: performance.now() }; };
    await sleep(40);
    let best = 0, a = look();
    for (let k = 0; k < 3; k++) {                                          // the best of three ignores brief interruptions
      await sleep(120);
      const b = look();
      best = Math.max(best, ((b.n - a.n) * MB) / (b.t - a.t) / 1e6); a = b;
    }
    return best || null;
  } catch { return null; } finally {
    clearTimeout(timer);
    Atomics.store(c, 0, 2); Atomics.notify(c, 0);
    await Promise.all(workers.map(w => w.terminate()));
  }
}

/** Whether other programs leave the processor mostly free. If not, the timing comes out too low. */
async function isQuiet() {
  const look = () => os.cpus().reduce((a, { times: t }) => ({ idle: a.idle + t.idle, all: a.all + t.user + t.nice + t.sys + t.irq + t.idle }), { idle: 0, all: 0 });
  const a = look();
  await new Promise(done => { setTimeout(done, 250); });
  const b = look();
  return b.all > a.all && (b.idle - a.idle) / (b.all - a.all) > 0.6;
}

/** Approximate RAM speed in GB/s, or null. Kept between runs so that estimates
 *  don't shift and a saved speed test stays valid. */
export async function approximateRam(hw, { refresh, read = readSpeed, quiet = isQuiet } = {}) {
  const file = path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'can-i-run-it', 'ram.json');
  const key = `${hw.cpu.name}|${Math.round(hw.ram.total)}`;
  let old = 0;
  try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); if (d.key === key && d.bandwidth > 3) old = d.bandwidth; } catch { /* first run */ }
  if (old && !refresh) return old;
  const calm = await quiet(), got = await read(), bandwidth = got ? Math.round(got / REACHED) : 0;
  if (old && Math.abs(bandwidth - old) < old * 0.1) return old;            // the same, give or take
  if (bandwidth <= 3) return old || null;
  if (!calm) return Math.max(old, bandwidth);                            // busy: good enough for now, not worth keeping
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ key, bandwidth })); } catch { /* still used for this run */ }
  return bandwidth;
}
