// The web page. It runs the tool's own maths on whatever PC is picked.
import SPEC from 'spec:data';
import { analyse } from '../src/estimate.js';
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
  const hw = build(ram, gpu), all = rate(hw, analyse(hw, SPEC.models, 8192)), vram = hw.gpus[0]?.vram || 0;
  return {
    fits: all.filter(m => m.best.fits).length,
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

// ---- the picked model --------------------------------------------------------
/** One plain bar: how much of this memory the model takes. */
function bar(title, share) {
  const percent = Math.max(1, Math.min(100, Math.round(share * 100)));
  const b = el('div', 'use'), p = el('p'), track = el('div', 'track'), full = el('i');
  p.append(el('span', '', title), el('strong', '', `${percent}% used`));
  full.style.width = `${percent}%`;
  track.append(full); b.append(p, track);
  return b;
}
const pace = tps => (tps >= 15 ? 'faster than most people read' : tps >= 6 ? 'about as fast as you read' : 'slower than you read');
function detail(x) {
  const card = cardOf(pick.gpu), box = el('div', 'detail'), bars = el('div', 'bars'), facts = el('dl');
  if (card) bars.append(bar(`${chipName(pick.gpu)}, ${card.vram} GB`, x.card));
  if (!card || x.inRam >= 0.05) bars.append(bar(`${card || pick.gpu === 'none' ? 'Memory' : 'Shared memory'}, ${pick.ram} GB`, x.ram));
  const rows = [
    ['Speed', `About ${x.speed} tokens a second, ${pace(Math.round(x.b.tps * 10) / 10)}`],
    ['Download', `${x.b.name}, ${gb(x.b.size)}${x.b.ssd ? '. Part of it stays on your drive, so it takes less memory than its size' : ''}`],
    card && x.inRam >= 0.05 && ['Note', 'Too big for the graphics card alone, so the rest sits in slower memory'],
  ].filter(Boolean);
  for (const [k, v] of rows) { const d = el('div'); d.append(el('dt', '', k), el('dd', '', v)); facts.append(d); }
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
    const text = el('span', 'row'), name = el('span', 'model-name', clean(x.m.name).replace(/^NVIDIA-/, ''));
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

// ---- copying the commands -----------------------------------------------------
const os = seen.phone ? null : /Windows/.test(navigator.userAgent) ? 'windows' : /Macintosh/.test(navigator.userAgent) ? 'mac' : /Linux|X11/.test(navigator.userAgent) ? 'linux' : null;
if (os) $(`#${os}`).classList.add('yours');

async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    const t = el('textarea'); t.value = text; t.className = 'hidden';                // older browsers, or no permission
    document.body.append(t); t.select();
    const ok = document.execCommand('copy'); t.remove(); return ok;
  }
}
for (const b of document.querySelectorAll('[data-copy]')) b.addEventListener('click', async () => {
  const ok = await copy(b.dataset.copy), tag = b.querySelector('.tag');
  b.focus();
  tag.textContent = ok ? 'Copied' : 'Not copied';
  $('#copied').textContent = ok ? 'Command copied' : 'The browser blocked copying. Type the command instead.';
  setTimeout(() => { tag.textContent = 'Copy'; $('#copied').textContent = ''; }, 2000);
});
