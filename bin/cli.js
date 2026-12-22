#!/usr/bin/env node
import { parseArgs } from 'node:util';
import fs from 'node:fs';
import { detect, override } from '../src/hardware.js';
import { loadCatalog } from '../src/catalog.js';
import { analyse, budgets, diskOk, evalQuant, maxContext, picks, VERDICTS } from '../src/estimate.js';
import * as r from '../src/render.js';

const HELP = `
Usage: npx willitrun-ai [model] [options]

In a terminal this opens an interactive view. Piped output, or --plain, prints a report.

  npx willitrun-ai              check this PC against the latest open models
  npx willitrun-ai qwen         only models matching "qwen"
  npx willitrun-ai qwen3.5-9b   full details for one model

Options:
  --all            list every model, including the ones that will not fit
  --ctx <tokens>   conversation length to plan for (default 8192)
  --plain          print a report instead of the interactive view
  --json           machine-readable output
  --refresh        ignore the 12-hour cache and fetch the model list again
  --offline        do not use the internet
  --ascii          plain ASCII logos (if the fine ones show up as boxes)
  --no-color       plain text
  -h, --help       this help
  -v, --version    version

What if I had different hardware?
  --ram <GB>       pretend to have this much RAM
  --gpu <name>     pretend to have this GPU, e.g. --gpu "RTX 4090" (or "none")
  --vram <GB>      pretend to have this much GPU memory
`;

const fail = msg => { console.error(`\n  ${r.red('Error:')} ${msg}\n`); process.exit(1); };
const say = (s = '') => console.log(s);
/** Prose: wrapped to the terminal. Commands and tables use say() so they stay copyable. */
const tell = (s, indent) => say(r.wrapColored(s, r.termWidth(), indent));

