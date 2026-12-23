// Interactive view. Every line is measured and cut here, so nothing depends on
// the terminal wrapping for us, and it stays tidy down to about 30 columns.
import { createElement as h, useState, useMemo, useEffect, useRef } from 'react';
import { render, Box, Text, useApp, useInput, useWindowSize } from 'ink';
import { analyse, evalQuant } from './estimate.js';
import { fallback, measureSpeed, saveMeasured } from './measure.js';
import { applyFilters, describe, FILTERS, fitOf, licenseName, nowOf, profile, rate, recommend, starNote, why } from './recommend.js';
import { standing } from './rank.js';
import { openUrl, pageUrl } from './open.js';
import { tidyQuery } from './hub.js';
import { clean, gb, labName, logoColumn, logoFor, matches, mem, quality, speed, wrapText } from './render.js';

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
  return clip(use.flatMap(([k, l], i) => [span(` ${k} `, { color: '#000000', backgroundColor: 'cyanBright' }), span(` ${l}${i < use.length - 1 ? '  ' : ''}`, { bold: true })]), width);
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
  // Only the speed and the fit take the colour of the fit.
  const cells = columns(width).map((c, i, a) => ({ t: fit(c[2](m), c[1]) + (i < a.length - 1 ? '  ' : ''), rated: c[0] === 'FIT' || c[0] === 'TOK/S' }));
  return { name: lead + fit(clean(m.name).replace(/^NVIDIA-(?=.)/, ''), width - tail.length - 4 - lead.length), cells };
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
  const all = Math.max(12, Math.min(width, side ? Math.max(76, side.text) : 76));   // long lines are hard to read
  const room = () => (side && out.length < logo.length ? side.text : all);          // full width again below the logo
  const narrow = (side ? side.text : all) < 34;                                     // shorter labels instead of cut ones
  /** Wraps one line at a time, because the room can change on the way down. */
  const flow = (s, lead, style) => {
    const used = lead.reduce((n, x) => n + x.t.length, 0);
    for (let rest = s, first = true; rest || first; first = false) {
      const [l] = wrapText(rest, room() - used);
      out.push([...(first ? lead : [span(' '.repeat(used))]), ...style(l, first)]);
      rest = rest.slice(l.length).trimStart();
    }
  };
  const text = (s, p) => flow(s, [], t => [span(t, p)]);
  const head = s => { out.push([]); text(s, { bold: true }); };
  const point = s => flow(s, [span('- ', dim)], t => [span(t)]);
  const fact = ([long, short, v, tone]) => flow(clean(v), [span(fit(narrow ? short : long, narrow ? 9 : 13) + ' ', dim)], (t, first) => {
    const n = tone && first ? t.match(/^[^,]*/)[0].length : 0;                      // colour the rating, not the numbers
    return n ? [span(t.slice(0, n), { color: COLOR[tone], bold: true }), span(t.slice(n))] : [span(t)];
  });
  const about = describe(hw, m);
  text(clean(m.name), { bold: true });
  text(`by ${clean(labName(m.lab))}, ${m.created}`, dim);
  out.push([]);
  about.main.forEach(fact);
  out.push([]);
  about.about.forEach(fact);
  if (side) {
    while (out.length < logo.length) out.push([]);
    logo.forEach((l, i) => { const used = out[i].reduce((n, x) => n + x.t.length, 0); out[i] = [...out[i], span(' '.repeat(side.text + 3 - used)), ...l]; });
  }
  head('Context length:');
  about.context.forEach(fact);
  head(b.fits ? 'Why this fit:' : 'Why it will not run:');
  why(hw, m).forEach(point);
  if (about.running.length) { head('While it runs:'); about.running.forEach(point); }
  head('More:');
  about.more.forEach(fact);
  if (pageUrl(m)) wrapText(pageUrl(m), all).forEach(t => out.push([span(t, { underline: true })]));

  // Columns stay close together, so a row can be followed across a wide window.
  const rows = m.quants.map(q => evalQuant(hw, m, q, Math.min(ctx, m.context)));
  const table = Math.min(all, 58), grade = table >= 46 ? 15 : 0, name = table - 19 - grade;
  head('Versions:');
  out.push([span(fit('  NAME', name) + (grade ? fit('QUALITY', grade) : '') + 'FILE SIZE'.padStart(9) + '  ' + 'TOK/S'.padStart(8), dim)]);
  for (const r of rows) {
    const pick = r.name === b.name && b.fits, p = { bold: pick, ...(r.fits ? {} : dim) };
    out.push([span(fit((pick ? '> ' : '  ') + r.name, name) + (grade ? fit(quality(r.bits), grade) : '') + gb(r.size).padStart(9) + '  ', p),
      span((r.fits ? speed(r.tps) : 'too big').padStart(8), { ...p, color: r.fits ? COLOR[fitOf(hw, r)] : 'gray' })]);
  }
  if (!side) out.push([], ...logo.map(l => clip(l, all)));     // too narrow for two columns
  return out;
}

