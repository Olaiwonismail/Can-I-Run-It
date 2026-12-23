#!/usr/bin/env node
import { parseArgs } from 'node:util';
import fs from 'node:fs';
import { detect, override } from '../src/hardware.js';
import { ageOf, findModels, loadCatalog } from '../src/catalog.js';
import { analyse, evalQuant } from '../src/estimate.js';
import { tidyQuery } from '../src/hub.js';
import { applyFilters, describe, FILTERS, fitOf, licenseName, nowOf, profile, rate, recommend, starNote, why } from '../src/recommend.js';
import { pageUrl } from '../src/open.js';
import { fallback, loadMeasured, measureSpeed, saveMeasured } from '../src/measure.js';
import { makeRank, nth, standing } from '../src/rank.js';
import * as r from '../src/render.js';

const HELP = `
Usage: npx spec2model [model] [options]

In a terminal this opens an interactive view. Piped output, or --plain, prints a report.

  npx spec2model              check this PC against the latest open models
  npx spec2model qwen         only models matching "qwen"
  npx spec2model qwen3.5-9b   full details for one model
  npx spec2model llama3.1:8b  any other model, looked up on Hugging Face (a link works too)

Filters:
  --task <use>     general, coding, reasoning, images, agents or medical
  --size <size>    small (up to 9B), medium (9B to 40B) or large
  --fit <fit>      excellent, good (or better) or limited (or better)
  --license <type> open (open source) or custom (read the terms)

Options:
  --search <name>  look through all of Hugging Face, not only the latest models
  --all            list every model, including the ones that will not fit
  --ctx <tokens>   conversation length to plan for (default 8192)
  --measure        test this PC's real speed with a model you already have in Ollama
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

/** Ends the run by itself: quitting on the spot while a connection closes crashes Node on Windows. */
const STOP = Symbol('stop'), oops = msg => { console.error(`\n  ${r.red('Error:')} ${msg}\n`); process.exitCode = 1; };
const fail = msg => { oops(msg); throw STOP; };
const say = (s = '') => console.log(s);
/** Prose: wrapped to the terminal. Commands and tables use say() so they stay copyable. */
const tell = (s, indent) => say(r.wrapColored(s, r.termWidth(), indent));

async function main() {
  r.setColor(undefined);
  let args;
  try {
    args = parseArgs({ allowPositionals: true, options: {
      all: { type: 'boolean' }, search: { type: 'string' }, ctx: { type: 'string' }, json: { type: 'boolean' }, plain: { type: 'boolean' }, ascii: { type: 'boolean' }, measure: { type: 'boolean' }, refresh: { type: 'boolean' }, offline: { type: 'boolean' },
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
  let hw, cat, tested, untested;
  try {
    [hw, cat] = await Promise.all([detect({ refresh: o.refresh }), loadCatalog({ refresh: o.refresh, offline: o.offline, onProgress: m => status(`Fetching the latest models: ${m}`) })]);
    hw = override({ ...hw, measured: loadMeasured(hw) }, what);
    if (o.measure) {
      try {
        tested = await measureSpeed(hw, { models: cat.models, onStep: s => status(`Speed test: ${s}`) });
        hw.measured = saveMeasured(hw, tested);
      } catch (e) { untested = `${r.clean(e.message)} ${fallback(hw)}`; }
    }
  } catch (e) { status(''); fail(e.message); }
  if (process.stderr.isTTY && !o.json) process.stderr.write('\r\x1b[2K');

  const judge = models => rate(hw, analyse(hw, models, ctx)).map(m => ({ ...m, low: nowOf(hw, m.best).short }));
  const rated = judge(cat.models);
  let rank = null;
  try { rank = makeRank(JSON.parse(fs.readFileSync(new URL('../data/survey.json', import.meta.url), 'utf8')))(hw); } catch { /* a missing ranking is no reason to stop */ }
  if (untested && !interactive) process.stderr.write(`  ${untested}\n\n`);
  let results = rated;
  const typed = [o.search, ...args.positionals].filter(Boolean).join(' ').trim(), query = tidyQuery(typed).toLowerCase();
  let exact = null, found = [];
  if (query) {
    const known = results.filter(m => r.matches(m, query));
    if (o.search || !known.length) {                            // not one of the latest, so look further
      status(`Looking for "${r.clean(query)}" on Hugging Face...`);
      try { found = judge(await findModels(typed, { known, offline: o.offline })); }
      catch (e) { if (process.stderr.isTTY) status(''); if (!known.length) fail(`"${r.clean(query)}" is not one of the latest models. ${e.message}`); process.stderr.write(`  ${e.message}\n\n`); }
      if (process.stderr.isTTY && !o.json) process.stderr.write('\r\x1b[2K');
    }
    results = [...known, ...found];
    exact = results.find(m => r.isExactly(m, query));
    if (exact) { results = [exact]; found = found.filter(m => m === exact); }
    if (!results.length) fail(`No model called "${r.clean(query)}" here or on Hugging Face. Check the spelling, or paste its Hugging Face link.`);
  }
  if (!exact) results = applyFilters(results, filters);
  if (o.json) return say(JSON.stringify({ hardware: hw, rank, catalog: { fetched: cat.fetched, source: cat.source }, context: ctx, models: results }, null, 2));

  if (interactive) {
    // The published package carries a bundled copy instead of the source.
    const source = new URL('../src/tui.js', import.meta.url);
    const { runTui } = await import(fs.existsSync(source) ? source : new URL('../dist/tui.js', import.meta.url));
    await runTui({ rank, initialNotice: untested, saved: cat.source === 'saved' ? `offline, model list from ${ageOf(cat)}` : '', hw, models: rated, ctx, find: (q, more) => findModels(q, { ...more, offline: o.offline }), initialFound: found, initialFilters: filters, initialQuery: exact ? exact.name.toLowerCase() : query, initialOpen: results.length === 1 });
    return;
  }
  if (tested) tell(r.green(`  Measured ${r.speed(tested.tps)} tokens/s with ${r.clean(tested.name)}.${tested.factor ? ' Speeds below are adjusted to it.' : ''}\n`));
  showHardware(hw, rank);
  if (exact || (query && results.length === 1)) showDetail(hw, results[0], ctx);
  else if (query || o.all) showAll(hw, results, found.length);
  else showRecommended(hw, recommend(rated, filters), results);
  showFooter(cat);
}

const paintFit = f => ({ Excellent: r.green, Good: r.cyan, Limited: r.yellow, 'Too big': r.dim })[f](f);

function showHardware(hw, rank) {
  say(r.rule(hw.simulated ? 'WHAT-IF PC (not your real hardware)' : 'YOUR PC'));
  const row = (k, v) => tell(`  ${r.dim(r.padEnd(k, 9))} ${v}`, 12);
  profile(hw, r).forEach(([k, v]) => row(k, v));
  if (hw.diskFree != null && !hw.simulated) row('Free now', `${hw.platform !== 'darwin' && hw.ram.free != null ? `${r.mem(hw.ram.free)} RAM, ` : ''}${r.gb(hw.diskFree)} disk`);
  if (rank) {
    const own = rank.mac ? ' among Macs' : '', card = rank.card.none ? 'no separate graphics card' : `${rank.mac ? 'chip' : 'graphics card'} ${nth(rank.card)}`;
    row('Rank', `${r.bold(standing(rank.rig))} for AI performance (${card}, memory ${nth(rank.ram)}${own})`);
    row('', r.dim(`Steam survey, ${rank.month}. Full list: https://spec2model-docs.vercel.app/ranking/`));
  }
  const guessed = [hw.ram.timed && `this PC does not report its RAM speed, so it was timed: about ${hw.ram.bandwidth} GB/s`, hw.ram.assumed && (hw.unified ? `this chip is not in the table yet, so ${hw.ram.bandwidth} GB/s memory is assumed` : `RAM speed could not be read, so ${hw.ram.bandwidth} GB/s is assumed`), hw.gpus.some(g => g.guessed) && 'this graphics card is not in the table, so its speed is guessed'].filter(Boolean);
  guessed.forEach(g => tell(r.yellow(`  ! ${g}`), 4));
  say();
}

