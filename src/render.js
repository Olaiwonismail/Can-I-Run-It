import fs from 'node:fs';
const LOGOS = JSON.parse(fs.readFileSync(new URL('./logos.json', import.meta.url), 'utf8'));
const FINE = JSON.parse(fs.readFileSync(new URL('./logos-fine.json', import.meta.url), 'utf8'));
const SMALL = JSON.parse(fs.readFileSync(new URL('./logos-small.json', import.meta.url), 'utf8'));

const LABS = {
  Qwen: ['qwen', 'Alibaba Qwen'], 'meta-models': ['meta', 'Meta'], 'meta-llama': ['meta', 'Meta'], google: ['google', 'Google'],
  mistralai: ['mistral', 'Mistral AI'], 'deepseek-ai': ['deepseek', 'DeepSeek'], microsoft: ['microsoft', 'Microsoft'],
  openai: ['openai', 'OpenAI'], 'zai-org': ['zai', 'Z.ai'], moonshotai: ['moonshot', 'Moonshot AI'], MiniMaxAI: ['minimax', 'MiniMax'],
  nvidia: ['nvidia', 'NVIDIA'], 'ibm-granite': ['ibm', 'IBM'], allenai: ['ai2', 'Ai2'], CohereLabs: ['cohere', 'Cohere'],
  LiquidAI: ['liquid', 'Liquid AI'], RecursiveSI: ['recursive', 'Recursive'], poolside: ['poolside', 'Poolside'],
  reflection: ['reflection', 'Reflection'], 'stepfun-ai': ['stepfun', 'StepFun'], baidu: ['baidu', 'Baidu'],
  thinkingmachines: ['letter:T', 'Thinking Machines'], 'ornith-ai': ['letter:O', 'Ornith'], tencent: ['letter:T', 'Tencent'], XiaomiMiMo: ['letter:M', 'Xiaomi MiMo'],
};
/** Labs that make models, as opposed to people who adapt them. */
export const isMaker = lab => lab in LABS;
export const labName = lab => LABS[lab]?.[1] || lab;
/** Braille packs 2x4 dots into one character: the closest a terminal gets to tiny text. */
let fine = false;
export const setFineLogos = on => { fine = on; };
/** Old Windows consoles and the bare Linux console have no braille glyphs. */
export function supportsFine(env = process.env, platform = process.platform) {
  if (platform === 'win32') return !!(env.WT_SESSION || env.TERM_PROGRAM || env.TERM || env.ConEmuANSI);
  return env.TERM !== 'linux' && env.TERM !== 'dumb' && !/^(C|POSIX)$/.test(env.LC_ALL || env.LANG || '');
}
export function logoFor(lab, small = false) {
  const set = !fine ? LOGOS : small ? SMALL : FINE, letter = 'letter:' + (lab.match(/[a-z]/i)?.[0] || 'A').toUpperCase();
  return (fine && lab === 'ornith-ai' && set.ornith) || set[LABS[lab]?.[0]] || set[letter];
}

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
export const termWidth = () => Math.max(24, Math.min(process.stdout.columns || 110, 130));
/** Word wrap; words longer than a line (URLs) are split. */
export function wrapText(s, width) {
  const out = []; let cur = '';
  for (let word of s.split(' ')) {
    if (cur && cur.length + 1 + word.length <= width) { cur += ' ' + word; continue; }
    if (cur) out.push(cur);
    while (word.length > width) { out.push(word.slice(0, width)); word = word.slice(width); }
    cur = word;
  }
  return [...out, cur];
}
/** Word wrap that ignores colour codes, with later lines indented. */
export function wrapColored(s, width, indent = 2) {
  if (plain(s).length <= width) return s;
  const lead = s.match(/^ */)[0], out = []; let cur = lead, len = lead.length, fresh = true;
  for (const word of s.slice(lead.length).split(' ')) {
    const n = plain(word).length;
    if (!fresh && len + 1 + n > width) { out.push(cur); cur = ' '.repeat(indent); len = indent; fresh = true; }
    cur += (fresh ? '' : ' ') + word; len += n + (fresh ? 0 : 1); fresh = false;
  }
  return [...out, cur].join('\n');
}
export const squash = s => s.toLowerCase().replace(/[^a-z0-9.]/g, '');
/** Either the words as one piece ("llama3.1 8b" is in "Llama-3.1-8B"), or each one starting a part of the
 *  name ("qwen coder" finds "Qwen2.5-Coder", but "mistral 7b" does not find "95B-A7B"). */
