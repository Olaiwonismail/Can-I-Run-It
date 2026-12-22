import fs from 'node:fs';
const LOGOS = JSON.parse(fs.readFileSync(new URL('./logos.json', import.meta.url), 'utf8'));

const LABS = {
  Qwen: ['qwen', 'Alibaba Qwen'], 'meta-models': ['meta', 'Meta'], 'meta-llama': ['meta', 'Meta'], google: ['google', 'Google'],
  mistralai: ['mistral', 'Mistral AI'], 'deepseek-ai': ['deepseek', 'DeepSeek'], microsoft: ['microsoft', 'Microsoft'],
  openai: ['openai', 'OpenAI'], 'zai-org': ['zai', 'Z.ai'], moonshotai: ['moonshot', 'Moonshot AI'], MiniMaxAI: ['minimax', 'MiniMax'],
  nvidia: ['nvidia', 'NVIDIA'], 'ibm-granite': ['ibm', 'IBM'], allenai: ['ai2', 'Ai2'], CohereLabs: ['cohere', 'Cohere'],
  LiquidAI: ['liquid', 'Liquid AI'], RecursiveSI: ['recursive', 'Recursive'], poolside: ['poolside', 'Poolside'],
  reflection: ['reflection', 'Reflection'], 'stepfun-ai': ['stepfun', 'StepFun'], baidu: ['baidu', 'Baidu'],
  thinkingmachines: ['letter:T', 'Thinking Machines'], 'ornith-ai': ['letter:O', 'Ornith'], tencent: ['letter:T', 'Tencent'], XiaomiMiMo: ['letter:M', 'Xiaomi MiMo'],
};
export const labName = lab => LABS[lab]?.[1] || lab;
export const logoFor = lab => LOGOS[LABS[lab]?.[0]] || LOGOS['letter:' + (lab.match(/[a-z]/i)?.[0] || 'A').toUpperCase()];

// ---- colour ---------------------------------------------------------------
let depth = 0;
export function setColor(flag, stream = process.stdout) {
  if (flag === false || process.env.NO_COLOR) depth = 0;
  else if (stream.isTTY || flag === true || process.env.FORCE_COLOR) {
    depth = Math.max(stream.getColorDepth?.() ?? 0, flag === true || process.env.FORCE_COLOR ? 24 : 0);
  } else depth = 0;
}
const wrap = (open, s) => (depth > 1 && s ? `\x1b[${open}m${s}\x1b[0m` : s);
export const bold = s => wrap('1', s), dim = s => wrap('90', s);
export const green = s => wrap('92', s), cyan = s => wrap('96', s), yellow = s => wrap('93', s), red = s => wrap('91', s);
export function hex(color, s) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
  if (depth >= 24) return wrap(`38;2;${r};${g};${b}`, s);
  if (depth >= 8) return wrap(`38;5;${16 + 36 * Math.round(r / 51) + 6 * Math.round(g / 51) + Math.round(b / 51)}`, s);
  return s;
}

