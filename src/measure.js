// Measures real speed on this PC through Ollama, using a model that is already
// downloaded. Nothing is installed, downloaded or sent anywhere: it only talks
// to Ollama on this computer.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { evalQuant } from './estimate.js';

const HOST = 'http://127.0.0.1:11434';
const file = () => path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'can-i-run-it', 'measured.json');
/** A result only counts for the hardware it was taken on. */
const keyOf = hw => [hw.cpu?.name, Math.round(hw.ram.total), hw.ram.bandwidth, ...hw.gpus.map(g => g.name)].join('|');
const sane = r => r && r.factor > 0.2 && r.factor < 4;

export function loadMeasured(hw) {
  try {
    const d = JSON.parse(fs.readFileSync(file(), 'utf8'));
    if (d.version !== 1 || d.key !== keyOf(hw)) return null;
    return { CPU: sane(d.CPU) ? d.CPU : undefined, GPU: sane(d.GPU) ? d.GPU : undefined, exact: d.exact || {} };
  } catch { return null; }
}

/** Adds a result to the earlier ones for this PC and saves them. */
export function saveMeasured(hw, r) {
  const m = { CPU: hw.measured?.CPU, GPU: hw.measured?.GPU, exact: { ...hw.measured?.exact } };
  if (r.factor) m[r.where] = { factor: r.factor, name: r.name, tps: r.tps, at: r.at };
  if (r.exact) m.exact[r.exact] = { tps: r.tps, at: r.at };
  try { fs.mkdirSync(path.dirname(file()), { recursive: true }); fs.writeFileSync(file(), JSON.stringify({ version: 1, key: keyOf(hw), ...m })); } catch { /* still used for this run */ }
  return m;
}

/** What the speeds are based on when a test could not run. */
export const fallback = hw => (hw.measured?.CPU || hw.measured?.GPU ? 'Using your last test.' : 'Using estimates from your hardware.');

