// Builds docs/page.js: the page's code, the tool's own maths, the model list and the
// terminal view. Run again after any of them changes:  npm run page
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import { PassThrough } from 'node:stream';
import { build } from 'esbuild';
import { createElement as h } from 'react';
import { render } from 'ink';
import { App } from '../src/tui.js';
import { analyse } from '../src/estimate.js';
import { override } from '../src/hardware.js';
import { setFineLogos } from '../src/render.js';

const { models, fetched } = JSON.parse(fs.readFileSync(new URL('../data/snapshot.json', import.meta.url), 'utf8'));
const base = { os: 'Windows 11', platform: 'win32', cpu: { name: 'AMD Ryzen 5 7600', cores: 6, threads: 12 }, ram: { total: 34.36, free: 22, bandwidth: 83.2, type: 'DDR5-5200' }, gpus: [], integrated: [], unified: false, diskFree: 400, measured: null };

// ---- the real interactive view, as text
setFineLogos(true);
const CLASS = { 30: 'k', 90: 'd', 91: 'r', 92: 'g', 93: 'y', 96: 'c', 97: 'w' };
function toHtml(s) {
  let color = '', back = '', inverse = false, bold = false, out = '';
  for (const part of s.split(/(\x1b\[[0-9;]*m)/)) {
    const code = part.match(/^\x1b\[([0-9;]*)m$/);
    if (!code) {
      if (!part) continue;
      const cls = [color.startsWith('rgb') ? '' : color, inverse ? 'i' : '', bold ? 'b' : '', back].filter(Boolean).join(' '), style = color.startsWith('rgb') ? ` style="color:${color}"` : '';
      const text = part.replace(/&/g, '&amp;').replace(/</g, '&lt;');
      out += cls || style ? `<span${cls ? ` class="${cls}"` : ''}${style}>${text}</span>` : text;
      continue;
    }
    const n = code[1].split(';').map(Number);
    if (n[0] === 38) color = `rgb(${n.slice(2)})`; else if (n[0] === 39) color = '';
    else if (n[0] === 48) back = 'sel'; else if (n[0] === 106) back = 'cb'; else if (n[0] === 49) back = '';
    else if (n[0] === 7) inverse = true; else if (n[0] === 27) inverse = false;
    else if (n[0] === 1) bold = true; else if (n[0] === 22) bold = false;
    else if (!n[0]) { color = back = ''; inverse = bold = false; }
    else if (CLASS[n[0]]) color = CLASS[n[0]];
  }
  return out;
}
const card = override(base, { ram: 32, gpu: 'RTX 4060' }), hw = { ...card, simulated: false, ram: { ...card.ram, free: 27 } }, all = analyse(hw, models, 8192);
async function screen(columns, rows, keys) {
  const stdout = Object.assign(new EventEmitter(), { columns, rows, isTTY: true, last: '', write(s, ...a) { if (s.length > 300) this.last = s; a.find(x => typeof x === 'function')?.(); return true; } });
  const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode() { return this; }, ref() {}, unref() {} });
  const app = render(h(App, { hw, models: all, ctx: 8192, openPage: async () => true }), { stdout, stdin, debug: true, interactive: true, patchConsole: false });
  await new Promise(done => { setTimeout(done, 300); });
  for (const k of keys) { stdin.write(k); await new Promise(done => { setTimeout(done, 120); }); }
  app.unmount();
  return toHtml(stdout.last);
}
const wide = await screen(140, 34, []), narrow = await screen(40, 30, ['\r']);

const keep = ({ id, name, lab, params, active, arch, context, created, downloads, uses, license, loop, vision, quants }) => ({ id, name, lab, params, active, arch, context, created, downloads, uses, license, loop, vision, quants: quants.map(({ files, ...q }) => q) });
const data = JSON.stringify({ fetched, models: models.map(keep), wide, narrow });
const result = await build({
  entryPoints: ['page/app.js'], outfile: 'docs/page.js', absWorkingDir: fileURLToPath(new URL('..', import.meta.url)), bundle: true, format: 'iife', target: 'es2022', minify: true, metafile: true, charset: 'utf8',
  plugins: [{ name: 'page', setup(b) {
    b.onResolve({ filter: /^(spec:data|node:fs)$/ }, a => ({ path: a.path, namespace: 'page' }));
    b.onLoad({ filter: /^spec:data$/, namespace: 'page' }, () => ({ contents: data, loader: 'json' }));
    b.onLoad({ filter: /^node:fs$/, namespace: 'page' }, () => ({ contents: 'export default { readFileSync: () => "{}" }' }));   // only the terminal logos are read from disk
  } }],
  define: { 'import.meta.url': '"https://localhost/"' },
});
console.log(`docs/page.js: ${Math.round(Object.values(result.metafile.outputs)[0].bytes / 1024)} KB, ${models.length} models, list from ${fetched.slice(0, 10)}`);
process.exit();
