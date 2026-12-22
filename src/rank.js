// Where a PC stands among the gaming PCs in Valve's monthly Steam hardware survey.
//
// Valve publishes how common each graphics card and each amount of memory is, but not
// which ones go together. So the card and the memory are ranked straight from the
// survey, and the whole PC from two pairings of them, half and half: any card with any
// amount of memory, and the best cards with the most memory. The truth is in between.
import { budgets } from './estimate.js';
import { lookupApple, lookupGpu } from './gpus.js';

const GIB = 1.073741824, DDR5 = 83.2, FILES = [4, 8, 16, 32, 64, 128];   // small to very large models, GB
const COMMON = [2, 4, 6, 8, 12, 16, 18, 20, 24, 28, 32, 36, 40, 48, 60, 64, 96];

/** How well hardware runs models from small to very large. Only used to put PCs in order.
 *  Every PC gets the same ordinary memory speed, because the survey doesn't say. */
export function power(hw) {
  const b = budgets(hw), slow = hw.unified ? hw.ram.bandwidth : DDR5, fast = Math.max(slow, hw.gpus[0]?.bandwidth || 0);   // a card with slow memory never counts against a PC
  return FILES.reduce((sum, file) => {
    const card = Math.min(file, b.vram), rest = file - card;
    return rest > b.ram ? sum : sum + Math.log2(1 + 1 / (card / fast + rest / slow));
  }, 0);
}
const pc = (gb, key) => { const c = key && lookupGpu(key); return { unified: false, ram: { total: gb * GIB }, gpus: c ? [{ vram: c.vram * GIB, bandwidth: c.bandwidth }] : [] }; };
const cardPower = key => power(pc(32, key));
/** "31.7 GB" and "34.4 GB" are both a 32 GB PC; the survey stops counting above 64. */
const size = total => COMMON.reduce((a, n) => (Math.abs(n - total / GIB) < Math.abs(a - total / GIB) ? n : a));

const share = rows => { const all = rows.reduce((n, r) => n + r[1], 0); return rows.map(([v, s]) => [v, s / all]).sort((a, b) => a[0] - b[0]); };
/** The share of `rows` ([value, share]) below a value, and level with it. */
function stand(rows, value) {
  let ahead = 0, same = 0;
  for (const [v, s] of rows) if (Math.abs(v - value) < 1e-9) same += s; else if (v < value) ahead += s;
  return { ahead: Math.min(1, ahead), same };
}

export function makeRank(survey) {
  const cards = share(survey.cards.map(([, key, s]) => [cardPower(key), s])), ram = share(survey.ram);
  const keyed = survey.cards.map(([, key, s]) => ({ key, s, p: cardPower(key) })).sort((a, b) => a.p - b.p), all = keyed.reduce((n, c) => n + c.s, 0);
  const rigs = [];
  for (const c of keyed) for (const [gb, s] of ram) rigs.push([power(pc(gb, c.key)), (c.s / all) * s / 2]);   // any with any
  for (let i = 0, j = 0, a = keyed[0].s / all, b = ram[0][1]; i < keyed.length && j < ram.length;) {           // best with most
    const s = Math.min(a, b);
    rigs.push([power(pc(ram[j][0], keyed[i].key)), s / 2]);
    a -= s; b -= s;
    if (a < 1e-12) a = keyed[++i]?.s / all;
    if (b < 1e-12) b = ram[++j]?.[1];
  }
  const macChips = share(survey.mac.chips.map(([key, s]) => [key ? lookupApple(key).bandwidth : 0, s])), macRam = share(survey.mac.ram);

  /** hw as detected, or as picked on the web page. */
  return function rank(hw) {
    const gb = size(hw.ram.total), g = hw.gpus[0], known = g && lookupGpu(g.name || '');
    const vram = hw.gpus.reduce((n, x) => n + Math.round((x.vram || 0) / GIB), 0) * GIB;
    const even = { ...hw, ram: { ...hw.ram, total: gb < 96 ? gb * GIB : hw.ram.total }, gpus: g ? [{ vram, bandwidth: known?.bandwidth || g.bandwidth }] : [] };
    const own = hw.unified ? stand(macChips, hw.ram.bandwidth) : stand(cards, g ? power({ ...even, ram: { total: 32 * GIB } }) : cardPower(null));
    return { month: survey.month, mac: !!hw.unified, card: { ...own, none: !hw.unified && !g }, ram: { ...stand(hw.unified ? macRam : ram, Math.min(96, gb)), gb }, rig: stand(rigs, power(even)) };
  };
}

/** "Top 12%", or for the lower half "Ahead of 31%", which says the same thing more kindly. */
export function standing({ ahead, same = 0 }) {
  if (ahead >= 0.5) return `Top ${Math.max(1, Math.ceil((1 - ahead) * 100 - 1e-9))}%`;
  const n = Math.floor(ahead * 100 + 1e-9);
  return n ? `Ahead of ${n}%` : same >= 0.01 ? `Same as ${Math.round(same * 100)}%` : 'Ahead of under 1%';
}
export const rankOf = (cards, key) => { const rows = share(cards.map(([, k, s]) => [cardPower(k), s])); return stand(rows, cardPower(key)); };
export const cardOrder = cardPower;
