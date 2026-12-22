// Turns the raw numbers into advice: how well a model fits, what it is for,
// which ones to show first, and why.
import { budgets, diskOk, maxContext, VERDICTS } from './estimate.js';
import { ctxText, gb, params, speed } from './render.js';

export const FITS = ['Excellent', 'Good', 'Limited', 'Too big'];
/** Memory, speed and quality together: a model that loads but crawls is not a good fit.
 *  RAM used by other apps right now only gives a warning, so the rating stays put. */
export function fitOf(hw, b) {
  if (!b.fits) return 'Too big';
  if (b.tps < 6 || b.bits < 4 || !diskOk(hw, b)) return 'Limited';
  return b.tps >= 15 ? 'Excellent' : 'Good';
}

/** The use someone would pick it for comes first. Tags only add extra ones,
 *  because labs tag generously and nearly every model claims reasoning. */
export function usesOf(name, tags = [], vision = false) {
  const byName = [['Coding', /cod(e|er|ing)\b|devstral/i], ['Medical', /^med|medical|health/i], ['Agents', /agent/i], ['Images', /(^|-)(vl|vision)(-|$)/i], ['Reasoning', /reason|thinking/i]]
    .find(([, re]) => re.test(name))?.[0] || 'General';
  const has = re => tags.some(t => re.test(t));
  return [...new Set([byName, has(/^(code|coding)$/i) && 'Coding', has(/^reasoning$/i) && 'Reasoning', has(/^(agent|agents|agentic|tool-use)$/i) && 'Agents', has(/^medical$/i) && 'Medical', vision && 'Images'].filter(Boolean))];
}

const OPEN = /^(apache-2\.0|mit|bsd.*|cc-by-4\.0|openmdw.*|isc|unlicense)$/i;
export const FILTERS = [
  { key: 'task', label: 'Task', options: ['Any', 'General', 'Coding', 'Reasoning', 'Images', 'Agents', 'Medical'], test: (m, v) => m.uses.includes(v) },
  { key: 'size', label: 'Size', options: ['Any', 'Small', 'Medium', 'Large'], notes: { Small: 'up to 9B', Medium: '9B to 40B', Large: 'over 40B' }, test: (m, v) => (v === 'Small' ? m.params <= 9 : v === 'Large' ? m.params > 40 : m.params > 9 && m.params <= 40) },
  { key: 'fit', label: 'Fit', options: ['Any', 'Excellent', 'Good', 'Limited'], notes: { Good: 'or better', Limited: 'or better' }, test: (m, v) => FITS.indexOf(m.fit) <= FITS.indexOf(v) },
  { key: 'license', label: 'License', options: ['Any', 'Open', 'Custom'], notes: { Open: 'free for any use', Custom: 'read the terms' }, test: (m, v) => OPEN.test(m.license) === (v === 'Open') },
];
export const applyFilters = (models, chosen = {}) => models.filter(m => FILTERS.every(f => !chosen[f.key] || chosen[f.key] === 'Any' || f.test(m, chosen[f.key])));

const months = m => (Date.now() - Date.parse(m.created)) / 2.6e9;
const score = m => Math.log2(Math.min(m.params, 400)) + Math.min(2, Math.log2(m.best.tps / 6)) * 0.4 + Math.log10(m.downloads + 1) * 0.3 - months(m) * 0.1;

/** Best first. Tiny, specialist and superseded models only appear when asked for or needed. */
export function recommend(results, chosen = {}, max = 10) {
  const byFit = (a, b) => FITS.indexOf(a.fit) - FITS.indexOf(b.fit) || score(b) - score(a);
  const pool = applyFilters(results, chosen).filter(m => m.best.fits);
  const current = pool.filter(m => !pool.some(o => o !== m && o.lab === m.lab && o.uses[0] === m.uses[0] && Math.abs(o.params - m.params) <= m.params * 0.1 && (o.created > m.created || (o.created === m.created && o.id < m.id))));
  const usual = m => (chosen.task && chosen.task !== 'Any') || !['Medical', 'Agents'].includes(m.uses[0]);
  const small = m => m.params < 4, ok = m => m.fit !== 'Limited';
  const out = [];
  for (const stage of [m => usual(m) && ok(m) && !small(m), m => usual(m) && ok(m), usual, () => true]) {
    if (out.length >= 5) break;
    out.push(...current.filter(m => !out.includes(m) && stage(m)).sort(byFit).slice(0, out.length ? 5 - out.length : max));
  }
  return out.sort(byFit);
}

/** Adds fit to results from analyse(). */
export const rate = (hw, results) => results.map(m => ({ ...m, uses: m.uses || usesOf(m.name, [], m.vision), fit: fitOf(hw, m.best) }));

export const contextHere = (hw, m) => maxContext(hw, m, m.best) || m.best.ctx;

/** Plain-language reasons, each one taken from the numbers. */
export function why(hw, m) {
  const b = m.best, lim = budgets(hw), out = [];
  if (!b.fits) return [`It needs ${gb(b.need)} even in its smallest usable version, and your PC can give it ${gb(lim.vram + lim.ram)}.`];
  if (b.where === 'GPU' && !hw.unified) out.push('It fits entirely on your graphics card, the fastest place to run it.');
  else if (b.where === 'GPU+CPU') out.push(`It is too big for your graphics card alone, so ${Math.round((1 - b.gpuShare) * 100)}% runs from slower RAM.`);
  else out.push(`It needs ${gb(b.need)} of the ${gb(lim.ram)} your PC can give it.`);
  const note = VERDICTS.find(v => v.id === b.verdict).note;
  out.push(m.active < m.params * 0.7 && b.tps >= 6
    ? `Only ${params(m.active)} of its ${params(m.params)} parameters are used per token, so it is quick for its size.`
    : `At ${speed(b.tps)} tokens/s it is ${note}.`);
  if (b.bits < 4) out.push('It had to be squeezed hard to fit, so expect weaker answers.');
  if (b.tight) out.push('Close some apps first: it needs more RAM than is free right now.');
  if (!diskOk(hw, b)) out.push(`The download needs more than the ${gb(hw.diskFree)} of disk you have free.`);
  return out;
}
/** Memory and speed are worked out for the first number; the second is the ceiling on this PC. */
export const contextLine = (hw, m) => (m.best.fits ? `${ctxText(m.best.ctx)}, can go up to ${ctxText(Math.max(m.best.ctx, contextHere(hw, m)))}` : `${ctxText(m.context)} max`);

/** The five lines people know their PC by. */
export function profile(hw, { clean, mem }) {
  const shared = !hw.gpus.length && (hw.unified || hw.integrated.length);
  return [
    ['CPU', clean(hw.cpu.name).replace(/^\d+th Gen /, '')],
    ['RAM', `${mem(hw.ram.total)}${hw.ram.type ? ` ${hw.ram.type}` : ''}`],
    ['GPU', hw.gpus.length ? hw.gpus.map(g => clean(g.name)).join(' + ') : hw.unified ? 'Apple GPU' : clean(hw.integrated[0] || 'None')],
    ['VRAM', hw.gpus.length ? hw.gpus.map(g => mem(g.vram)).join(' + ') : shared ? 'Shared memory' : 'None'],
    ['OS', clean(hw.os || 'Unknown')],
  ];
}
