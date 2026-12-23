// The web page. It runs the tool's own maths on whatever PC is picked.
import SPEC from 'spec:data';
import { chipName, listChips } from '../src/gpus.js';
import { makeRank } from '../src/rank.js';
import { recommend } from '../src/recommend.js';
import { clean, gb, labName, speed } from '../src/render.js';
import { readBrowser } from './browser.js';
import './copy.js';
import { headline, meter, pcLine, pcWords } from './line.js';
import { buildPc, cardOf, modelName, modelPath, RAM, rated, cardName } from './pc.js';

const $ = s => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

function solve(ram, gpu) {
  const hw = buildPc(ram, gpu), all = rated(hw, SPEC.models), vram = hw.gpus[0]?.vram || 0;
  return {
    ram: hw.ram.total, fits: all.filter(m => m.best.fits).length,
    models: recommend(all).map(m => {
      const b = m.best, work = b.size - (b.table || 0) + b.kv + 0.6, onCard = !vram ? 0 : b.where === 'GPU' ? work : work * b.gpuShare, inRam = Math.max(0, b.need - onCard);
      return { m, b, onCard, inRam, ram: inRam / hw.ram.total, card: vram ? onCard / vram : 0, speed: speed(b.tps).replace('~', '') };
    }),
  };
}

function readGpu() {
  try {
    const gl = document.createElement('canvas').getContext('webgl', { powerPreference: 'high-performance' });
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  } catch { return ''; }
}
const seen = readBrowser({ ua: navigator.userAgent, memory: navigator.deviceMemory, threads: navigator.hardwareConcurrency, renderer: readGpu(), touch: navigator.maxTouchPoints > 1 });
const mine = { ram: seen.ram || 16, gpu: seen.gpu || (/Macintosh/.test(navigator.userAgent) && !seen.phone ? 'm2' : 'none') };
const pick = { ...mine, model: 0 }, rank = makeRank(SPEC.survey);
let pc;

// ---- the picked model --------------------------------------------------------
/** One bar: how much of this memory the model takes. */
function bar(whose, share) {
  const b = el('div', 'use'), percent = Math.max(1, Math.min(100, Math.round(share * 100)));
  b.innerHTML = meter(percent, `${percent}%`);
  b.prepend(el('p', '', `Uses about ${percent}% of ${whose}`));
  return b;
}
/** What the bars mean for the person: where it runs, and what is left for everything else. */
function room(x, card) {
  const left = pc.ram - x.inRam, rest = left >= 8 ? 'There’s still plenty of memory for a browser and other apps.' : left >= 5 ? 'There’s enough memory left for a browser.' : 'Close other apps first, because little memory is left.';
  if (!card) return rest;
  if (x.b.where === 'GPU+CPU') return `Too big for the graphics card alone, so the rest sits in slower memory. ${rest}`;
  return x.b.where === 'GPU' ? `Runs entirely on the graphics card, the fastest way. ${x.inRam < 0.05 ? 'Your normal memory stays free.' : rest}` : rest;
}
const pace = tps => (tps >= 15 ? 'faster than most people read' : tps >= 6 ? 'about as fast as you read' : 'slower than you read');
function detail(x) {
  const card = cardOf(pick.gpu), box = el('div', 'detail'), bars = el('div', 'bars'), facts = el('dl');
  bars.append(el('p', 'room', room(x, card)));
  if (card) bars.append(bar(`the ${chipName(pick.gpu)}’s ${card.vram} GB of memory`, x.card));
  if (!card || x.inRam >= 0.05) bars.append(bar(`your ${pick.ram} GB of ${card || pick.gpu === 'none' ? 'RAM' : 'shared memory'}`, x.ram));
  const rows = [
    ['Speed', `About ${x.speed} tokens a second, ${pace(Math.round(x.b.tps * 10) / 10)}`],
    ['Good for', x.m.uses.join(', ')],
    ['Download', `${x.b.name}, ${gb(x.b.size)}${x.b.ssd ? '. Part of it stays on your drive, so it takes less memory than its size' : ''}`],
  ];
  for (const [k, v] of rows) { const d = el('div'); d.append(el('dt', '', k), el('dd', '', v)); facts.append(d); }
  const more = el('div'), a = el('a', '', `Speed on other PCs, and every version`); a.href = modelPath(x.m);
  more.append(el('dt', '', 'More'), el('dd')); more.lastChild.append(a); facts.append(more);
  box.append(bars, facts);
  return box;
}
/** Opens the details under the picked row, without the row moving away from the pointer. */
function drawModel(keep) {
  const rows = [...document.querySelectorAll('#list label')], row = rows[pick.model], top = keep && row.getBoundingClientRect().top;
  document.querySelector('.detail')?.remove();
  if (!row) return;
  row.after(detail(pc.models[pick.model]));
  if (keep) scrollBy({ top: row.getBoundingClientRect().top - top, behavior: 'instant' });
}

// ---- the choices ------------------------------------------------------------
function option(group, value, label, checked, onPick) {
  const l = el('label'), i = el('input');
  Object.assign(i, { type: 'radio', name: group, value, checked });
  i.addEventListener('change', () => onPick(value));
  l.append(i, label);
  return l;
}
function drawList() {
  $('#count').textContent = `${pc.fits} of ${SPEC.models.length} current models fit.${pc.models.length ? ` These ${pc.models.length} suit it best. Pick one to see more.` : ''}`;
  $('#list').replaceChildren(...pc.models.map((x, i) => {
    const text = el('span', 'row'), name = el('span', 'model-name', clean(modelName(x.m)));
    name.append(el('small', '', labName(x.m.lab)));
    text.append(name, el('span', 'num', gb(x.b.need)), el('span', 'num speed', x.speed), el('span', 'fit', x.m.fit));
    return option('model', i, text, i === pick.model, v => { pick.model = +v; drawModel(true); });
  }));
}
function drawPc() {
  pick.model = 0;
  pc = solve(pick.ram, pick.gpu);
  $(`#ram [value="${pick.ram}"]`).checked = true;
  $('#gpu').value = pick.gpu;
  $('#mine').hidden = pick.ram === mine.ram && pick.gpu === mine.gpu;
  const place = rank(buildPc(pick.ram, pick.gpu));
  $('#rank-title').textContent = headline(place);
  $('#line').innerHTML = pcLine(place);
  $('#words').innerHTML = pcWords(place, cardName(pick.gpu));
  drawList(); drawModel();
}
$('#ram .options').append(...RAM.map(n => option('ram', n, `${n} GB`, false, v => { pick.ram = v; drawPc(); })));
for (const [group, keys] of listChips()) {
  const g = el('optgroup'); g.label = group;
  g.append(...keys.map(k => { const o = el('option', '', cardOf(k) ? `${chipName(k)}, ${cardOf(k).vram} GB` : `Apple ${chipName(k)}`); o.value = k; return o; }));
  $('#gpu').append(g);
}
$('#gpu').addEventListener('change', e => { pick.gpu = e.target.value; drawPc(); });
$('#mine').addEventListener('click', () => { Object.assign(pick, mine); drawPc(); $('#gpu').focus(); });
$('#seen').textContent = seen.says;
if (seen.phone) $('#try').textContent = 'Try a PC like yours';
drawPc();

// ---- the visitor's own system stands out in the install boxes
const os = seen.phone ? null : /Windows/.test(navigator.userAgent) ? 'windows' : /Macintosh/.test(navigator.userAgent) ? 'mac' : /Linux|X11/.test(navigator.userAgent) ? 'linux' : null;
if (os) $(`#${os}`).classList.add('yours');
