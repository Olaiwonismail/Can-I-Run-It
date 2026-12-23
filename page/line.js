// The ranking on the page: one line for this PC, and plain bars to compare several.
import { nth, standing } from '../src/rank.js';
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const share = s => (s.ahead * 100).toFixed(1);

export const headline = r => `This PC ranks in the ${standing(r.rig)} for AI performance`;
/** Everyone is on the line, from the bottom 1% to the top 1%. The mark is this PC. */
export const pcLine = r => { const p = share(r.rig); return `<div class="crowd" aria-hidden="true"><span class="you" style="left:${p}%;transform:translateX(-${p}%)">This PC</span><div class="path"><i style="left:${p}%"></i></div><div class="ends small"><span>Bottom 1%</span><span>Top 1%</span></div></div>`; };
export function pcWords(r, card) {
  const beats = `It beats about ${parseInt(nth(r.rig), 10)}% of surveyed PCs at running AI.`;
  if (r.mac) return `${beats} Among Macs, the ${esc(card.replace('Apple ', ''))} chip is in the ${nth(r.card)} percentile and ${r.ram.gb} GB of memory is in the ${nth(r.ram)}.`;
  const memory = `${r.ram.gb} GB of memory is in the ${nth(r.ram)} percentile`;
  return r.card.none ? `${beats} ${memory}, but having no separate graphics card holds it back.` : `${beats} On its own, the ${esc(card)} is in the ${nth(r.card)} percentile of graphics cards, and ${memory}.`;
}
/** A bar whose text sits at the end of the filled part: inside it, or just after when that is too short. */
export const meter = (percent, text) => (percent >= 35 ? `<div class="meter"><i style="width:${percent}%">${text}</i></div>` : `<div class="meter"><i style="width:${percent}%"></i><span>${text}</span></div>`);
/** rows: [name (may be a link), { ahead }] */
export const bars = rows => `<div class="rungs">${rows.map(([name, s]) => `<div class="rung"><span>${name}</span>${meter(Math.max(1, +share(s)), nth(s))}</div>`).join('')}</div>`;
