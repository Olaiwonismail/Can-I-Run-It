import { BENCH_GB } from './gpus.js';

// Fit and speed maths. Everything is in GB (1e9 bytes) and GB/s.
//
// Generating one token means reading every active weight once, so
//   tokens/s ~= memory bandwidth x efficiency / bytes read per token
// Efficiencies are typical llama.cpp results; expect about +/-30%.
const EFF = {
  gpu: { dense: 0.6, moe: 0.38 },
  ram: { dense: 0.6, moe: 0.4 },
  unified: { dense: 0.52, moe: 0.38 },
};
const OVERHEAD = { gpu: 0.0015, ram: 0.004, unified: 0.003 };  // fixed seconds per token
/** Seconds per token on a GPU. With a published result for this chip, scale from
 *  that; otherwise work it out from memory bandwidth. */
function gpuSeconds(bytes, chip, kind, eff, overhead) {
  if (!chip.bench) return bytes / (chip.bandwidth * eff[kind]) + overhead;
  const rate = BENCH_GB * chip.bench.tps * (kind === 'moe' ? eff.moe / eff.dense : 1);
  return bytes / rate + overhead * Math.max(0, 1 - bytes / BENCH_GB);     // the result already includes its own overhead
}
const RUNTIME = 0.6;                                             // compute buffers, GB

// Thin-laptop chips (i5-1245U, Ryzen 7 7840U, Core Ultra 7 155U) throttle within
// seconds. Measured on an i5-1245U: 9.5 tokens/s cold, 6.5 sustained.
const sustained = hw => (/\b\d{3,4}[UY]\b/.test(hw.cpu?.name || '') ? 0.7 : 1);

export const VERDICTS = [
  { id: 'FAST', min: 40, note: 'faster than you can skim' },
  { id: 'SMOOTH', min: 15, note: 'comfortable for chat and coding' },
  { id: 'OKAY', min: 6, note: 'about reading speed' },
  { id: 'SLOW', min: 2, note: 'usable if you are patient' },
  { id: 'CRAWL', min: 0, note: 'loads, but painful' },
];
/** The speed as it is shown, so two models that both read ~6.0 get the same rating. */
export const shownSpeed = tps => (tps >= 10 ? Math.round(tps) : Math.round(tps * 10) / 10);
export const verdictFor = tps => VERDICTS.find(v => shownSpeed(tps) >= v.min);

export function budgets(hw) {
  const total = hw.ram.total;
  if (hw.unified) return { vram: 0, ram: total * (total <= 39 ? 0.67 : 0.75) };   // macOS limit on GPU memory
  return {
    vram: hw.gpus.reduce((a, g) => a + Math.max(0, g.vram - 0.8), 0),             // desktop uses some VRAM
    ram: total - Math.min(8, Math.max(2.5, total * 0.2)),                         // leave room for the OS
  };
}

/** Conversation memory (KV cache) in GB for a context length. */
export function kvCache(model, ctx) {
  const a = model.arch;
  if (!a || !(a.kvPerToken + a.kvPerTokenSliding)) return (0.2 + 0.04 * (model.active || model.params || 8)) * (ctx / 8192);
  return (a.kvPerToken * ctx + a.kvPerTokenSliding * Math.min(ctx, a.window || ctx)) / 1e9;
}

