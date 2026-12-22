// Interactive view. Every line is measured and cut here, so nothing depends on
// the terminal wrapping for us, and it stays tidy down to about 30 columns.
import { createElement as h, useState, useMemo, useRef } from 'react';
import { render, Box, Text, useApp, useInput, useWindowSize } from 'ink';
import { diskOk, evalQuant, picks, VERDICTS } from './estimate.js';
import { clean, command, count, ctxText, gb, labName, logoFor, matches, mem, params, quality, speed, tag, wrapText } from './render.js';

const COLOR = { FAST: 'greenBright', SMOOTH: 'greenBright', OKAY: 'cyanBright', SLOW: 'yellowBright', CRAWL: 'redBright', NO: 'gray' };
const SORTS = [
  ['newest', (a, b) => b.created.localeCompare(a.created)],
  ['biggest', (a, b) => b.params - a.params],
  ['fastest', (a, b) => (b.best.tps || 0) - (a.best.tps || 0)],
  ['popular', (a, b) => b.downloads - a.downloads],
];
const fit = (s, n) => (n <= 0 ? '' : s.length > n ? (n > 4 ? s.slice(0, n - 2) + '..' : s.slice(0, n)) : s.padEnd(n));
const verdict = b => (b.fits ? b.verdict : 'NO');
const line = (key, spans) => h(Text, { key, wrap: 'truncate' }, ...spans.map((s, i) => h(Text, { key: i, ...s.p }, s.t)));
const span = (t, p = {}) => ({ t, p });
/** Cut a line of spans to n characters (Ink would add a non-ASCII ellipsis). */
const clip = (spans, n) => spans.flatMap(s => { const t = s.t.slice(0, Math.max(0, n)); n -= s.t.length; return t ? [{ ...s, t }] : []; });
const dim = { color: 'gray' };

/** One list row, dropping columns as space runs out. */
export function rowText(m, width) {
  const b = m.best, tps = b.fits ? speed(b.tps) : '-';
  const cells = [];
  if (width >= 62) cells.push(gb(b.need).padStart(7));
  if (width >= 44) cells.push(params(m.params).padStart(5));
  cells.push(tps.padStart(5));
  if (width >= 32) cells.push(verdict(b).padEnd(6));
  const tail = cells.join('  ');
  return { name: fit(clean(m.name), width - tail.length - 4), tail };
}
export function headText(width) {
  const cells = [];
  if (width >= 62) cells.push('NEEDS'.padStart(7));
  if (width >= 44) cells.push('SIZE'.padStart(5));
  cells.push('TOK/S');
  if (width >= 32) cells.push('RATING');
  const tail = cells.join('  ');
  return '  ' + fit('MODEL', width - tail.length - 4) + '  ' + tail;
}

function logoSpans(lab) {
  const l = logoFor(lab);
  return l.art.map((row, y) => {
    if (!l.cells) return [span(row, { color: l.color })];
    const out = [];
    for (let i = 0; i < row.length;) {
      const c = l.cells[y][i] ?? ' '; let j = i;
      while (j < row.length && (l.cells[y][j] ?? ' ') === c) j++;
      out.push(span(row.slice(i, j), c === ' ' ? {} : { color: l.palette[c.charCodeAt(0) - 97] }));
      i = j;
    }
    return out;
  });
}

