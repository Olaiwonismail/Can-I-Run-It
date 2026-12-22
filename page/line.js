// The ranking as lines: everyone is on the line, slowest on the left, and the dot is this PC.
import { standing } from '../src/rank.js';
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
/** rows: [name (may be a link), { ahead, same }] */
export const lines = rows => `<div class="rungs">${rows.map(([name, s]) => `<div class="rung"><span>${name}</span><span class="line" aria-hidden="true"><i style="width:${(s.ahead * 100).toFixed(1)}%"></i></span><strong>${standing(s)}</strong></div>`).join('')}<div class="rung scale small" aria-hidden="true"><span></span><span class="marks"><span>Slowest</span><span>Middle</span><span>Top 10%</span></span></div></div>`;
export const pcLines = (r, card) => lines([['Whole PC', { ahead: r.rig.ahead }], [r.mac ? `${esc(card)}, among Macs` : r.card.none ? 'No separate card' : esc(card), r.card], [`${r.ram.gb} GB of memory${r.mac ? ', among Macs' : ''}`, r.ram]]);
export const headline = r => { const s = standing({ ahead: r.rig.ahead }); return `This PC is ${s.startsWith('Top') ? `in the top${s.slice(3)}` : s.toLowerCase()} of gaming PCs`; };