export const matches = (m, query) => {
  if ([m.name, m.id, labName(m.lab)].some(s => squash(s).includes(squash(query)))) return true;
  const parts = `${m.id} ${m.name} ${labName(m.lab)}`.toLowerCase().split(/[^a-z0-9.]+/), words = query.toLowerCase().split(/\s+/).map(squash).filter(Boolean);
  return words.length > 1 && words.every(w => parts.some(p => p.startsWith(w)));
};
export const isExactly = (m, query) => [m.name, m.id].some(s => squash(s) === squash(query));
export const quality = n => ({ 1: 'very rough', 2: 'rough', 3: 'reduced', 4: 'good', 5: 'very good', 6: 'near original', 8: 'like original', 16: 'original' }[n] || '');
export function rule(title, w = termWidth()) {
  if (title.length + 4 > w) title = cut(title.replace(/ \(.*\)$/, '').replace(' MODELS RUN ON THIS PC', ' MODELS RUN HERE'), w - 4);
  return bold(cyan(`== ${title} `)) + dim('='.repeat(Math.max(0, Math.min(w, 110) - title.length - 4)));
}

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
/** Space for a logo on the right of `width` columns. It is the same for every lab, so
 *  the layout never jumps between models. Null when the window is too narrow. */
export function logoColumn(width) {
  const text = lw => width - lw - 3, big = fine ? 28 : 31;      // widest logo in each set
  if (text(big) >= 34) return { small: false, logo: big, text: text(big) };
  if (fine && text(16) >= 24) return { small: true, logo: 16, text: text(16) };
  return null;
}
export function logoLines(lab, small) {
  const l = logoFor(lab, small);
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

/** Text on the left, logo on the right. Too narrow: just the text, with the logo after it. */
export function beside(text, lab) {
  const c = logoColumn(termWidth() - 2), w = c ? c.text : termWidth() - 2;
  const left = text.flatMap(l => wrapColored(l, w, 14).split('\n')), logo = logoLines(lab, c?.small);
  if (!c) return [...left, '', ...logo].map(l => '  ' + l);
  const wide = Math.min(w, Math.max(...left.map(l => plain(l).length)) + 6);
  return Array.from({ length: Math.max(left.length, logo.length) }, (_, i) => ('  ' + padEnd(left[i] ?? '', wide + 3) + (logo[i] ?? '')).trimEnd());
}

export function table(cols, rows) {
  const width = termWidth();
  const natural = c => Math.min(c.max || 99, Math.max(c.head.length, ...rows.map(r => plain(c.get(r)).length)));
  // Drop the least important columns until the first one keeps a readable width.
  let use = cols;
  const main = cols.find(c => !c.fixed);
  const rest = () => use.filter(c => c !== main).reduce((n, c) => n + natural(c) + 2, 2);
  while (width - rest() < Math.min(natural(main), 22) && use.some(c => c.drop)) {
    const worst = Math.max(...use.map(c => c.drop || 0));
    use = use.filter(c => c.drop !== worst);
  }
  const w = use.map(c => (c !== main ? natural(c) : Math.max(8, Math.min(natural(c), width - rest()))));
  const line = (cells, f = x => x) => '  ' + cells.map((s, i) => f((use[i].right ? padStart : padEnd)(s, w[i]))).join('  ').trimEnd();
  return [line(use.map(c => c.head), dim), dim('  ' + w.map(n => '-'.repeat(n)).join('  ')),
    ...rows.map(r => line(use.map((c, i) => { const s = c.get(r); return plain(s) === s ? cut(s, w[i]) : s; })))];
}

const BANNER = String.raw`
                             ____                            _          _
 ___   _ __     ___    ___  |___ \   _ __ ___     ___     __| |   ___  | |
/ __| | '_ \   / _ \  / __|   __) | | '_ ' _ \   / _ \   / _' |  / _ \ | |
\__ \ | |_) | |  __/ | (__   / __/  | | | | | | | (_) | | (_| | |  __/ | |
|___/ | .__/   \___|  \___| |_____| |_| |_| |_|  \___/   \__,_|  \___| |_|
      |_|`;
export const banner = () => `${termWidth() < 76 ? bold(cyan('SPEC2MODEL')) : BANNER.split('\n').slice(1).map((l, i) => hex(['#22d3ee', '#38bdf8', '#60a5fa', '#818cf8', '#a78bfa', '#a78bfa'][i], l)).join('\n')}\n${bold('Can I run it?')} ${dim('The AI models this PC can handle.')}`;
