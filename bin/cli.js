#!/usr/bin/env node
import { parseArgs } from 'node:util';
import fs from 'node:fs';
import { detect, override } from '../src/hardware.js';
import { loadCatalog } from '../src/catalog.js';
import { analyse, evalQuant } from '../src/estimate.js';
import { applyFilters, contextLine, FILTERS, fitOf, profile, rate, recommend, why } from '../src/recommend.js';
import { pageUrl } from '../src/open.js';
import * as r from '../src/render.js';

const HELP = `
Usage: npx willitrun-ai [model] [options]

In a terminal this opens an interactive view. Piped output, or --plain, prints a report.

  npx willitrun-ai              check this PC against the latest open models
  npx willitrun-ai qwen         only models matching "qwen"
  npx willitrun-ai qwen3.5-9b   full details for one model

Filters:
  --task <use>     general, coding, reasoning, images, agents or medical
  --size <size>    small (up to 9B), medium (9B to 40B) or large
  --fit <fit>      excellent, good (or better) or limited (or better)
  --license <type> open (free for any use) or custom (read the terms)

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
      task: { type: 'string' }, size: { type: 'string' }, fit: { type: 'string' }, license: { type: 'string' },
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

  const filters = {};
  for (const f of FILTERS) {
    if (o[f.key] == null) continue;
    const v = f.options.find(x => x.toLowerCase() === o[f.key].toLowerCase());
    if (!v) fail(`--${f.key} can be ${f.options.slice(1).join(', ').toLowerCase()}, got "${r.clean(o[f.key])}".`);
    filters[f.key] = v;
  }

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

  const rated = rate(hw, analyse(hw, cat.models, ctx));
  let results = rated;
  const query = args.positionals.join(' ').toLowerCase().trim();
  let exact = null;
  if (query) {
    exact = results.find(m => r.isExactly(m, query));
    results = exact ? [exact] : results.filter(m => r.matches(m, query));
    if (!results.length) fail(`No model matches "${r.clean(query)}". Run without a name to see them all.`);
  }
  if (!exact) results = applyFilters(results, filters);
  if (o.json) return say(JSON.stringify({ hardware: hw, catalog: { fetched: cat.fetched, source: cat.source }, context: ctx, models: results }, null, 2));

  if (interactive) {
    // The published package carries a bundled copy instead of the source.
    const source = new URL('../src/tui.js', import.meta.url);
    const { runTui } = await import(fs.existsSync(source) ? source : new URL('../dist/tui.js', import.meta.url));
    const m = await runTui({ hw, models: rated, ctx, initialFilters: filters, initialQuery: exact ? exact.name.toLowerCase() : query, initialOpen: results.length === 1 });
    if (m?.best.fits) say(`\n  ${r.bold(r.clean(m.name))}\n  ${r.cyan(r.command(m, m.best))}\n`);
    return;
  }
  showHardware(hw);
  if (exact || (query && results.length === 1)) showDetail(hw, results[0], ctx);
  else if (query || o.all) showAll(hw, results);
  else showRecommended(hw, recommend(rated, filters), results);
  showFooter(cat);
}

const paintFit = f => ({ Excellent: r.green, Good: r.cyan, Limited: r.yellow, 'Too big': r.dim })[f](f);

function showHardware(hw) {
  say(r.rule(hw.simulated ? 'WHAT-IF PC (not your real hardware)' : 'YOUR PC'));
  const row = (k, v) => tell(`  ${r.dim(r.padEnd(k, 9))} ${v}`, 12);
  profile(hw, r).forEach(([k, v]) => row(k, v));
  if (hw.diskFree != null && !hw.simulated) row('Free now', `${hw.platform !== 'darwin' && hw.ram.free != null ? `${r.mem(hw.ram.free)} RAM, ` : ''}${r.gb(hw.diskFree)} disk`);
  const guessed = [hw.ram.assumed && 'RAM speed could not be read, so 45 GB/s is assumed', hw.gpus.some(g => g.guessed) && 'this graphics card is not in the table, so its speed is guessed'].filter(Boolean);
  guessed.forEach(g => tell(r.yellow(`  ! ${g}`), 4));
  say();
}

const needs = b => r.gb(b.need);
const COLUMNS = [
  { head: 'MODEL', get: m => r.clean(m.name), max: 40 },
  { head: 'FIT', get: m => paintFit(m.fit) },
  { head: 'USE', get: m => m.uses[0], drop: 4 },
  { head: 'TOK/S', get: m => (m.best.fits ? r.speed(m.best.tps) : '-'), right: true, drop: 5 },
  { head: 'NEEDS', get: m => needs(m.best), right: true, drop: 6 },
  { head: 'SIZE', get: m => r.params(m.params), right: true, drop: 7 },
  { head: 'BY', get: m => r.clean(r.labName(m.lab)), max: 17, drop: 8 },
  { head: 'RELEASED', get: m => m.created, drop: 9 },
];

function showRecommended(hw, best, pool) {
  say(r.rule('MODELS THAT FIT YOUR PC'));
  if (!best.length) { tell(r.yellow(pool.length ? '  None of these models fit in this much memory.' : '  No model matches those filters.')); return say(); }
  r.table([{ head: '#', get: m => String(best.indexOf(m) + 1).padStart(2), max: 2, fixed: true }, ...COLUMNS], best).forEach(l => say(l));
  say();
  const top = best[0];
  say(r.rule('BEST MATCH'));
  say();
  showCard(hw, top);
  say();
  const more = pool.filter(m => m.best.fits).length - best.length;
  if (more > 0) tell(r.dim(`  ${more} more run on this PC. Use --all to see every model.`));
}

function showAll(hw, results) {
  const sorted = [...results].sort((a, b) => b.best.fits - a.best.fits || b.created.localeCompare(a.created));
  say(r.rule(`${sorted.filter(m => m.best.fits).length} OF ${sorted.length} MODELS RUN ON THIS PC (newest first)`));
  if (sorted.length) r.table(COLUMNS, sorted).forEach(l => say(l));
  else tell(r.yellow('  No model matches those filters.'));
  say();
}

function showCard(hw, m) {
  const b = m.best, row = (k, v) => `${r.dim(r.padEnd(k, 13))} ${v}`;
  r.beside([
    r.bold(r.clean(m.name)), r.dim(`by ${r.clean(r.labName(m.lab))}, ${m.created}`), '',
    row('Compatibility', r.bold(paintFit(m.fit))),
    row('Est. memory', r.gb(b.need)),
    ...(b.fits ? [row('Est. speed', `${r.speed(b.tps)} tokens/sec`), row('Quantization', `${b.name}, ${r.quality(b.bits)} quality`)] : []),
    row('Context', contextLine(hw, m)),
    row('Good for', m.uses.join(', ')),
  ], m.lab).forEach(l => say(l));
  say();
  why(hw, m).forEach(t => tell(`  ${t}`));
  if (b.fits) say(`\n  ${r.cyan(r.command(m, b))}`);
}

function showDetail(hw, m, ctx) {
  const b = m.best, moe = m.active < m.params, c = Math.min(ctx, m.context);
  say(r.rule(r.clean(m.name).toUpperCase()));
  say();
  showCard(hw, m);
  say();
  const row = (k, v) => tell(`  ${r.dim(r.padEnd(k, 14))} ${v}`, r.termWidth() >= 60 ? 17 : 4);
  row('Model size', `${r.params(m.params)}${moe ? `, ${r.params(m.active)} used per token` : ''}`);
  row('Download', r.gb(b.size));
  if (b.fits) row('Runs on', b.where === 'GPU+CPU' ? `GPU ${Math.round(b.gpuShare * 100)}%, the rest on the CPU` : b.where);
  row('Model max', `${r.ctxText(m.context)} tokens of context`);
  if (b.table) row('Lookup table', `${r.gb(b.table)}${b.fits ? (b.ssd ? ', read from your SSD' : ', kept in RAM') : ''}`);
  row('License', r.clean(m.license));
  row('Popularity', `${r.count(m.downloads)} downloads in the last month`);
  if (pageUrl(m)) row('Page', pageUrl(m));
  say();
  say(r.rule('EVERY VERSION (lower quality at the top)'));
  r.table([
    { head: 'QUANT', get: x => (x.best.name === b.name && b.fits ? r.bold(`${x.best.name} <- pick`) : x.best.name) },
    { head: 'DOWNLOAD', get: x => r.gb(x.best.size), right: true, drop: 1 },
    { head: 'NEEDS', get: x => needs(x.best), right: true, drop: 2 },
    { head: 'TOK/S', get: x => (x.best.fits ? r.speed(x.best.tps) : '-'), right: true },
    { head: 'QUALITY', get: x => r.quality(x.best.bits), drop: 4 },
    { head: 'FIT', get: x => paintFit(fitOf(hw, x.best)) },
  ], m.quants.map(q => ({ best: evalQuant(hw, m, q, c) }))).forEach(l => say(l));
  if (b.fits) {
    say();
    say(r.rule('RUN IT'));
    if (b.files === 1) say(`  Ollama      ${r.cyan(`ollama run hf.co/${m.repo}:${r.tag(b)}`)}`);
    say(`  llama.cpp   ${r.cyan(`llama-server -hf ${m.repo}:${r.tag(b)} -c ${c}`)}`);
  }
  say();
}

function showFooter(cat) {
  const age = Math.round((Date.now() - Date.parse(cat.fetched)) / 3600e3);
  const when = age < 1 ? 'just now' : age < 48 ? `${age}h ago` : `${Math.round(age / 24)} days ago`;
  if (cat.source === 'saved') tell(r.yellow(`  Offline: using a model list saved ${when}.`));
  tell(r.dim(`  Speeds are estimates (about +/-30%) for short chats. Model list: Hugging Face, ${when}.`));
  tell(r.dim('  Details: npx willitrun-ai <model>   Filters and options: npx willitrun-ai --help'));
  say();
}

main().catch(e => fail(e.message));
