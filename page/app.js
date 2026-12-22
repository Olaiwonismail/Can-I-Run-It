// The web page. It runs the tool's own maths on whatever PC is picked.
import SPEC from 'spec:data';
import { analyse, budgets } from '../src/estimate.js';
import { chipName, listChips, lookupApple, lookupGpu } from '../src/gpus.js';
import { rate, recommend } from '../src/recommend.js';
import { clean, gb, labName, speed } from '../src/render.js';
import { readBrowser } from './browser.js';

const GIB = 1.073741824, RAM = [8, 16, 24, 32, 48, 64, 96, 128];
const $ = s => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

$('.screen.wide').innerHTML = SPEC.wide;
$('.screen.narrow').innerHTML = SPEC.narrow;
$('#date').textContent = new Date(SPEC.fetched).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

// ---- the PC -----------------------------------------------------------------
const cardOf = gpu => (gpu === 'none' || lookupApple(gpu) ? null : lookupGpu(gpu));
/** A page can't see memory speed, so it counts on ordinary DDR5. Apple chips have a known one. */
function build(ram, gpu) {
  const apple = gpu !== 'none' && lookupApple(gpu), card = cardOf(gpu);
  return { simulated: true, platform: apple ? 'darwin' : 'win32', cpu: { name: '' }, unified: !!apple, integrated: [], measured: null, diskFree: null,
    ram: { total: ram * GIB, free: null, bandwidth: apple ? apple.bandwidth : 83.2, bench: apple ? apple.bench : null },
    gpus: card ? [{ name: chipName(gpu), vram: card.vram * GIB, bandwidth: card.bandwidth, bench: card.bench }] : [] };
}
function solve(ram, gpu) {
  const hw = build(ram, gpu), all = rate(hw, analyse(hw, SPEC.models, 8192)), room = budgets(hw), vram = hw.gpus[0]?.vram || 0;
  return {
    fits: all.filter(m => m.best.fits).length,
    keep: { ram: 1 - room.ram / hw.ram.total, card: vram ? 1 - room.vram / vram : 0 },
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
const pick = { ...mine, model: 0 };
let pc;

// ---- the memory boards ------------------------------------------------------
/** Its chips fill up from the left, and what the system needs is taken from the right. */
function board(id, title, size, chips) {
  const b = el('div', `board ${id}`), row = el('div', 'chips');
  b.append(el('p', 'title', title), row);
  for (let i = 0; i < chips; i++) {
    const c = el('div', 'chip'), body = el('div', 'body');
    body.append(el('i', 'keep'), el('i', 'model'));
    c.append(body, el('span', 'mark', `${+((size / chips) * (i + 1)).toFixed(1)} GB`));
    c.style.setProperty('--i', i);
    row.append(c);
  }
  b.insertAdjacentHTML('beforeend', `<div class="pins">${[1, 2].map(n => `<svg height="14"><defs><pattern id="pins-${id}${n}" width="10" height="14" patternUnits="userSpaceOnUse"><rect width="6" height="14" rx="1"/></pattern></defs><rect width="100%" height="14" fill="url(#pins-${id}${n})"/></svg>`).join('')}</div>`);
  return b;
}
const part = (share, i, n) => Math.max(0, Math.min(1, share * n - i));
function fill(id, used, keep) {
  const chips = [...document.querySelectorAll(`.${id} .chip`)];
  chips.forEach((c, i) => {
    c.style.setProperty('--model', part(used, i, chips.length));
    c.style.setProperty('--keep', part(keep, chips.length - 1 - i, chips.length));
  });
}
function drawBoards() {
  const card = cardOf(pick.gpu), name = chipName(pick.gpu);
  const ram = board('ram', card || pick.gpu === 'none' ? `Memory, ${pick.ram} GB` : `Apple ${name}, ${pick.ram} GB shared memory`, pick.ram, 8);
  $('#boards').replaceChildren(...(card ? [board('card', `${name}, ${card.vram} GB`, card.vram, 4), ram] : [ram]));
  $('#boards').classList.toggle('two', !!card);
}
function drawModel() {
  const x = pc.models[pick.model], card = cardOf(pick.gpu);
  if (!x) { $('#says').textContent = 'None of the current models fit this PC.'; return; }
  fill('ram', x.ram, pc.keep.ram);
  if (card) fill('card', x.card, pc.keep.card);
  const where = !card ? `takes ${gb(x.b.need)} of your ${pick.ram} GB`
    : x.inRam < 0.05 ? `fits on the graphics card and takes ${gb(x.onCard)} of its ${card.vram} GB`
    : `is split: ${gb(x.onCard)} on the graphics card and ${gb(x.inRam)} in memory`;
  $('#says').replaceChildren(el('strong', '', clean(x.m.name)), ` ${where}. It writes about ${x.speed} tokens a second. The file to get is ${x.b.name}, ${gb(x.b.size)}${x.b.ssd ? ', and the part that isn’t loaded is read from your drive' : ''}.`);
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
  $('#count').textContent = `${pc.fits} of ${SPEC.models.length} current models fit.${pc.models.length ? ` These ${pc.models.length} suit it best.` : ''}`;
  $('#list').replaceChildren(...pc.models.map((x, i) => {
    const text = el('span', 'row'), name = el('span', 'model-name', clean(x.m.name).replace(/^NVIDIA-/, ''));
    name.append(el('small', '', labName(x.m.lab)));
    text.append(name, el('span', 'num', gb(x.b.need)), el('span', 'num speed', x.speed), el('span', 'fit', x.m.fit));
    return option('model', i, text, i === pick.model, v => { pick.model = v; drawModel(); });
  }));
}
function drawPc() {
  pick.model = 0;
  pc = solve(pick.ram, pick.gpu);
  $(`#ram [value="${pick.ram}"]`).checked = true;
  $('#gpu').value = pick.gpu;
  $('#mine').hidden = pick.ram === mine.ram && pick.gpu === mine.gpu;
  drawBoards(); drawList(); drawModel();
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

for (const b of document.querySelectorAll('[data-copy]')) b.addEventListener('click', async () => {
  let done = 'Copied';
  try { await navigator.clipboard.writeText(b.dataset.copy); } catch {
    getSelection().selectAllChildren(b.previousElementSibling);       // no clipboard access: select it instead
    done = 'Selected';
  }
  b.textContent = done;
  $('#copied').textContent = done === 'Copied' ? 'Command copied' : 'Command selected, press Ctrl+C or Command+C to copy it';
  setTimeout(() => { b.textContent = 'Copy'; $('#copied').textContent = ''; }, 2000);
});
