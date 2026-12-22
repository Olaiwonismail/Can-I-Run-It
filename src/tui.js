// Interactive view. Every line is measured and cut here, so nothing depends on
// the terminal wrapping for us, and it stays tidy down to about 30 columns.
import { createElement as h, useState, useMemo, useEffect, useRef } from 'react';
import { render, Box, Text, useApp, useInput, useWindowSize } from 'ink';
import { analyse, evalQuant } from './estimate.js';
import { fallback, measureSpeed, saveMeasured } from './measure.js';
import { applyFilters, describe, FILTERS, fitOf, licenseName, nowOf, profile, rate, recommend, starNote, why } from './recommend.js';
import { openUrl, pageUrl } from './open.js';
import { clean, gb, labName, logoColumn, logoFor, matches, mem, speed, wrapText } from './render.js';

const COLOR = { Excellent: 'greenBright', Good: 'cyanBright', Limited: 'yellowBright', 'Too big': 'gray' };
const SORTS = [
  ['newest', (a, b) => b.created.localeCompare(a.created)],
  ['biggest', (a, b) => b.params - a.params],
  ['fastest', (a, b) => (b.best.tps || 0) - (a.best.tps || 0)],
  ['popular', (a, b) => b.downloads - a.downloads],
];
const fit = (s, n) => (n <= 0 ? '' : s.length > n ? (n > 4 ? s.slice(0, n - 2) + '..' : s.slice(0, n)) : s.padEnd(n));
const line = (key, spans) => h(Text, { key, wrap: 'truncate' }, ...spans.map((s, i) => h(Text, { key: i, ...s.p }, s.t)));
const span = (t, p = {}) => ({ t, p });
/** Cut a line of spans to n characters (Ink would add a non-ASCII ellipsis). */
const clip = (spans, n) => spans.flatMap(s => { const t = s.t.slice(0, Math.max(0, n)); n -= s.t.length; return t ? [{ ...s, t }] : []; });
const dim = { color: 'gray' };

/** The key hints: each key is a highlighted button. Never cut, only left out. */
export function keyBar(keys, width) {
  let use = keys;
  const size = () => use.reduce((n, [k, l]) => n + k.length + l.length + 5, -2);
  while (use.length > 1 && size() > width) { const least = Math.min(...use.map(k => k[2])); use = use.filter(k => k[2] !== least); }
  return clip(use.flatMap(([k, l], i) => [span(` ${k} `, { color: '#000000', backgroundColor: 'cyanBright' }), span(` ${l}${i < use.length - 1 ? '  ' : ''}`, { color: 'whiteBright' })]), width);
}

/** List columns for a width: speed goes first when space runs out, then use. */
const columns = w => [
  ...(w >= 52 ? [['TOK/S', 5, m => (m.best.fits ? speed(m.best.tps) : '-').padStart(5)]] : []),
  ...(w >= 28 ? [['FIT', 11, m => m.fit + (m.low ? ' *' : '')]] : []),
  ...(w >= 44 ? [['USE', 9, m => m.uses[0]]] : []),
  ...(w >= 72 ? [['LICENSE', 13, m => licenseName(m.license)]] : []),
];
const tailOf = (w, get) => columns(w).map(c => fit(get(c), c[1])).join('  ');
export function rowText(m, width, n) {
  const tail = tailOf(width, c => c[2](m)), lead = n ? `${String(n).padStart(2)} ` : '';
  return { name: lead + fit(clean(m.name).replace(/^NVIDIA-(?=.)/, ''), width - tail.length - 4 - lead.length), tail };
}
export function headText(width, numbered) {
  const tail = tailOf(width, c => c[0]);
  return '  ' + fit(`${numbered ? ' # ' : ''}MODEL`, width - tail.length - 4) + '  ' + tail;
}