const needs = b => r.gb(b.need);
const COLUMNS = [
  { head: 'MODEL', get: m => r.clean(m.name), max: 40 },
  { head: 'FIT', get: m => paintFit(m.fit) + (m.low ? r.yellow(' *') : '') },
  { head: 'USE', get: m => m.uses[0], drop: 4 },
  { head: 'TOK/S', get: m => (m.best.fits ? r.speed(m.best.tps) : '-'), right: true, drop: 5 },
  { head: 'NEEDS', get: m => needs(m.best), right: true, drop: 6 },
  { head: 'SIZE', get: m => r.params(m.params), right: true, drop: 7 },
  { head: 'LICENSE', get: m => r.clean(licenseName(m.license)), max: 20, drop: 7.5 },
  { head: 'BY', get: m => r.clean(r.labName(m.lab)), max: 17, drop: 8 },
  { head: 'RELEASED', get: m => m.created, drop: 9 },
];

const showNote = (hw, list) => { const note = starNote(hw, list); if (note) tell(r.yellow(`  ${note}`)); };

function showRecommended(hw, best, pool) {
  say(r.rule('MODELS THAT FIT YOUR PC'));
  if (!best.length) { tell(r.yellow(pool.length ? '  None of these models fit in this much memory.' : '  No model matches those filters.')); return say(); }
  r.table([{ head: '#', get: m => String(best.indexOf(m) + 1).padStart(2), max: 2, fixed: true }, ...COLUMNS], best).forEach(l => say(l));
  showNote(hw, best);
  say();
  const top = best[0];
  say(r.rule('BEST MATCH'));
  say();
  showCard(hw, top);
  say();
  const more = pool.filter(m => m.best.fits).length - best.length;
  if (more > 0) tell(r.dim(`  ${more} more run on this PC. Use --all to see every model.`));
}