/** "hf.co/unsloth/X-GGUF:Q4_K_M" -> the same id the catalog uses, or null. */
export const exactId = name => name.match(/^(?:hf\.co|huggingface\.co)\/([^:]+:[^:]+)$/i)?.[1].toLowerCase() ?? null;
export const shortName = name => name.replace(/^(hf\.co|huggingface\.co)\/[^/]+\//i, '').replace(/-GGUF(?=:|$)/i, '');

/**
 * Runs the test and returns { name, tps, where, factor, exact, at }.
 * Throws an Error with a readable message when it cannot.
 */
export async function measureSpeed(hw, { prefer, models = [], signal, onStep = () => {}, request = fetch, free = os.freemem() / 1e9, fileSize = f => fs.statSync(f).size } = {}) {
  if (hw.simulated) throw new Error('A what-if PC cannot be measured.');
  const plain = { ...hw, measured: null };
  const call = async (route, body, ms) => {
    const limit = AbortSignal.timeout(ms), r = await request(HOST + route, { ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}), signal: signal ? AbortSignal.any([signal, limit]) : limit });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `Ollama answered ${r.status}`);
    return r.json();
  };
  onStep('looking for Ollama');
  let list;
  try { list = (await call('/api/tags', null, 4000)).models || []; } catch (e) { if (signal?.aborted) throw e; throw new Error('Ollama is not running (see ollama.com).'); }

  // Cloud models run elsewhere, so they say nothing about this PC.
  const local = list.filter(m => !m.remote_host && !m.remote_model && m.size > 3e8 && m.details?.format === 'gguf');
  const found = [];
  for (const m of local) {
    const show = await call('/api/show', { model: m.name }, 10000).catch(() => null);
    if (!show || (show.capabilities && !show.capabilities.includes('completion'))) continue;
    const info = show.model_info || {}, id = exactId(m.name), known = id && models.find(x => id.startsWith(`${x.repo.toLowerCase()}:`));
    const experts = Object.entries(info).find(([k]) => /\.expert_count$/.test(k))?.[1] || 0;
    if (experts > 1 && !known) continue;                      // cannot tell how much of it is read per token
    // The listed size can include an image reader, so measure the main file itself.
    let size = m.size / 1e9;
    try { size = fileSize(show.modelfile.match(/^FROM (.+)$/m)[1].trim()) / 1e9; } catch { /* keep the listed size */ }
    const params = (info['general.parameter_count'] || 0) / 1e9 || size * 1.7;
    const q = { name: m.details.quantization_level || '', bits: 4, size, files: 1 };
    found.push({ name: m.name, id, size, q, model: known || { params, active: params, context: 131072 } });
  }
  if (!found.length) throw new Error('Ollama has no model to test with.');
  const roomy = found.filter(m => hw.platform === 'darwin' || hw.gpus.length || m.size + 1 < free);
  if (!roomy.length) throw new Error('Too little free memory for the test.');
  const off = m => Math.abs(Math.log(m.size / 4));            // about 4 GB: big enough to be steady, quick to load
  const pick = roomy.find(m => prefer && m.id?.startsWith(`${prefer.toLowerCase()}:`)) || roomy.sort((a, b) => off(a) - off(b))[0];

  const running = async () => (await call('/api/ps', null, 5000)).models?.find(m => m.name === pick.name);
  const already = await running();
  const say = shortName(pick.name);
  const run = async (n, keep) => {
    const r = await call('/api/generate', { model: pick.name, prompt: 'Write a long, detailed story about a lighthouse keeper.', stream: false, ...(keep == null ? {} : { keep_alive: keep }), options: { num_predict: n, num_ctx: 2048, temperature: 0, seed: 1 } }, 240000);
    if (!(r.eval_count > 7 && r.eval_duration > 0)) throw new Error('The test ended too early.');
    return r.eval_count / (r.eval_duration / 1e9);
  };
  try {
    onStep(`loading ${say}`);
    const first = await run(24);
    const tokens = secs => Math.max(24, Math.min(1500, Math.round(first * secs)));
    const load = await running(), gpu = load?.size ? load.size_vram / load.size : 0;
    // Laptops run fast at first and slow down once hot, and the later speed is the
    // one that counts. On an i5-1245U the drop (9 -> 7.3 tokens/s) came after 25 to
    // 75 seconds. So measure in 10-second stretches until the speed has dropped and
    // levelled off, or for 90 seconds if it never drops. The last two must agree.
    const limit = gpu > 0.98 ? 20 : 90, runs = [];
    for (let secs = 0; secs < limit + 40;) {
      onStep(`${say}, ${secs < limit ? `up to ${Math.ceil((limit - secs) / 10) * 10}s left` : 'nearly done'}`);
      const n = tokens(10), rate = await run(n);
      runs.push(rate); secs += n / rate;
      const [a, b] = runs.slice(-2);
      const steady = Math.abs(a - b) < b * 0.03, dropped = runs.length > 2 && b < Math.max(...runs) * 0.88;
      if (steady && (dropped || secs >= limit)) break;
    }
    const last = runs.slice(-2), tps = last.length / last.reduce((s, x) => s + 1 / x, 0);
    // Without a card of its own, whatever it ran on uses the same RAM.
    const where = hw.unified ? 'GPU' : !hw.gpus.length || gpu < 0.02 ? 'CPU' : gpu > 0.98 ? 'GPU' : null;
    const guess = where && evalQuant(where === 'CPU' ? { ...plain, gpus: [] } : plain, pick.model, pick.q, 2048);
    const factor = guess?.fits && guess.where === where ? tps / guess.tps : null;
    if (factor && !sane({ factor })) throw new Error(`The result (${tps.toFixed(1)} tokens/s) looks wrong.`);
    return { name: say, tps, where, factor, exact: pick.id, at: new Date().toISOString().slice(0, 10) };
  } finally {
    // Leave Ollama as it was: unload the model unless it was already in use.
    if (!already) await request(`${HOST}/api/generate`, { method: 'POST', body: JSON.stringify({ model: pick.name, keep_alive: 0 }), signal: AbortSignal.timeout(5000) }).catch(() => {});
  }
}