/** The keys and the words, behind "?". */
const HELP = [
  ['Keys', [
    ['up/down', 'Move through the list, or scroll the details.'],
    ['right/left', 'Go into the details and back.'],
    ['n / p', 'Next or previous model, without leaving the details.'],
    ['tab', 'Switch between recommended and all models.'],
    ['/', 'Search by name. Press enter to look for it on Hugging Face too, so it works for any model. You can paste a link.'],
    ['f', 'Filter by task, size, fit or license. x clears it.'],
    ['s', 'Change the order of all models.'],
    ['g / G', 'Jump to the start or the end.'],
    ['m', 'Measure the real speed of this PC, using Ollama. Takes up to two minutes.'],
    ['o', "Open the model's page in your browser."],
  ]],
  ['What the words mean', [
    ['Rank', 'Where this PC stands among the PCs in the monthly Steam survey, by how well they run AI. 55th percentile means it beats 55% of them. O is this PC.'],
    ['Fit', 'Excellent runs at 15 or more tokens a second, Good at 6 or more. Limited is slower than that, or had to be squeezed hard to fit.'],
    ['Tok/s', 'Tokens a second: how fast it writes. A token is roughly three quarters of a word, and 6 a second is about reading speed.'],
    ['Load', 'How much of your RAM it takes. Light is under 25%, Medium under 50%, Heavy more.'],
    ['24B', 'Size in billions of parameters. Bigger models usually answer better and need more memory.'],
    ['Context', 'How much text it can keep in mind at once. More context takes more memory.'],
    ['Version', 'The same model squeezed to a smaller size (quantization). Q4 is smaller and faster than Q8, and a little less accurate.'],
    ['*', 'Fits this PC, but there is not enough free RAM or disk at the moment.'],
  ]],
];
export function helpLines(width) {
  const w = Math.max(12, Math.min(width, 76)), key = w < 40 ? 0 : 12, out = [];
  for (const [title, items] of HELP) {
    if (out.length) out.push([]);
    out.push([span(title + ':', { bold: true })]);
    for (const [k, t] of items) {
      if (!key) out.push([span(k, { color: 'cyanBright' })]);
      wrapText(t, w - (key || 2)).forEach((l, i) => out.push([span(key ? fit(i ? '' : k, key) : '  ', { color: 'cyanBright' }), span(l)]));
    }
  }
  return out;
}

/** Everyone is on the line, best on the right. O is this PC. */
const rankSpans = (r, width) => {
  const text = standing(r.rig), n = Math.min(30, width - text.length - 10);
  if (n < 10) return [span('Rank  ', dim), span(text, { bold: true })];
  const at = Math.min(n - 1, Math.round(r.rig.ahead * (n - 1)));
  return [span('Rank  ', dim), span('='.repeat(at), { color: 'cyanBright' }), span('O', { color: 'cyanBright', bold: true }), span('-'.repeat(n - 1 - at), dim), span('  '), span(text, { bold: true })];
};

/** Title of one side. The active one differs in shape as well as colour, so it
 *  still reads without colour: "> MODELS ====" against "  DETAILS ----". */
function sideTitle(key, name, on, width, note = '') {
  const rest = Math.max(0, width - name.length - 5 - (note ? note.length + 1 : 0));
  return line(key, clip([span(`${on ? '>' : ' '} ${name} `, on ? { color: '#000000', backgroundColor: 'cyanBright' } : dim), span(' ' + (on ? '=' : '-').repeat(rest) + (note ? ` ${note}` : ''), on ? { color: 'cyanBright' } : dim)], width));
}