/** How one specific quant behaves on this machine. */
export function evalQuant(hw, model, q, ctx) {
  const b = budgets(hw);
  const kind = model.active && model.active < model.params ? 'moe' : 'dense';
  const kv = kvCache(model, ctx);
  const table = q.table || 0;                    // n-gram lookup table: barely read, never needs VRAM
  const weights = q.size - table;
  const work = weights + kv + RUNTIME;
  const perToken = weights * (kind === 'moe' ? model.active / model.params : 1) * (model.loop || 1);
  let where, share = 0, secs;
  if (hw.gpus.length && work <= b.vram) { where = 'GPU'; share = 1; }
  else if (work <= b.ram) where = hw.unified ? 'GPU' : 'CPU';
  if (where !== 'GPU' && hw.gpus.length && b.vram > 1.5 && work <= b.vram + b.ram) {
    where = 'GPU+CPU'; share = Math.max(0, (b.vram - RUNTIME) / work);
  }
  // The table is memory-mapped, so what RAM can't hold is read from the SSD.
  const ramLeft = b.ram - work * (hw.unified ? 1 : 1 - share);
  const ssd = table > 0 && table > ramLeft;
  const base = { ...q, kv, need: work + (ssd ? 0 : table), ssd, ctx };
  if (!where) return { ...base, fits: false, short: work - (b.vram + b.ram) };

  // Results from a speed test on this very PC correct everything else.
  const real = hw.simulated ? null : hw.measured, onGpu = real?.GPU?.factor || 1, onCpu = real?.CPU?.factor || 1;
  if (hw.unified) secs = gpuSeconds(perToken, hw.ram, kind, EFF.unified, OVERHEAD.unified) / onGpu;
  else {
    secs = (share ? Math.max(...hw.gpus.map(g => gpuSeconds(perToken * share, g, kind, EFF.gpu, OVERHEAD.gpu))) / onGpu : 0)
      + (share < 1 ? ((perToken * (1 - share)) / (hw.ram.bandwidth * EFF.ram[kind] * sustained(hw)) + OVERHEAD.ram) / onCpu : 0);
  }
  const exact = real?.exact?.[`${model.repo}:${q.name}`.toLowerCase()];
  const tps = exact?.tps || 1 / secs;
  const parts = [(hw.unified || share) && real?.GPU, !hw.unified && share < 1 && real?.CPU].filter(x => x !== false && x !== 0);
  const measured = exact ? { at: exact.at } : null, adjusted = !exact && parts.every(Boolean) ? parts.at(-1) : null;
  // Only call it benchmark-based when every byte runs on chips with a result.
  const chips = hw.unified ? [hw.ram] : hw.gpus;
  const bench = where === 'GPU' && chips.every(c => c.bench) ? chips[0].bench.chip : null;
  return { ...base, bench, measured, adjusted, fits: true, where, gpuShare: share, tps, verdict: verdictFor(tps).id,
    tight: !hw.unified && hw.platform !== 'darwin' && hw.ram.free != null && where !== 'GPU'
      && base.need * (1 - share) > hw.ram.free };
}

/** Pick the quant a sensible person would download. */
export function bestQuant(hw, model, ctx) {
  const all = model.quants.map(q => evalQuant(hw, model, q, ctx)).sort((a, b) => a.bits - b.bits || a.size - b.size);
  const fits = all.filter(q => q.fits && q.bits >= 2 && q.bits <= 8);
  if (!fits.length) return { ...(all.find(q => q.bits >= 2) || all[0]), fits: false };
  const good = fits.filter(q => q.bits >= 4);
  if (!good.length) return fits.at(-1);
  // 4-bit is the standard trade-off. Go higher only while it stays quick.
  const four = good.filter(q => q.bits === good[0].bits);
  const pick = four.find(q => /Q4_K_M/.test(q.name)) || four.at(-1);
  const richer = good.filter(q => q.bits > pick.bits && q.tps >= 25 && (q.where === pick.where));
  return richer.at(-1) || pick;
}

/** Longest context that still fits with the chosen quant. */
export function maxContext(hw, model, q) {
  let best = 0;
  for (let c = 4096; c <= (model.context || 131072); c *= 2) {
    const r = evalQuant(hw, model, q, c);
    if (r.fits && r.where === q.where) best = c; else return best;
  }
  const all = evalQuant(hw, model, q, model.context || 131072);      // limits that are not a power of two
  if (all.fits && all.where === q.where) best = model.context || 131072;
  return best;
}

export function analyse(hw, models, ctx) {
  return models.map(m => {
    const c = Math.min(ctx, m.context || ctx);
    return { ...m, best: bestQuant(hw, m, c) };
  });
}

/** Leave a little breathing room on the drive. */
export const diskNeed = q => q.size + 2;
export const diskOk = (hw, q) => hw.simulated || hw.diskFree == null || diskNeed(q) <= hw.diskFree;