// ---- text helpers ---------------------------------------------------------
const plain = s => s.replace(/\x1b\[[0-9;]*m/g, '');
export const padEnd = (s, n) => s + ' '.repeat(Math.max(0, n - plain(s).length));
const padStart = (s, n) => ' '.repeat(Math.max(0, n - plain(s).length)) + s;
/** Model names come from the internet: keep control codes out of the terminal. */
export const clean = s => String(s).replace(/[^\x20-\x7e]/g, '');
const cut = (s, n) => (s.length > n ? s.slice(0, n - 2) + '..' : s);
export const termWidth = () => Math.max(60, Math.min(process.stdout.columns || 110, 130));
export const rule = (title, w = termWidth()) => bold(cyan(`== ${title} `)) + dim('='.repeat(Math.max(0, Math.min(w, 110) - title.length - 4)));

export const gb = n => (n >= 100 ? `${Math.round(n)} GB` : n >= 1 ? `${n.toFixed(1)} GB` : `${Math.round(n * 1000)} MB`);
/** RAM and VRAM the way they are printed on the box (32 GB, not 34.4). */
export const mem = n => { const g = n / 1.073741824; return `${Math.abs(g - Math.round(g)) < 0.35 || g >= 16 ? Math.round(g) : g.toFixed(1)} GB`; };
export const params = n => (n >= 1000 ? `${(n / 1000).toFixed(1)}T` : n >= 10 ? `${Math.round(n)}B` : n >= 1 ? `${+n.toFixed(1)}B` : `${Math.round(n * 1000)}M`);
export const ctxText = n => (n >= 1e6 ? `${Math.floor(n / 1e6)}M` : `${Math.round(n / (n % 1024 ? 1000 : 1024))}K`);
export const count = n => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n));
export const speed = t => (t >= 10 ? `~${Math.round(t)}` : t >= 1 ? `~${t.toFixed(1)}` : '<1');
export const paint = { FAST: green, SMOOTH: green, OKAY: cyan, SLOW: yellow, CRAWL: red, NO: red };

export function bar(used, total, width = 24) {
  const n = Math.max(0, Math.min(width, Math.round((used / total) * width)));
  const col = used / total > 0.9 ? red : used / total > 0.7 ? yellow : green;
  return `[${col('#'.repeat(n))}${dim('-'.repeat(width - n))}]`;
}

// ---- blocks ---------------------------------------------------------------
export function logoLines(lab) {
  const l = logoFor(lab);
  if (!l.cells) return l.art.map(r => hex(l.color, r));
  return l.art.map((row, y) => {
    let out = '', i = 0;
    while (i < row.length) {                       // group runs that share a colour
      const c = l.cells[y][i] ?? ' '; let j = i;
      while (j < row.length && (l.cells[y][j] ?? ' ') === c) j++;
      out += c === ' ' ? row.slice(i, j) : hex(l.palette[c.charCodeAt(0) - 97], row.slice(i, j));
      i = j;
    }
    return out;
  });
}

/** Logo on the left, text on the right, both centred vertically. */
export function beside(left, right, gap = 3) {
  const w = Math.max(28, ...left.map(l => plain(l).length)), h = Math.max(left.length, right.length);
  const lo = Math.floor((h - left.length) / 2), ro = Math.floor((h - right.length) / 2);
  return Array.from({ length: h }, (_, i) => ('  ' + padEnd(left[i - lo] ?? '', w + gap) + (right[i - ro] ?? '')).trimEnd());
}

export function table(cols, rows) {
  const width = termWidth();
  let use = cols.filter(c => !c.min || width >= c.min);
  const w = use.map(c => Math.min(c.max || 99, Math.max(c.head.length, ...rows.map(r => plain(c.get(r)).length))));
  const line = (cells, f = x => x) => '  ' + cells.map((s, i) => f((use[i].right ? padStart : padEnd)(s, w[i]))).join('  ').trimEnd();
  return [line(use.map(c => c.head), dim), dim('  ' + w.map(n => '-'.repeat(n)).join('  ')),
    ...rows.map(r => line(use.map((c, i) => { const s = c.get(r); return plain(s) === s ? cut(s, w[i]) : s; })))];
}

const BANNER = String.raw`
          _ _ _   _ _                           ___
__      _(_) | | (_) |_   _ __ _   _ _ __      |__ \
\ \ /\ / / | | | | | __| | '__| | | | '_ \       / /
 \ V  V /| | | | | | |_  | |  | |_| | | | |     |_|
  \_/\_/ |_|_|_| |_|\__| |_|   \__,_|_| |_|     (_)`;
export const banner = () => BANNER.split('\n').slice(1).map((l, i) => hex(['#22d3ee', '#38bdf8', '#60a5fa', '#818cf8', '#a78bfa'][i], l)).join('\n');