async function main() {
  r.setColor(undefined);
  let args;
  try {
    args = parseArgs({ allowPositionals: true, options: {
      all: { type: 'boolean' }, ctx: { type: 'string' }, json: { type: 'boolean' }, plain: { type: 'boolean' }, ascii: { type: 'boolean' }, refresh: { type: 'boolean' }, offline: { type: 'boolean' },
      'no-color': { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
      ram: { type: 'string' }, vram: { type: 'string' }, gpu: { type: 'string' },
    } });
  } catch (e) { fail(`${e.message.split('. ')[0]}. Run with --help to see the options.`); }
  const o = args.values;
  if (o['no-color']) r.setColor(false);
  r.setFineLogos(!o.ascii && process.stdout.isTTY && r.supportsFine());
  if (o.help) return say(HELP);
  if (o.version) return say(JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
  const num = (k, min) => {
    if (o[k] == null) return undefined;
    const n = Number(o[k]);
    if (!Number.isFinite(n) || n < min) fail(`--${k} needs a number of at least ${min}, got "${o[k]}".`);
    return n;
  };
  const ctx = num('ctx', 512) ?? 8192, what = { ram: num('ram', 1), vram: num('vram', 0), gpu: o.gpu };

  const status = msg => { if (process.stderr.isTTY && !o.json) process.stderr.write(`\r\x1b[2K  ${msg}`); };
  const interactive = !o.json && !o.plain && process.stdout.isTTY && process.stdin.isTTY;
  if (!o.json && !interactive) say('\n' + r.banner() + '\n');
  status('Checking your hardware and the latest models...');
  let hw, cat;
  try {
    [hw, cat] = await Promise.all([detect(), loadCatalog({ refresh: o.refresh, offline: o.offline, onProgress: m => status(`Fetching the latest models: ${m}`) })]);
    hw = override(hw, what);
  } catch (e) { status(''); fail(e.message); }
  if (process.stderr.isTTY && !o.json) process.stderr.write('\r\x1b[2K');

  let results = analyse(hw, cat.models, ctx);
  const query = args.positionals.join(' ').toLowerCase().trim();
  let exact = null;
  if (query) {
    exact = results.find(m => r.isExactly(m, query));
    results = exact ? [exact] : results.filter(m => r.matches(m, query));
    if (!results.length) fail(`No model matches "${r.clean(query)}". Run without a name to see them all.`);
  }
  if (o.json) return say(JSON.stringify({ hardware: hw, catalog: { fetched: cat.fetched, source: cat.source }, context: ctx, models: results }, null, 2));

  if (interactive) {
    // The published package carries a bundled copy instead of the source.
    const source = new URL('../src/tui.js', import.meta.url);
    const { runTui } = await import(fs.existsSync(source) ? source : new URL('../dist/tui.js', import.meta.url));
    const all = analyse(hw, cat.models, ctx);
    const m = await runTui({ hw, models: all, ctx, initialQuery: exact ? exact.name.toLowerCase() : query, initialOpen: results.length === 1 });
    if (m?.best.fits) say(`\n  ${r.bold(r.clean(m.name))}\n  ${r.cyan(r.command(m, m.best))}\n`);
    return;
  }
  showHardware(hw);
  if (results.length === 1) showDetail(hw, results[0], ctx);
  else showList(hw, results, o.all || !!query, !query);
  showFooter(cat);
}

function showHardware(hw) {
  say(r.rule(hw.simulated ? 'WHAT-IF PC (not your real hardware)' : 'YOUR PC'));
  const row = (k, v) => tell(`  ${r.dim(r.padEnd(k, 6))} ${v}`, 9);
  row('CPU', `${r.clean(hw.cpu.name)} ${r.dim(`(${[hw.cpu.cores && `${hw.cpu.cores} cores`, `${hw.cpu.threads} threads`].filter(Boolean).join(', ')})`)}`);
  const { total, free, bandwidth, type, assumed } = hw.ram;
  row('RAM', `${r.bold(r.mem(total))}${type ? ` ${type}` : ''}${free != null && hw.platform !== 'darwin' ? `  ${r.bar(total - free, total, r.termWidth() < 80 ? 10 : 24)} ${r.mem(free)} free now` : ''}`);
  for (const g of hw.gpus) row('GPU', `${r.clean(g.name)}  ${r.bold(r.mem(g.vram))} VRAM ${r.dim(`(${g.guessed ? 'guessed ' : ''}${g.bandwidth} GB/s)`)}`);
  for (const n of hw.integrated) row('GPU', `${r.clean(n)} ${r.dim('(built in, shares your RAM)')}`);
  if (hw.unified && !hw.gpus.length) row('GPU', `Apple GPU ${r.dim('(shares your RAM)')}`);
  if (hw.diskFree != null) row('Disk', `${r.gb(hw.diskFree)} free`);
  const b = budgets(hw);
  row('Usable', `${[b.vram > 0 && `${r.gb(b.vram)} on the GPU`, `${r.gb(b.ram)} in RAM`].filter(Boolean).join(' + ')} ${r.dim(`| RAM speed ~${Math.round(bandwidth)} GB/s${assumed ? ' (assumed, could not read it)' : ''}`)}`);
  say();
}

const label = b => (b.fits ? r.paint[b.verdict](b.verdict) : r.paint.NO('NO'));
const needs = (b, noDisk) => r.padEnd(r.gb(b.need).padStart(7) + (b.fits ? (b.tight ? '*' : '') + (b.ssd ? '+' : '') + (noDisk ? '!' : '') : ''), 10);
const COLUMNS = [
  { head: 'MODEL', get: m => r.clean(m.name), max: 40 },
  { head: 'BY', get: m => r.clean(r.labName(m.lab)), max: 17, drop: 6 },
  { head: 'SIZE', get: m => r.params(m.params), right: true, drop: 1 },
  { head: 'QUANT', get: m => m.best.name.replace('UD-', ''), drop: 3 },
  { head: 'NEEDS', get: m => needs(m.best, m.noDisk), drop: 2 },
  { head: 'TOK/S', get: m => (m.best.fits ? r.speed(m.best.tps) : '-'), right: true },
  { head: 'RUNS ON', get: m => (m.best.fits ? m.best.where : '-'), drop: 4 },
  { head: 'RELEASED', get: m => m.created, drop: 5 },
  { head: 'VERDICT', get: m => label(m.best) },
];

function showList(hw, results, all, withPicks) {
  results = results.map(m => ({ ...m, noDisk: !diskOk(hw, m.best) }));
  const yes = results.filter(m => m.best.fits), no = results.filter(m => !m.best.fits);
  say(r.rule(`${yes.length} OF ${results.length} MODELS RUN ON THIS PC (newest first)`));
  const shown = all ? [...yes, ...no] : yes.slice(0, 20);
  if (shown.length) r.table(COLUMNS, shown).forEach(l => say(l));
  else tell(r.yellow('  None of the current models fit in this much memory.'));
  if (shown.some(m => m.best.tight)) tell(r.dim('  * fits, but needs more RAM than is free right now: close some apps first'));
  if (shown.some(m => m.best.ssd)) tell(r.dim('  + also keeps a lookup table on your SSD'));
  if (shown.some(m => m.best.fits && m.noDisk)) tell(r.dim(`  ! the download needs more disk space than the ${r.gb(hw.diskFree)} you have free`));
  if (shown.some(m => m.best.fits && m.best.bits < 4)) tell(r.dim('  Q2 and Q3 versions are squeezed hard to fit, so expect lower quality answers'));
  say();
  if (!all) {
    const hidden = yes.length - shown.length;
    if (hidden) tell(r.dim(`  ${hidden} more run. Use --all to see them.`));
    if (no.length) tell(r.dim(`  ${no.length} are too big, including ${no.slice(0, 3).map(m => `${r.clean(m.name)} (${r.gb(m.best.need)})`).join(', ')}.`));
    say();
  }
  if (!withPicks) return;
  const best = picks(hw, results);
  if (!best.length) return;
  say(r.rule('BEST PICKS FOR THIS PC'));
  for (const p of best) {
    say();
    r.beside(r.logoLines(p.model.lab), card(p.model, p.label)).forEach(l => say(l));
  }
  say();
}

function card(m, title) {
  const b = m.best, moe = m.active < m.params;
  return [
    r.dim(title), r.bold(r.clean(m.name)), r.dim(`by ${r.clean(r.labName(m.lab))}, ${m.created}`), '',
    `${r.params(m.params)} parameters${moe ? `, ${r.params(m.active)} used per token` : ''}`,
    b.fits ? `${r.paint[b.verdict](`${r.speed(b.tps)} tokens/s`)} ${r.dim(VERDICTS.find(v => v.id === b.verdict).note)}` : r.red('Does not fit on this PC'),
    `${r.gb(b.need)} memory, ${r.gb(b.size)} download (${b.name})`,
    ...(b.fits ? ['', r.cyan(r.command(m, b))] : []),
  ];
}


function showDetail(hw, m, ctx) {
  const b = m.best, moe = m.active < m.params, c = Math.min(ctx, m.context);
  say(r.rule(r.clean(m.name).toUpperCase()));
  say();
  r.beside(r.logoLines(m.lab), card(m, b.fits ? 'YES, IT RUNS' : 'NO, IT IS TOO BIG')).forEach(l => say(l));
  say();
  const row = (k, v) => tell(`  ${r.dim(r.padEnd(k, 14))} ${v}`, r.termWidth() >= 60 ? 17 : 4);
  row('Type', `${moe ? 'mixture of experts (only part is read per token, so it is fast for its size)' : 'dense (all of it is read for every token)'}${m.vision ? ', can read images' : ''}`);
  row('License', r.clean(m.license));
  row('Max context', `${r.ctxText(m.context)} tokens${b.fits ? `, about ${r.ctxText(maxContext(hw, m, b))} fits on this PC` : ''}`);
  row('Context cost', `${r.gb(b.kv)} for ${r.ctxText(c)} tokens`);
  if (b.table) row('Lookup table', `${r.gb(b.table)}${b.fits ? (b.ssd ? ', read from your SSD' : ', kept in RAM') : ''}`);
  if (b.fits && b.where === 'GPU+CPU') row('Split', `${Math.round(b.gpuShare * 100)}% on the GPU, the rest on the CPU`);
  if (!b.fits) row('Short by', `${r.gb(Math.max(0, b.short))} even at ${b.name}`);
  if (hw.diskFree != null && !hw.simulated && !diskOk(hw, b)) row('Disk', r.red(`the download needs more than the ${r.gb(hw.diskFree)} you have free`));
  row('Downloads', `${r.count(m.downloads)} in the last month`);
  row('Page', `https://huggingface.co/${m.repo}`);
  legend(hw, b);
  say();
  say(r.rule('EVERY VERSION (lower quality at the top)'));
  const all = m.quants.map(q => ({ ...m, best: evalQuant(hw, m, q, c) }));
  r.table([
    { head: 'QUANT', get: x => (x.best.name === b.name && b.fits ? r.bold(`${x.best.name} <- pick`) : x.best.name) },
    { head: 'DOWNLOAD', get: x => r.gb(x.best.size), right: true, drop: 1 },
    { head: 'NEEDS', get: x => needs(x.best, !diskOk(hw, x.best)), drop: 2 },
    { head: 'TOK/S', get: x => (x.best.fits ? r.speed(x.best.tps) : '-'), right: true },
    { head: 'RUNS ON', get: x => (x.best.fits ? x.best.where : '-'), drop: 3 },
    { head: 'QUALITY', get: x => r.quality(x.best.bits), drop: 4 },
    { head: 'VERDICT', get: x => label(x.best) },
  ], all).forEach(l => say(l));
  if (b.fits) {
    say();
    say(r.rule('RUN IT'));
    if (b.files === 1) say(`  Ollama      ${r.cyan(`ollama run hf.co/${m.repo}:${r.tag(b)}`)}`);
    say(`  llama.cpp   ${r.cyan(`llama-server -hf ${m.repo}:${r.tag(b)} -c ${c}`)}`);
  }
  say();
}

function legend(hw, b) {
  if (b.fits && b.tight) tell(`  ${r.dim(r.padEnd('Memory', 14))} ${r.yellow(`needs more than the ${r.mem(hw.ram.free)} free right now, so close some apps first`)}`);
}

function showFooter(cat) {
  const age = Math.round((Date.now() - Date.parse(cat.fetched)) / 3600e3);
  const when = age < 1 ? 'just now' : age < 48 ? `${age}h ago` : `${Math.round(age / 24)} days ago`;
  if (cat.source === 'saved') tell(r.yellow(`  Offline: using a model list saved ${when}.`));
  tell(r.dim(`  Speeds are estimates (about +/-30%) for short chats. Model list: Hugging Face, ${when}.`));
  tell(r.dim('  Details: npx willitrun-ai <model>   More options: npx willitrun-ai --help'));
  say();
}

main().catch(e => fail(e.message));