/** Everything about one model as ready-made lines, `width` wide. */
export function detailLines(hw, m, ctx, width, height) {
  const b = m.best, out = [], logo = logoSpans(m.lab), lw = Math.max(...logoFor(m.lab).art.map(r => r.length));
  const beside = width - lw - 3 >= 29;                        // room for the logo next to the facts
  let w = beside ? width - lw - 3 : Math.max(12, width);
  const text = (s, p) => wrapText(s, w).forEach(t => out.push([span(t, p)]));
  const key = Math.min(10, Math.floor(w / 3));
  const fact = (k, v) => wrapText(v, w - key - 1).forEach((t, i) => out.push([span(fit(i ? '' : k, key) + ' ', dim), span(t)]));
  text(clean(m.name), { bold: true });
  text(`${clean(labName(m.lab))}, ${m.created}`, dim);
  out.push([]);
  if (b.fits) text(`${b.verdict}  ${speed(b.tps)} tokens/s, ${VERDICTS.find(v => v.id === b.verdict).note}`, { color: COLOR[b.verdict], bold: true });
  else text(`TOO BIG by ${gb(Math.max(0, b.short))}`, { color: 'redBright', bold: true });
  out.push([]);
  fact('Memory', gb(b.need));
  fact('Download', `${gb(b.size)} (${b.name}, ${quality(b.bits)} quality)`);
  if (b.fits) fact('Runs on', b.where === 'GPU+CPU' ? `GPU ${Math.round(b.gpuShare * 100)}%, rest on CPU` : b.where);
  fact('Size', `${params(m.params)}${m.active < m.params ? `, ${params(m.active)} used per token` : ''}`);
  fact('Context', `${ctxText(m.context)} max`);
  if (m.vision) fact('Images', 'yes');
  fact('License', clean(m.license));
  fact('Popular', `${count(m.downloads)} downloads/month`);
  if (beside) {
    while (out.length < logo.length) out.push([]);
    logo.forEach((l, i) => { const used = out[i].reduce((n, x) => n + x.t.length, 0); out[i] = [...out[i], span(' '.repeat(w + 3 - used)), ...l]; });
    w = width;
  }
  const warn = s => text(`! ${s}`, { color: 'yellowBright' });
  if (b.fits && b.tight) warn(`needs more RAM than the ${mem(hw.ram.free)} free now, close some apps`);
  if (!diskOk(hw, b)) warn(`needs more disk than the ${gb(hw.diskFree)} you have free`);
  if (b.fits && b.ssd) warn('keeps a lookup table on your SSD');
  if (b.fits) { out.push([]); text('Run it (printed when you quit):', dim); text(command(m, b), { color: 'cyanBright' }); }
  out.push([]);
  out.push([span(fit('VERSION', w - 18) + ' ' + 'DOWNLOAD'.padStart(9) + '  ' + 'TOK/S'.padStart(6), dim)]);
  for (const q of m.quants) {
    const r = evalQuant(hw, m, q, Math.min(ctx, m.context)), pick = r.name === b.name && b.fits;
    out.push([span(fit((pick ? '> ' : '  ') + r.name, w - 18) + ' ' + gb(r.size).padStart(9) + '  ' + (r.fits ? speed(r.tps) : '-').padStart(6), { color: r.fits ? COLOR[r.verdict] : 'gray', bold: pick })]);
  }
  // Otherwise it goes on top if the facts still fit below it, or at the very end.
  const facts = out.findIndex(l => l[0]?.t.startsWith('VERSION'));
  if (!beside && lw <= w) { if (logo.length + 1 + facts <= height) out.unshift(...logo, []); else out.push([], ...logo); }
  return out;
}

