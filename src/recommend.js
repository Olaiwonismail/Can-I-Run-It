// Turns the raw numbers into advice: how well a model fits, what it is for,
// which ones to show first, and why.
import { budgets, diskNeed, diskOk, evalQuant, maxContext, shownSpeed, VERDICTS } from './estimate.js';
import { count, ctxText, gb, mem, params, quality, speed } from './render.js';

export const FITS = ['Excellent', 'Good', 'Limited', 'Too big'];
/** What the hardware can do: memory, speed and quality together. What happens to be
 *  free at the moment is a separate question, answered by nowOf(). */
export function fitOf(hw, b) {
  if (!b.fits) return 'Too big';
  const tps = shownSpeed(b.tps);
  if (tps < 6 || b.bits < 4) return 'Limited';
  return tps >= 15 ? 'Excellent' : 'Good';
}

/** The use someone would pick it for comes first. Tags only add extra ones,
 *  because labs tag generously and nearly every model claims reasoning. */
export function usesOf(name, tags = [], vision = false) {
  const byName = [['Coding', /cod(e|er|ing)\b|devstral/i], ['Medical', /^med|medical|health/i], ['Agents', /agent/i], ['Images', /(^|-)(vl|vision)(-|$)/i], ['Reasoning', /reason|thinking/i]]
    .find(([, re]) => re.test(name))?.[0] || 'General';
  const has = re => tags.some(t => re.test(t));
  return [...new Set([byName, has(/^(code|coding)$/i) && 'Coding', has(/^reasoning$/i) && 'Reasoning', has(/^(agent|agents|agentic|tool-use)$/i) && 'Agents', has(/^medical$/i) && 'Medical', vision && 'Images'].filter(Boolean))];
}