export function App({ rank, saved = '', initialNotice, hw: pcInfo, models: raw, ctx, initialQuery = '', initialOpen = false, initialFilters = {}, size, openPage = openUrl, measure = measureSpeed, keep = saveMeasured, find, initialFound = [] }) {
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
  const [help, setHelp] = useState(null);                     // how far the help is scrolled, or null when closed
  const [found, setFound] = useState(initialFound.length ? { query: initialQuery, models: initialFound } : null);   // from Hugging Face, for this search only
  const abort = useRef(null), selected = useRef(null), seeking = useRef(null);
  const hw = useMemo(() => ({ ...pcInfo, measured }), [pcInfo, measured]);
  useEffect(() => { if (!notice) return; const t = setTimeout(() => setNotice(null), notice.bad ? 10000 : 5000); return () => clearTimeout(t); }, [notice]);

  const judge = list => rate(hw, analyse(hw, list, ctx)).map(m => ({ ...m, low: nowOf(hw, m.best).short }));
  const models = useMemo(() => judge(raw), [hw, raw, ctx]);
  const more = found?.query === query ? found : null;
  const extra = useMemo(() => applyFilters(judge(more?.models || []), filters), [hw, more, filters, ctx]);
  const views = useMemo(() => [recommend(models, filters), [...applyFilters(models, filters).filter(m => matches(m, tidyQuery(query)))
    .sort((a, b) => (b.best.fits - a.best.fits) || SORTS[sort][1](a, b)), ...extra]], [models, filters, query, sort, extra]);
  const list = views[tab];
  const at = Math.min(cursor, Math.max(0, list.length - 1)), current = list[at];
  const active = FILTERS.filter(f => filters[f.key] && filters[f.key] !== 'Any').map(f => (f.key === 'license' ? `${filters[f.key]} license` : filters[f.key]));

  const wide = cols >= 98 && rows >= 14;
  const listW = wide ? Math.max(50, Math.min(70, Math.floor(cols * 0.46))) : cols;
  const inner = wide ? listW - 1 : listW;
  const paneW = wide ? cols - listW - 4 : cols;
  const full = rows >= 22, roomy = rows >= 14;                // whole PC profile; column headings
  const airy = rows >= 25, blank = key => (airy ? [line(key, [span(' ')])] : []);   // blank lines around the parts, once all ten models still fit
  const ranked = rank && rows >= 26;                          // one more line, once there is a spare one
  const listH = Math.max(1, rows - (ranked ? 1 : 0) - (full ? 11 : wide ? 6 : roomy ? 5 : 2) - (airy ? (wide ? 4 : 2) : 0));
  const spread = tab === 0 && mode === 'list' && list.length * 2 - 1 <= listH;   // taller still: a blank line between models
  const bodyH = rows - (airy ? 4 : 2);                        // under a title, above the keys
  const lines = current && (wide || open) ? detailLines(hw, current, ctx, paneW) : [];
  const helped = help == null ? [] : helpLines(cols - 1), helpMax = Math.max(0, helped.length - bodyH), helpTop = Math.min(help ?? 0, helpMax);
  const onRight = wide && inDetails && mode === 'list' && !!current;
  const maxScroll = Math.max(0, lines.length - bodyH), top = Math.min(scroll, maxScroll);

  const place = (t, max) => (!max ? '' : t >= max ? 'end' : t ? `${Math.round((t / max) * 100)}%, more below` : 'more below');

  // New speeds can reorder the list: stay on the same model.
  useEffect(() => { const i = list.findIndex(m => m.id === selected.current); if (measured !== pcInfo.measured) setCursor(Math.max(0, i)); }, [measured]);
  useEffect(() => () => { abort.current?.abort(); seeking.current?.abort(); }, []);
  /** The same search on Hugging Face. Its answers go below the list, so nothing moves under the cursor. */
  const seek = async () => {
    const q = query;
    if (!find || tidyQuery(q).length < 2 || more) return;
    const stop = new AbortController();
    seeking.current?.abort(); seeking.current = stop; setFound({ query: q, busy: true });
    try {
      const got = await find(q, { known: raw.filter(m => matches(m, tidyQuery(q))), signal: stop.signal });
      if (!stop.signal.aborted) setFound({ query: q, models: got });
    } catch (e) { if (!stop.signal.aborted) { setFound(null); setNotice({ text: clean(e.message), bad: true }); } }
  };
  const test = async () => {
    const stop = new AbortController();
    abort.current = stop; selected.current = current?.id; setNotice(null); setTask('starting');
    try {
      const r = await measure(hw, { models: [...raw, ...(more?.models || [])], prefer: current?.repo, signal: stop.signal, onStep: s => { if (!stop.signal.aborted) setTask(s); } });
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
      if (k.return) { setMode('list'); seek(); }
      else if (k.downArrow) setMode('list');
      else if (k.escape) { setMode('list'); setQuery(''); }
      else if (k.backspace || k.delete) setQuery(q => q.slice(0, -1));
      else if (input && !k.ctrl && !k.meta) setQuery(q => q + clean(input));
      return reset();
    }
    if (input === 'q') return exit();
    if (help != null) {
      if (k.escape || k.return || k.leftArrow || input === '?') return setHelp(null);
      const by = k.downArrow || input === 'j' ? 1 : k.upArrow || input === 'k' ? -1 : k.pageDown || input === ' ' ? bodyH : k.pageUp ? -bodyH : 0;
      return setHelp(Math.max(0, Math.min(helpMax, helpTop + by)));
    }
    if (input === '?') return setHelp(0);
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
  const tester = ['m', 'measure speed', 1.5], page = ['o', wide ? 'open page' : 'page', 3.5], ask = ['?', 'help', 3.7];
  const keys = help != null ? [...(helpMax ? [['up/down', 'scroll', 1]] : []), ['esc', 'close help', 3], ['q', 'quit', 2]] : mode === 'typing' ? [['enter', find ? 'search Hugging Face too' : 'keep', 2], ['esc', 'clear', 1]]
    : mode === 'filters' ? [['up/down', 'choose', 2], ['left/right', 'change', 3], ['x', 'clear', 1], ['enter', 'done', 4]]
      : open && !wide ? [['up/down', 'scroll', 2], ['n/p', 'next/prev', 1], tester, page, ask, ['esc', 'back', 5], ['q', 'quit', 3]]
        : onRight ? [['up/down', 'scroll', 2], ['left', 'back to list', 4], ['n/p', 'next/prev', 1], tester, page, ask, ['q', 'quit', 3]]
        : [['up/down', 'move', 1], ...(wide ? [['right', 'details', 6]] : [['enter', 'details', 7]]), ['f', 'filter', 5], ['/', 'search', 4], ['tab', !wide ? (tab ? 'top' : 'all') : tab ? 'recommended' : 'all models', 3], tester, page, ask, ...(tab ? [['s', 'sort', 2]] : []), ['q', 'quit', 6]];
  const footer = task ? line('keys', [span(fit(` Speed test: ${clean(task)}   `, Math.max(0, cols - 11)), { color: 'cyanBright', bold: true }), ...clip(keyBar([['esc', 'stop', 1]], 11), cols)]) : notice ? line('keys', [span(fit(` ${notice.text}`, cols), { color: notice.bad ? 'yellowBright' : 'greenBright', bold: true })]) : line('keys', keyBar(keys, cols));

  if (help != null) {
    return h(Box, { flexDirection: 'column', height: rows, width: cols },
      line('t', clip([span('HELP', { bold: true, color: 'cyanBright' }), span(helpMax ? `   ${place(helpTop, helpMax)}` : '', dim)], cols)), ...blank('a'),
      h(Box, { flexDirection: 'column', height: bodyH }, ...helped.slice(helpTop, helpTop + bodyH).map((l, i) => line(i, l.length ? l : [span(' ')]))),
      ...blank('z'), footer);
  }
  if (open && !wide && current) {
    const more = maxScroll ? `   ${place(top, maxScroll)}` : '';
    return h(Box, { flexDirection: 'column', height: rows, width: cols },
      line('t', [span(fit(`< model ${at + 1} of ${list.length}${more}`, cols), dim)]), ...blank('a'),
      h(Box, { flexDirection: 'column', height: bodyH }, ...lines.slice(top, top + bodyH).map((l, i) => line(i, l.length ? l : [span(' ')]))),
      ...blank('z'), footer);
  }

  // 1. The PC: five lines when there is height for them, otherwise one.
  const facts = profile(hw, { clean, mem }), title = hw.simulated ? 'WHAT-IF PC' : 'YOUR PC';
  const short = `${saved ? 'offline, ' : ''}${mem(hw.ram.total)} RAM, ${hw.gpus.length ? `${facts[2][1]} ${facts[3][1]}` : 'no graphics card'}, ${facts[0][1]}`;
  const listTitle = wide ? [sideTitle('lt', 'MODELS', !onRight, inner)] : [];
  const pc = full ? [line('pc', clip([span(title, { bold: true, color: 'cyanBright' }), span(saved && `   ${saved}`, { color: 'yellowBright' })], inner)), ...facts.map(([k, v]) => line(k, [span(fit(k, 6), dim), span(fit(v, inner - 6))])), ...(ranked ? [line('rank', clip(rankSpans(rank, inner), inner))] : []), ...(wide ? [...blank('gap'), ...listTitle, ...blank('under')] : [line('gap', [span(' ')])])]
    : roomy ? [line('pc', clip([span(title + ' ', { bold: true, color: 'cyanBright' }), span(fit(short, inner - title.length - 1), dim)], inner)), ...listTitle] : [];

  // 2. The models.
  const names = cols >= 36 ? ['Recommended', 'All models'] : ['Top', 'All'];
  const tabs = names.flatMap((n, i) => [span(` ${n} ${views[i].length} `, i === tab ? { inverse: true, bold: true } : dim), span(' ')]);
  const chosen = active.length ? span(`filter: ${active.join(', ')}`, { color: 'cyanBright' }) : null;
  const star = starNote(hw, list), low = span(star && `   ${star}`, { color: 'yellowBright' });
  /** The note about * matters more than the order, so it stays when only one fits. */
  const besides = part => (star && part.t.length + star.length + 3 > inner ? [span(star, { color: 'yellowBright' })] : [part, low]);
  const status = mode === 'typing' || (query && tab === 1) ? [span('/', { color: 'cyanBright' }), span(query + (mode === 'typing' ? '_' : ''), { bold: true }), span(`  ${list.length - extra.length} found${more?.busy ? ', searching Hugging Face..' : more ? `, ${extra.length} more on Hugging Face` : ''}  `, dim), ...(chosen ? [chosen] : [])]
    : chosen ? [chosen, low] : besides(span(tab ? `sorted by ${SORTS[sort][0]}${list.length > listH ? `, ${at + 1} of ${list.length}` : ''}` : 'best first', dim));

  const sel = onRight ? { backgroundColor: '#3a3a3a', color: '#ffffff' } : { inverse: true };   // muted while the details are active
  const first = Math.max(0, Math.min(at - Math.floor(listH / 2), list.length - listH));
  const body = mode === 'filters' ? FILTERS.map((f, i) => {
    const v = filters[f.key] || 'Any', on = i === filterRow, note = f.notes?.[v];
    return line(f.key, clip([span(`${on ? '>' : ' '} ${fit(f.label, 8)}`, on ? { bold: true } : dim), span(`${on ? '<' : ' '} ${v} ${on ? '>' : ' '}`, v === 'Any' ? { bold: on } : { color: 'cyanBright', bold: true }), span(note ? ` ${note}` : '', dim)], inner));
  }) : list.length ? list.slice(first, first + listH).flatMap((m, i) => {
    const r = rowText(m, inner, tab === 0 ? first + i + 1 : 0), on = first + i === at;
    return [...(spread && i ? [line(`${m.id} gap`, [span(' ')])] : []), line(m.id, [span(`${on ? '>' : ' '} ${r.name}`, on ? { ...sel, bold: true } : m.best.fits ? {} : dim), span('  ', on ? sel : {}), ...r.cells.map(c => span(c.t, { ...(m.best.fits ? {} : dim), ...(on ? sel : {}), ...(c.rated && !(on && sel.inverse) ? { color: COLOR[m.fit] } : {}) }))])];
  }) : [line('none', [span(fit(more?.busy ? '  Searching Hugging Face..' : active.length ? '  Nothing matches. Press x to clear.' : more ? '  Not on Hugging Face either. Press esc to clear.' : query ? '  Nothing matches. Press esc to clear.' : '  Nothing fits this PC. See all with tab.', inner), { color: 'yellowBright' })])];

  const heading = mode === 'filters' ? fit('  FILTER THE LIST', inner) : headText(inner, tab === 0);
  const left = h(Box, { flexDirection: 'column', width: listW, flexShrink: 0 }, ...pc, line('tabs', clip(tabs, inner)),
    ...(roomy ? [line('status', clip(status, inner)), ...blank('over'), line('h', [span(heading, dim)])] : []), ...body);
  // 3. Details of the selected model, always visible when there is room.
  const right = wide && h(Box, { flexDirection: 'column', width: paneW + 4, height: rows - (airy ? 2 : 1), borderStyle: 'classic', borderColor: onRight ? 'cyanBright' : 'gray', borderTop: false, borderBottom: false, borderRight: false, paddingLeft: 2 },
    sideTitle('rt', 'DETAILS', onRight, paneW, place(top, maxScroll)), ...blank('a'),
    ...lines.slice(top, top + bodyH).map((l, i) => line(i, l.length ? l : [span(' ')])));
  return h(Box, { flexDirection: 'column', height: rows, width: cols },
    h(Box, { flexGrow: 1 }, left, right), ...blank('z'),
    !roomy && (mode === 'typing' || (mode === 'list' && (chosen || (query && tab === 1)))) ? line('status', clip(status, cols)) : footer);
}

/** Runs until the user quits. */
export async function runTui(props) {
  return render(h(App, props), { alternateScreen: true, incrementalRendering: true }).waitUntilExit();
}