export function App({ hw, models, ctx, initialQuery = '', initialOpen = false, size }) {
  const win = useWindowSize(), { exit } = useApp();
  const cols = Math.max(20, size?.columns ?? win.columns ?? 80), rows = Math.max(8, (size?.rows ?? win.rows ?? 24) - 1);
  const [tab, setTab] = useState(initialQuery ? 2 : 1);
  const [sort, setSort] = useState(0);
  const [query, setQuery] = useState(initialQuery);
  const [typing, setTyping] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [open, setOpen] = useState(initialOpen);
  const [scroll, setScroll] = useState(0);
  const opened = useRef(null);

  const best = useMemo(() => picks(hw, models), [hw, models]);
  const views = [best.map(p => p.model), models.filter(m => m.best.fits), models];
  const list = useMemo(() => {
    const l = views[tab].filter(m => matches(m, query));
    return tab === 0 ? l : [...l].sort((a, b) => (b.best.fits - a.best.fits) || SORTS[sort][1](a, b));
  }, [tab, sort, query, models]);
  const at = Math.min(cursor, Math.max(0, list.length - 1)), current = list[at];

  const wide = cols >= 96 && rows >= 14;
  const listW = wide ? Math.max(46, Math.min(70, Math.floor(cols * 0.44))) : cols;
  const inner = wide ? listW - 1 : listW;
  const paneW = wide ? cols - listW - 3 : cols;
  const roomy = rows >= 14;                                   // hardware line and column headings
  const listH = Math.max(1, rows - (roomy ? 6 : 3));
  const bodyH = wide ? rows - 4 : rows - 2;
  if (current && open) opened.current = current;
  const lines = current && (wide || open) ? detailLines(hw, current, ctx, paneW, bodyH) : [];
  const maxScroll = Math.max(0, lines.length - bodyH), top = Math.min(scroll, maxScroll);

  const go = n => { const to = Math.max(0, Math.min(list.length - 1, n)); setCursor(to); setScroll(0); };
  const show = i => { setTab(i); setCursor(0); setScroll(0); };
  useInput((input, k) => {
    if (typing) {
      if (k.return || k.downArrow) setTyping(false);
      else if (k.escape) { setTyping(false); setQuery(''); }
      else if (k.backspace || k.delete) setQuery(q => q.slice(0, -1));
      else if (input && !k.ctrl && !k.meta) setQuery(q => q + clean(input));
      setCursor(0); setScroll(0);
      return;
    }
    if (input === 'q') return exit((wide && current) || opened.current);
    const reading = open && !wide;
    if (k.escape || (reading && (k.backspace || k.leftArrow))) { if (open) setOpen(false); else if (query) setQuery(''); return setScroll(0); }
    if (k.return && current) return wide ? undefined : (setScroll(0), setOpen(!open));
    if (input === '/') { setOpen(false); return setTyping(true); }
    if (input === 's' && tab !== 0) { setSort(s => (s + 1) % SORTS.length); return go(0); }
    if (k.tab) return show((tab + (k.shift ? 2 : 1)) % 3);
    if ('123'.includes(input) && input) return show(+input - 1);
    if (input === 'n') return go(at + 1);
    if (input === 'p') return go(at - 1);
    const step = k.downArrow || input === 'j' ? 1 : k.upArrow || input === 'k' ? -1 : k.pageDown || input === ' ' ? listH : k.pageUp ? -listH : 0;
    if (reading) { if (step) setScroll(Math.max(0, Math.min(maxScroll, top + step))); return; }
    if (wide && (input === ']' || input === '[')) return setScroll(Math.max(0, Math.min(maxScroll, top + (input === ']' ? 5 : -5))));
    if (step) go(at + step);
    else if (k.home || input === 'g') go(0);
    else if (k.end || input === 'G') go(list.length - 1);
  });

  const gpu = hw.gpus[0] ? `${clean(hw.gpus[0].name).replace(/^(NVIDIA|AMD) (GeForce |Radeon )?/, '')} ${mem(hw.gpus[0].vram)}` : hw.unified ? 'Apple GPU' : 'no graphics card';
  const pc = `${hw.simulated ? 'WHAT-IF: ' : ''}${mem(hw.ram.total)} RAM, ${gpu}${cols >= 60 ? `, ${clean(hw.cpu.name)}` : ''}`;
  const keys = typing ? 'type to filter   enter keep   esc clear'
    : open && !wide ? (cols >= 50 ? 'up/down scroll   n/p next/previous   esc back   q quit' : 'esc back  n/p next  q quit')
      : wide ? 'up/down move   tab view   s sort   / search   [ ] scroll details   q quit'
        : cols >= 60 ? 'up/down move   enter details   tab view   s sort   / search   q quit' : 'enter open  tab  s  /  q';
  const footer = line('keys', [span(fit(keys, cols), dim)]);

  if (open && !wide && current) {
    const more = maxScroll ? ` ${Math.round((top / maxScroll) * 100)}%` : '';
    return h(Box, { flexDirection: 'column', height: rows, width: cols },
      line('t', [span(fit(`< ${at + 1} of ${list.length}${more}`, cols), dim)]),
      h(Box, { flexDirection: 'column', height: bodyH }, ...lines.slice(top, top + bodyH).map((l, i) => line(i, l.length ? l : [span(' ')]))),
      footer);
  }

  const names = cols >= 40 ? ['Picks', 'Runs here', 'Everything'] : ['Picks', 'Runs', 'All'];
  const tabs = names.flatMap((n, i) => [span(` ${n} ${views[i].length} `, i === tab ? { inverse: true, bold: true } : dim), span(' ')]);
  const first = Math.max(0, Math.min(at - Math.floor(listH / 2), list.length - listH));
  const status = typing || query ? [span('/', { color: 'cyanBright' }), span(query + (typing ? '_' : ''), { bold: true }), span(`  ${list.length} found`, dim)]
    : tab === 0 && current ? [span(fit(best.find(p => p.model.id === current.id)?.label.toLowerCase() || '', listW), dim)]
      : [span(`sorted by ${SORTS[sort][0]}`, dim), span(list.length > listH ? `, ${at + 1} of ${list.length}` : '', dim)];

  const body = list.length ? list.slice(first, first + listH).map((m, i) => {
    const r = rowText(m, inner), on = first + i === at;
    return line(m.id, [span(`${on ? '>' : ' '} ${r.name}`, on ? { inverse: true, bold: true } : m.best.fits ? {} : dim), span('  ', on ? { inverse: true } : {}), span(r.tail, { color: COLOR[verdict(m.best)], inverse: on })]);
  }) : [line('none', [span(fit('  Nothing matches. Press esc to clear.', listW), { color: 'yellowBright' })])];

  const left = h(Box, { flexDirection: 'column', width: listW, flexShrink: 0 }, ...(roomy ? [line('h', [span(headText(inner), dim)])] : []), ...body);
  const right = wide && h(Box, { flexDirection: 'column', width: paneW + 3, height: bodyH, borderStyle: 'classic', borderColor: 'gray', borderTop: false, borderBottom: false, borderRight: false, paddingLeft: 2 },
    ...lines.slice(top, top + bodyH).map((l, i) => line(i, l.length ? l : [span(' ')])));
  return h(Box, { flexDirection: 'column', height: rows, width: cols },
    ...(roomy ? [line('pc', [span('WILLITRUN ', { bold: true, color: 'cyanBright' }), span(fit(pc, cols - 10), dim)])] : []),
    line('tabs', clip(tabs, cols)),
    ...(roomy ? [line('status', clip(status, cols))] : []),
    h(Box, { flexGrow: 1 }, left, right),
    !roomy && (typing || query) ? line('status', clip(status, cols)) : footer);
}

/** Runs until the user quits. Resolves with the model they had selected, if any. */
export async function runTui(props) {
  return render(h(App, props), { alternateScreen: true, incrementalRendering: true }).waitUntilExit();
}