const OPEN = /^(apache-2\.0|mit|bsd.*|cc-by-4\.0|openmdw.*|isc|unlicense|a?l?gpl.*)$/i;
const NAMES = { 'apache-2.0': 'Apache 2.0', mit: 'MIT', 'modified-mit': 'Modified MIT', 'lfm1.0': 'LFM 1.0', 'health-ai-developer-foundations': 'Health AI Developer Foundations', other: 'Custom', unknown: 'Not stated' };
/** "openmdw-1.1" -> "OpenMDW 1.1", "gpl-3.0" -> "GPL 3.0", "qwen-community-1.0" -> "Qwen Community 1.0" */
export const licenseName = id => NAMES[id] || (/^llama\d/.test(id) ? id.replace('llama', 'Llama ') : /^cc-/.test(id) ? id.toUpperCase().replace('-', ' ').replace(/-(?=\d)/, ' ') : null) || id.split(/[-_ ]+/).map(w => (/^(a?l?gpl|bsd|cc|glm)$/.test(w) ? w.toUpperCase() : w === 'openmdw' ? 'OpenMDW' : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
export const licenseLine = id => (id === 'unknown' ? 'Not stated, check the page' : id === 'other' ? 'Custom, see the page' : `${licenseName(id)}${OPEN.test(id) ? '' : ' (custom terms)'}`);
export const FILTERS = [
  { key: 'task', label: 'Task', options: ['Any', 'General', 'Coding', 'Reasoning', 'Images', 'Agents', 'Medical'], test: (m, v) => m.uses.includes(v) },
  { key: 'size', label: 'Size', options: ['Any', 'Small', 'Medium', 'Large'], notes: { Small: 'up to 9B', Medium: '9B to 40B', Large: 'over 40B' }, test: (m, v) => (v === 'Small' ? m.params <= 9 : v === 'Large' ? m.params > 40 : m.params > 9 && m.params <= 40) },
  { key: 'fit', label: 'Fit', options: ['Any', 'Excellent', 'Good', 'Limited'], notes: { Good: 'or better', Limited: 'or better' }, test: (m, v) => FITS.indexOf(m.fit) <= FITS.indexOf(v) },
  { key: 'license', label: 'License', options: ['Any', 'Open', 'Custom'], notes: { Open: 'open source', Custom: 'read the terms' }, test: (m, v) => OPEN.test(m.license) === (v === 'Open') },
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

/** Is there room at this moment? It changes as apps open and close, so it never
 *  affects the fit. Null when there is nothing to report. */
export function nowOf(hw, b) {
  if (!b.fits || hw.simulated) return { short: false };
  // Rounded apart, so a near miss never reads "needs 24.1 GB, 24.1 GB free".
  const disk = diskOk(hw, b) ? null : `Insufficient, needs ${(Math.ceil(diskNeed(b) * 10) / 10).toFixed(1)} GB (file + 2 GB spare), ${(Math.floor(hw.diskFree * 10) / 10).toFixed(1)} GB free`;
  const memory = hw.unified || hw.platform === 'darwin' ? 'Not checked on Mac' : b.where === 'GPU' ? 'Not checked (video memory)'
    : hw.ram.free == null ? null : `${b.tight ? 'Insufficient' : 'Enough'}, ${gb(hw.ram.free)} RAM free`;
  return { memory, disk, tight: !!b.tight, short: !!(b.tight || disk) };
}

/** What the * in the lists means, naming only what is actually short. */
export function starNote(hw, models) {
  const now = models.filter(m => m.low).map(m => nowOf(hw, m.best));
  const what = [now.some(n => n.tight) && 'RAM', now.some(n => n.disk) && 'disk'].filter(Boolean).join(' or ');
  return what ? `* not enough free ${what} right now` : '';
}

/** Longest conversation that fits without moving to slower memory. */
function contextRows(hw, m) {
  const rows = [['Model limit', 'Limit', `${ctxText(m.context)} tokens`]];
  if (m.best.fits) {
    const c = Math.max(m.best.ctx, maxContext(hw, m, m.best)), need = evalQuant(hw, m, m.best, c).need;
    rows.push(['On your PC', 'Your PC', c === m.best.ctx ? `${ctxText(c)}, using ${gb(need)}` : `up to ${ctxText(c)}, using ${gb(need)}`]);
  }
  return rows;
}

/** How far to trust an estimate. RAM speed only matters when the CPU does some of the work. */
function estimateNote(hw, b) {
  if ((b.where !== 'GPU' || hw.unified) && hw.ram.assumed) return hw.unified ? 'Estimate, very rough: this chip is not in the table yet' : 'Estimate, very rough: RAM speed unknown';
  if (b.where !== 'GPU' && hw.ram.timed) return `Estimate from timed ${b.where === 'CPU' ? 'RAM' : 'memory'} speed, +/-40%`;
  return `Estimate from ${b.where === 'CPU' ? 'RAM' : 'memory'} speed, +/-30%`;
}

/** How heavy a model is on the PC while it is loaded: { level, text, notes }. The level
 *  goes by how much RAM it takes, because that is what other apps run out of. */
export function loadOf(hw, b) {
  if (!b.fits) return null;
  const card = !hw.unified && b.where !== 'CPU', all = card && b.where === 'GPU' && !(b.table && !b.ssd);
  const table = b.ssd ? 0 : b.table || 0;                                  // a lookup table is never put on the card
  const ram = card ? b.need - (b.need - table) * b.gpuShare : b.need, part = ram / hw.ram.total;
  const vram = hw.gpus.reduce((a, g) => a + g.vram, 0);
  const level = part < 0.25 ? 'Light' : part < 0.5 ? 'Medium' : 'Heavy';
  const text = `${level}, ${all ? `${gb(b.need)}, ${Math.round((b.need / vram) * 100)}% of video memory` : card ? `${gb(ram)} RAM + ${gb(b.need - ram)} video memory` : `${gb(b.need)} of ${mem(hw.ram.total)} RAM`}`;
  return { level, text, notes: [
    all ? 'It stays in video memory, so your RAM is left for other apps.' : `With ${ctxText(b.ctx)} of context it leaves about ${mem(hw.ram.total - ram)} of RAM for the system and your other apps.`,
    all ? 'Your graphics card is busy while it answers, so games and video editing will slow down.'
      : hw.unified ? 'The GPU is busy while it answers. A laptop will get warm and use more battery.'
        : `Your processor${card ? ' and graphics card are' : ' is'} busy while it answers, so other apps may feel slower. A laptop will get hot and use more battery.`,
    'Between answers it does no work, but it keeps the memory until it is unloaded (after 5 minutes in Ollama).',
  ] };
}
const LOAD_TONE = { Light: 'Excellent', Medium: 'Good', Heavy: 'Limited' };

/** Everything the details show, as [label, short label, value, tone]. Both the
 *  interactive view and the printed report use this. */
export function describe(hw, m) {
  const b = m.best, now = nowOf(hw, b), load = loadOf(hw, b);
  return {
    running: load?.notes || [],
    // The answer first: does it fit, how fast, how heavy. The rating is the part before the comma.
    main: [
      ['Hardware fit', 'Fit', m.fit, m.fit],
      b.fits && [b.measured ? 'Speed' : 'Est. speed', 'Speed', `${speed(b.tps)} tokens/sec`],
      b.fits && ['Speed source', 'Source', b.measured ? `Measured on this PC, ${b.measured.at}` : b.adjusted ? `Adjusted to a test on this PC (${b.adjusted.name}, ${b.adjusted.at})` : b.bench ? `Benchmarks of ${b.bench}, scaled to this model` : estimateNote(hw, b)],
      load ? ['Load on PC', 'Load', load.text, LOAD_TONE[load.level]] : ['Est. memory', 'Memory', gb(b.need)],
      now.memory && ['Memory now', 'Now', now.memory, now.tight ? 'Limited' : null],
      now.disk && ['Disk now', 'Disk', now.disk, 'Limited'],
    ].filter(Boolean),
    about: [
      ['File size', 'File', gb(b.size)],
      b.fits && ['Quantization', 'Version', `${b.name}, ${quality(b.bits)} quality`],
      ['License', 'License', licenseLine(m.license)],
      ['Good for', 'Good for', m.uses.join(', ')],
    ].filter(Boolean),
    context: contextRows(hw, m),
    more: [
      b.fits && ['Runs on', 'Runs on', b.where === 'GPU+CPU' ? `GPU ${Math.round(b.gpuShare * 100)}%, rest on CPU` : b.where],
      ['Model size', 'Size', `${params(m.params)} parameters${m.active < m.params ? `, ${params(m.active)} active per token` : ''}`],
      b.fits && b.ssd && ['Lookup table', 'Extra', 'read from your SSD'],
      ['Popularity', 'Popular', `${count(m.downloads)} downloads/month`],
    ].filter(Boolean),
  };
}

/** Plain-language reasons for the fit, each one taken from the numbers. */
export function why(hw, m) {
  const b = m.best, lim = budgets(hw), out = [];
  if (!b.fits) return [`It needs ${gb(b.need)} even in its smallest usable version, and your PC can give it ${gb(lim.vram + lim.ram)}.`];
  if (b.where === 'GPU' && !hw.unified) out.push('It fits entirely on your graphics card, the fastest place to run it.');
  else if (b.where === 'GPU+CPU') out.push(`It is too big for your graphics card alone, so ${Math.round((1 - b.gpuShare) * 100)}% runs from slower RAM.`);
  else out.push(`It fits in the ${mem(lim.ram)} of RAM your PC can spare for a model.`);
  out.push(`At ${speed(b.tps)} tokens/s it is ${VERDICTS.find(v => v.id === b.verdict).note}.`);
  if (m.active < m.params * 0.7) out.push(`All ${params(m.params)} parameters have to be in memory, but only ${params(m.active)} are active for each token. That makes it faster, not smaller.`);
  if (b.bits < 4) out.push('It had to be squeezed hard to fit, so expect weaker answers.');
  return out;
}

/** The five lines people know their PC by. */
export function profile(hw, { clean, mem }) {
  const intelMac = hw.platform === 'darwin' && !hw.unified && !hw.gpus.length;
  const shared = !hw.gpus.length && (hw.unified || hw.integrated.length);
  return [
    ['CPU', clean(hw.cpu.name).replace(/^\d+th Gen /, '')],
    ['RAM', `${mem(hw.ram.total)}${hw.ram.type ? ` ${hw.ram.type}` : ''}`],
    ['GPU', hw.gpus.length ? hw.gpus.map(g => clean(g.name)).join(' + ') : hw.unified ? 'Apple GPU' : clean((intelMac ? hw.integrated.join(' + ') : hw.integrated[0]) || 'None')],
    ['VRAM', hw.gpus.length ? hw.gpus.map(g => mem(g.vram)).join(' + ') : intelMac ? 'Not used on Intel Macs' : shared ? 'Shared memory' : 'None'],
    ['OS', clean(hw.os || 'Unknown')],
  ];
}