function showAll(hw, results, found) {
  const sorted = found ? results : [...results].sort((a, b) => b.best.fits - a.best.fits || b.created.localeCompare(a.created));
  say(r.rule(`${sorted.filter(m => m.best.fits).length} OF ${sorted.length} MODELS RUN ON THIS PC (${found ? 'closest name' : 'newest'} first)`));
  if (sorted.length) { r.table(COLUMNS, sorted).forEach(l => say(l)); showNote(hw, sorted); }
  else tell(r.yellow('  No model matches those filters.'));
  say();
}

function showCard(hw, m) {
  const about = describe(hw, m), row = ([k, , v, tone]) => `${r.dim(r.padEnd(k, 13))} ${tone ? r.clean(v).replace(/^[^,]+/, x => r.bold(paintFit(tone)).replace(tone, x)) : r.clean(v)}`;
  r.beside([r.bold(r.clean(m.name)), r.dim(`by ${r.clean(r.labName(m.lab))}, ${m.created}`), '', ...about.main.map(row), '', ...about.about.map(row)], m.lab).forEach(l => say(l));
  say();
  about.context.forEach(x => tell(`  ${row(x)}`, 16));
  say();
  say(`  ${r.bold(m.best.fits ? 'Why this fit:' : 'Why it will not run:')}`);
  why(hw, m).forEach(t => tell(`  - ${t}`, 4));
  say();
  if (about.running.length) {
    say(`  ${r.bold('While it runs:')}`);
    about.running.forEach(t => tell(`  - ${t}`, 4));
    say();
  }
  about.more.forEach(x => tell(`  ${row(x)}`, 16));
  if (pageUrl(m)) say(`  ${r.dim(r.padEnd('Page', 13))} ${pageUrl(m)}`);
}

function showDetail(hw, m, ctx) {
  const b = m.best, c = Math.min(ctx, m.context);
  say(r.rule(r.clean(m.name).toUpperCase()));
  say();
  showCard(hw, m);
  say();
  say(r.rule('EVERY VERSION (lower quality at the top)'));
  r.table([
    { head: 'QUANT', get: x => (x.best.name === b.name && b.fits ? r.bold(`${x.best.name} <- pick`) : x.best.name) },
    { head: 'FILE SIZE', get: x => r.gb(x.best.size), right: true, drop: 1 },
    { head: 'NEEDS', get: x => needs(x.best), right: true, drop: 2 },
    { head: 'TOK/S', get: x => (x.best.fits ? r.speed(x.best.tps) : '-'), right: true },
    { head: 'QUALITY', get: x => r.quality(x.best.bits), drop: 4 },
    { head: 'FIT', get: x => paintFit(fitOf(hw, x.best)) },
  ], m.quants.map(q => ({ best: evalQuant(hw, m, q, c) }))).forEach(l => say(l));
  say();
}

function showFooter(cat) {
  const when = ageOf(cat);
  if (cat.source === 'saved') tell(r.yellow(`  ${cat.error ? 'Could not reach Hugging Face' : 'Offline'}: using the model list saved ${when}.`));
  tell(r.dim(`  Speeds are for short chats. "Speed source" in a model's details says how sure each one is. Model list: Hugging Face, ${when}.`));
  tell(r.dim('  Details: npx spec2model <model>   Filters and options: npx spec2model --help'));
  say();
}

main().catch(e => { if (e !== STOP) oops(e.message); });