function logoSpans(lab, small) {
  const l = logoFor(lab, small);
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
export function detailLines(hw, m, ctx, width) {
  const b = m.best, out = [], side = logoColumn(width), logo = logoSpans(m.lab, side?.small);
  let w = side ? side.text : Math.max(12, width);
  const text = (s, p) => wrapText(s, w).forEach(t => out.push([span(t, p)]));
  const narrow = w < 34;                                      // shorter labels instead of cut ones
  const fact = ([long, short, v, tone]) => { const key = narrow ? 9 : 13; wrapText(clean(v), w - key - 1).forEach((t, i) => out.push([span(fit(i ? '' : narrow ? short : long, key) + ' ', dim), span(t, tone ? { color: COLOR[tone], bold: true } : {})])); };
  const about = describe(hw, m);
  text(clean(m.name), { bold: true });
  text(`by ${clean(labName(m.lab))}, ${m.created}`, dim);
  out.push([]);
  about.main.forEach(fact);
  if (side) {
    while (out.length < logo.length) out.push([]);
    logo.forEach((l, i) => { const used = out[i].reduce((n, x) => n + x.t.length, 0); out[i] = [...out[i], span(' '.repeat(w + 3 - used)), ...l]; });
    w = width;
  }
  out.push([]);
  text('Context length:', dim);
  about.context.forEach(fact);
  out.push([]);
  text(b.fits ? 'Why this fit:' : 'Why it will not run:', dim);
  why(hw, m).forEach(t => text(t));
  if (about.running.length) { out.push([]); text('While it runs:', dim); about.running.forEach(t => text(t)); }
  if (pageUrl(m)) { out.push([]); text('Page:', dim); text(pageUrl(m), { underline: true }); }
  out.push([]);
  about.more.forEach(fact);
  out.push([]);
  out.push([span(fit('VERSION', w - 18) + ' ' + 'FILE SIZE'.padStart(9) + '  ' + 'TOK/S'.padStart(6), dim)]);
  for (const q of m.quants) {
    const r = evalQuant(hw, m, q, Math.min(ctx, m.context)), pick = r.name === b.name && b.fits;
    out.push([span(fit((pick ? '> ' : '  ') + r.name, w - 18) + ' ' + gb(r.size).padStart(9) + '  ' + (r.fits ? speed(r.tps) : '-').padStart(6), { color: r.fits ? COLOR[fitOf(hw, r)] : 'gray', bold: pick })]);
  }
  if (!side) out.push([], ...logo.map(l => clip(l, w)));       // too narrow for two columns
  return out;
}

/** Title of one side. The active one differs in shape as well as colour, so it
 *  still reads without colour: "> MODELS ====" against "  DETAILS ----". */
function sideTitle(key, name, on, width, note = '') {
  const rest = Math.max(0, width - name.length - 5 - (note ? note.length + 1 : 0));
  return line(key, clip([span(`${on ? '>' : ' '} ${name} `, on ? { color: '#000000', backgroundColor: 'cyanBright' } : dim), span(' ' + (on ? '=' : '-').repeat(rest) + (note ? ` ${note}` : ''), on ? { color: 'cyanBright' } : dim)], width));
}

export function App({ saved = '', initialNotice, hw: pcInfo, models: raw, ctx, initialQuery = '', initialOpen = false, initialFilters = {}, size, openPage = openUrl, measure = measureSpeed, keep = saveMeasured }) {
  const win = useWindowSize(), { exit } = useApp();
  const cols = Math.max(20, size?.columns ?? win.columns ?? 80), rows = Math.max(8, (size?.rows ?? win.rows ?? 24) - 1);
  const [tab, setTab] = useState(initialQuery ? 1 : 0);
  const [sort, setSort] = useState(0);
  const [query, setQuery] = useState(initialQuery);
  const [filters, setFilters] = useState(initialFilters);
  const [mode, setMode] = useState('list');                   // list, typing or filters
  const [filterRow, setFilterRow] = useState(0);
  const [cursor, setCursor] = useState(0);
  const [open, setOpen] = useState(initialOpen);
  const [scroll, setScroll] = useState(0);
  const [inDetails, setInDetails] = useState(false);          // wide view: which side the arrows control
  const [notice, setNotice] = useState(initialNotice ? { text: initialNotice, bad: true } : null);
  const [measured, setMeasured] = useState(pcInfo.measured);
  const [task, setTask] = useState(null);                     // text while a speed test runs
  const abort = useRef(null), selected = useRef(null);
  const hw = useMemo(() => ({ ...pcInfo, measured }), [pcInfo, measured]);
  useEffect(() => { if (!notice) return; const t = setTimeout(() => setNotice(null), notice.bad ? 10000 : 5000); return () => clearTimeout(t); }, [notice]);

  const models = useMemo(() => rate(hw, analyse(hw, raw, ctx)).map(m => ({ ...m, low: nowOf(hw, m.best).short })), [hw, raw, ctx]);
  const views = useMemo(() => [recommend(models, filters), applyFilters(models, filters).filter(m => matches(m, query))
    .sort((a, b) => (b.best.fits - a.best.fits) || SORTS[sort][1](a, b))], [models, filters, query, sort]);
  const list = views[tab];
  const at = Math.min(cursor, Math.max(0, list.length - 1)), current = list[at];
  const active = FILTERS.filter(f => filters[f.key] && filters[f.key] !== 'Any').map(f => (f.key === 'license' ? `${filters[f.key]} license` : filters[f.key]));

  const wide = cols >= 98 && rows >= 14;
  const listW = wide ? Math.max(50, Math.min(70, Math.floor(cols * 0.46))) : cols;
  const inner = wide ? listW - 1 : listW;
  const paneW = wide ? cols - listW - 3 : cols;
  const full = rows >= 22, roomy = rows >= 14;                // whole PC profile; column headings
  const listH = Math.max(1, rows - (full ? 11 : wide ? 6 : roomy ? 5 : 2));
  const bodyH = rows - 2;                                     // under a title, above the keys
  const lines = current && (wide || open) ? detailLines(hw, current, ctx, paneW) : [];
  const onRight = wide && inDetails && mode === 'list' && !!current;
  const maxScroll = Math.max(0, lines.length - bodyH), top = Math.min(scroll, maxScroll);

  // New speeds can reorder the list: stay on the same model.
  useEffect(() => { const i = list.findIndex(m => m.id === selected.current); if (measured !== pcInfo.measured) setCursor(Math.max(0, i)); }, [measured]);
  useEffect(() => () => abort.current?.abort(), []);
  const test = async () => {
    const stop = new AbortController();
    abort.current = stop; selected.current = current?.id; setNotice(null); setTask('starting');
    try {
      const r = await measure(hw, { models: raw, prefer: current?.repo, signal: stop.signal, onStep: s => { if (!stop.signal.aborted) setTask(s); } });
      if (stop.signal.aborted) return;
      setMeasured(keep(hw, r));
      setNotice({ text: `Measured ${speed(r.tps)} tokens/s with ${clean(r.name)}${r.factor ? '. All speeds adjusted.' : ''}` });
    } catch (e) { if (!stop.signal.aborted) setNotice({ text: `${clean(e.message)} ${fallback(hw)}`, bad: true }); }
    finally { if (abort.current === stop) { abort.current = null; setTask(null); } }
  };

  const reset = () => { setCursor(0); setScroll(0); };
  const go = n => { selected.current = list[Math.max(0, Math.min(list.length - 1, n))]?.id; setCursor(Math.max(0, Math.min(list.length - 1, n))); setScroll(0); };
  const show = i => { setTab(i); setInDetails(false); reset(); };
  useInput((input, k) => {
    if (notice) setNotice(null);
    if (mode === 'typing') {
      if (k.return || k.downArrow) setMode('list');
      else if (k.escape) { setMode('list'); setQuery(''); }
      else if (k.backspace || k.delete) setQuery(q => q.slice(0, -1));
      else if (input && !k.ctrl && !k.meta) setQuery(q => q + clean(input));
      return reset();
    }
    if (input === 'q') return exit();
    if (mode === 'filters') {
      const f = FILTERS[filterRow], n = f.options.length;
      const turn = d => { setFilters(c => ({ ...c, [f.key]: f.options[(f.options.indexOf(c[f.key] || 'Any') + d + n) % n] })); reset(); };
      if (k.escape || k.return || input === 'f') setMode('list');
      else if (k.rightArrow || input === ' ' || input === 'l') turn(1);
      else if (k.leftArrow || input === 'h') turn(-1);
      else if (k.downArrow || input === 'j' || k.tab) setFilterRow(r => (r + 1) % FILTERS.length);
      else if (k.upArrow || input === 'k') setFilterRow(r => (r + FILTERS.length - 1) % FILTERS.length);
      else if (input === 'x') { setFilters({}); reset(); }
      return;
    }
    if (k.escape && task) { abort.current?.abort(); abort.current = null; setTask(null); return setNotice({ text: 'Speed test stopped' }); }
    if (input === 'm' && !task) { test(); return; }
    if (input === 'o' && current) {
      openPage(pageUrl(current)).then(ok => setNotice(ok ? { text: `Opening ${clean(current.name)} in your browser` } : { text: 'No browser to open here. The address is in the details.', bad: true }));
      return;
    }
    const reading = open && !wide;
    if (onRight && (k.leftArrow || k.escape || input === 'h')) return setInDetails(false);
    if (wide && current && (k.rightArrow || k.return || input === 'l')) return setInDetails(true);
    if (!wide && !open && current && k.rightArrow) { setScroll(0); return setOpen(true); }
    if (k.escape || (reading && (k.backspace || k.leftArrow))) {
      if (open) setOpen(false); else if (query) setQuery(''); else setFilters({});
      return setScroll(0);
    }
    if (k.return && current) { setScroll(0); return setOpen(!open); }
    if (input === '/') { setOpen(false); show(1); return setMode('typing'); }
    if (input === 'f') { setOpen(false); setInDetails(false); return setMode('filters'); }
    if (input === 'x') { setFilters({}); return reset(); }
    if (input === 's' && tab === 1) { setSort(s => (s + 1) % SORTS.length); return go(0); }
    if (k.tab) return show(1 - tab);
    if (input === '1' || input === '2') return show(+input - 1);
    if (input === 'n') return go(at + 1);
    if (input === 'p') return go(at - 1);
    const step = k.downArrow || input === 'j' ? 1 : k.upArrow || input === 'k' ? -1 : k.pageDown || input === ' ' ? listH : k.pageUp ? -listH : 0;
    if (reading || onRight) {
      if (step) setScroll(Math.max(0, Math.min(maxScroll, top + step)));
      else if (k.home || input === 'g') setScroll(0);
      else if (k.end || input === 'G') setScroll(maxScroll);
      return;
    }
    if (step) go(at + step);
    else if (k.home || input === 'g') go(0);
    else if (k.end || input === 'G') go(list.length - 1);
  });

  // [key, what it does, importance]: the least important go first when space runs out.
  const tester = ['m', 'measure speed', 1.5], page = ['o', cols >= 80 ? 'open page' : 'page', 3.5];
  const keys = mode === 'typing' ? [['enter', 'keep', 2], ['esc', 'clear', 1]]
    : mode === 'filters' ? [['up/down', 'choose', 2], ['left/right', 'change', 3], ['x', 'clear', 1], ['enter', 'done', 4]]
      : open && !wide ? [['up/down', 'scroll', 2], ['n/p', 'next/prev', 1], tester, page, ['esc', 'back', 4], ['q', 'quit', 3]]
        : onRight ? [['up/down', 'scroll', 2], ['left', 'back to list', 4], ['n/p', 'next/prev', 1], tester, page, ['q', 'quit', 3]]
        : [['up/down', 'move', 1], ...(wide ? [['right', 'details', 6]] : [['enter', 'details', 7]]), ['f', 'filter', 5], ['/', 'search', 4], ['tab', !wide ? 'view' : tab ? 'recommended' : 'all models', 3], tester, page, ...(tab ? [['s', 'sort', 2]] : []), ['q', 'quit', 6]];
  const footer = task ? line('keys', [span(fit(` Speed test: ${clean(task)}   `, Math.max(0, cols - 11)), { color: 'cyanBright', bold: true }), ...clip(keyBar([['esc', 'stop', 1]], 11), cols)]) : notice ? line('keys', [span(fit(` ${notice.text}`, cols), { color: notice.bad ? 'yellowBright' : 'greenBright', bold: true })]) : line('keys', keyBar(keys, cols));

  if (open && !wide && current) {
    const more = maxScroll ? ` ${Math.round((top / maxScroll) * 100)}%` : '';
    return h(Box, { flexDirection: 'column', height: rows, width: cols },
      line('t', [span(fit(`< ${at + 1} of ${list.length}${more}`, cols), dim)]),
      h(Box, { flexDirection: 'column', height: bodyH }, ...lines.slice(top, top + bodyH).map((l, i) => line(i, l.length ? l : [span(' ')]))),
      footer);
  }

  // 1. The PC: five lines when there is height for them, otherwise one.
  const facts = profile(hw, { clean, mem }), title = hw.simulated ? 'WHAT-IF PC' : 'YOUR PC';
  const short = `${saved ? 'offline, ' : ''}${mem(hw.ram.total)} RAM, ${hw.gpus.length ? `${facts[2][1]} ${facts[3][1]}` : 'no graphics card'}, ${facts[0][1]}`;
  const listTitle = wide ? [sideTitle('lt', 'MODELS', !onRight, inner)] : [];
  const pc = full ? [line('pc', clip([span(title, { bold: true, color: 'cyanBright' }), span(saved && `   ${saved}`, { color: 'yellowBright' })], inner)), ...facts.map(([k, v]) => line(k, [span(fit(k, 6), dim), span(fit(v, inner - 6))])), ...(wide ? listTitle : [line('gap', [span(' ')])])]
    : roomy ? [line('pc', clip([span(title + ' ', { bold: true, color: 'cyanBright' }), span(fit(short, inner - title.length - 1), dim)], inner)), ...listTitle] : [];

  // 2. The models.
  const names = cols >= 36 ? ['Recommended', 'All models'] : ['Top', 'All'];
  const tabs = names.flatMap((n, i) => [span(` ${n} ${views[i].length} `, i === tab ? { inverse: true, bold: true } : dim), span(' ')]);
  const chosen = active.length ? span(`filter: ${active.join(', ')}`, { color: 'cyanBright' }) : null;
  const star = starNote(hw, list), low = span(star && `   ${star}`, { color: 'yellowBright' });
  const status = mode === 'typing' || (query && tab === 1) ? [span('/', { color: 'cyanBright' }), span(query + (mode === 'typing' ? '_' : ''), { bold: true }), span(`  ${list.length} found  `, dim), ...(chosen ? [chosen] : [])]
    : chosen ? [chosen, low] : tab === 0 ? (cols < 48 && star ? [span(star, { color: 'yellowBright' })] : [span('best first', dim), low])
      : [span(`sorted by ${SORTS[sort][0]}`, dim), span(list.length > listH ? `, ${at + 1} of ${list.length}` : '', dim), low];

  const sel = onRight ? { backgroundColor: '#3a3a3a' } : { inverse: true };   // muted while the details are active
  const first = Math.max(0, Math.min(at - Math.floor(listH / 2), list.length - listH));
  const body = mode === 'filters' ? FILTERS.map((f, i) => {
    const v = filters[f.key] || 'Any', on = i === filterRow, note = f.notes?.[v];
    return line(f.key, clip([span(`${on ? '>' : ' '} ${fit(f.label, 8)}`, on ? { bold: true } : dim), span(`${on ? '<' : ' '} ${v} ${on ? '>' : ' '}`, v === 'Any' ? { bold: on } : { color: 'cyanBright', bold: true }), span(note ? ` ${note}` : '', dim)], inner));
  }) : list.length ? list.slice(first, first + listH).map((m, i) => {
    const r = rowText(m, inner, tab === 0 ? first + i + 1 : 0), on = first + i === at;
    return line(m.id, [span(`${on ? '>' : ' '} ${r.name}`, on ? { ...sel, bold: true } : m.best.fits ? {} : dim), span('  ', on ? sel : {}), span(r.tail, { color: COLOR[m.fit], ...(on ? sel : {}) })]);
  }) : [line('none', [span(fit(active.length ? '  Nothing matches. Press x to clear.' : query ? '  Nothing matches. Press esc to clear.' : '  Nothing fits this PC. See all with tab.', inner), { color: 'yellowBright' })])];

  const heading = mode === 'filters' ? fit('  FILTER THE LIST', inner) : headText(inner, tab === 0);
  const left = h(Box, { flexDirection: 'column', width: listW, flexShrink: 0 }, ...pc, line('tabs', clip(tabs, inner)),
    ...(roomy ? [line('status', clip(status, inner)), line('h', [span(heading, dim)])] : []), ...body);
  // 3. Details of the selected model, always visible when there is room.
  const right = wide && h(Box, { flexDirection: 'column', width: paneW + 3, height: bodyH + 1, borderStyle: 'classic', borderColor: onRight ? 'cyanBright' : 'gray', borderTop: false, borderBottom: false, borderRight: false, paddingLeft: 2 },
    sideTitle('rt', 'DETAILS', onRight, paneW, !maxScroll ? '' : top >= maxScroll ? 'end' : top ? `${Math.round((top / maxScroll) * 100)}%, more below` : 'more below'),
    ...lines.slice(top, top + bodyH).map((l, i) => line(i, l.length ? l : [span(' ')])));
  return h(Box, { flexDirection: 'column', height: rows, width: cols },
    h(Box, { flexGrow: 1 }, left, right),
    !roomy && (mode === 'typing' || (mode === 'list' && (chosen || (query && tab === 1)))) ? line('status', clip(status, cols)) : footer);
}

/** Runs until the user quits. */
export async function runTui(props) {
  return render(h(App, props), { alternateScreen: true, incrementalRendering: true }).waitUntilExit();
}
