// Writes the pages people land on from a search: one per model, graphics card, Mac chip
// and memory size. Every number comes from the tool's own maths and model list.
import fs from 'node:fs';
import { evalQuant } from '../src/estimate.js';
import { chipName, listChips } from '../src/gpus.js';
import { fitOf, licenseName, recommend } from '../src/recommend.js';
import { makeRank, rankOf, cardOrder, nth, standing } from '../src/rank.js';
import { bars, headline, pcLine, pcWords } from './line.js';
import { count, ctxText, gb, labName, params, quality, speed } from '../src/render.js';
import { buildPc, cardName, cardOf, cardPath, CONTEXT, isApple, modelName, modelPath, RAM, ramPath, rated, vramPath } from './pc.js';

const REPO = 'https://github.com/Olaiwonismail/spec2model';
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const tps = t => speed(t).replace('~', '');
const list = a => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a.at(-1)}` : a[0] || '');
const STAR = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M8 .9l2.1 4.5 4.9.6-3.6 3.4.9 4.9L8 11.9l-4.3 2.4.9-4.9L1 6l4.9-.6z"/></svg>';

export function writePages({ models, fetched, survey, site, out }) {
  const day = fetched.slice(0, 10), nice = new Date(fetched).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const rank = makeRank(survey), brief = s => (s.length > 160 ? s.replace(/ [^.]*\.$/, '') : s);
  const urls = [], total = models.length, cache = new Map();
  const on = (ram, gpu) => { const k = `${ram}/${gpu}`; if (!cache.has(k)) { const hw = buildPc(ram, gpu); cache.set(k, { hw, all: rated(hw, models) }); } return cache.get(k); };
  const groups = listChips(), chips = groups.flatMap(([, k]) => k), cards = chips.filter(k => !isApple(k)), macs = chips.filter(isApple);
  const sizes = [...new Set(cards.map(k => cardOf(k).vram))].sort((a, b) => a - b).filter(v => v >= 4 && cards.filter(k => cardOf(k).vram === v).length > 1);
  const link = (root, path, text) => `<a href="${root}${path}">${esc(text)}</a>`;

  /** Title and description are cut to what a results page shows. */
  function page(path, { title, about: full, crumbs, body }) {
    const about = brief(full);
    const root = '../'.repeat(path.split('/').length - 1), url = site + path;
    const trail = [['spec2model', ''], ...crumbs];
    const data = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: trail.map(([name, p], i) => ({ '@type': 'ListItem', position: i + 1, name, item: site + p })) };
    fs.mkdirSync(new URL(path, out), { recursive: true });
    fs.writeFileSync(new URL(`${path}index.html`, out), `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(about)}">
<link rel="canonical" href="${url}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(about)}">
<meta property="og:type" content="article">
<meta property="og:url" content="${url}">
<meta property="og:site_name" content="spec2model">
<meta property="og:image" content="${site}share.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#e3e9eb">
<meta name="color-scheme" content="light">
<link rel="icon" href="${root}favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="${root}icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=JetBrains+Mono&family=Onest:wght@400;700&display=swap">
<link rel="stylesheet" href="${root}style.css">
<script type="application/ld+json">${JSON.stringify(data)}</script>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="wrap top">
  <a class="name" href="${root}">spec2model</a>
  <nav aria-label="Main">
    <a href="${root}models/"${path === 'models/' ? ' aria-current="page"' : ''}>Models</a>
    <a href="${root}gpu/"${path === 'gpu/' ? ' aria-current="page"' : ''}>PCs and Macs</a>
    <a href="${root}ranking/"${path === 'ranking/' ? ' aria-current="page"' : ''}>Ranking</a>
    <a class="star" href="${REPO}">${STAR}Star on GitHub</a>
  </nav>
</header>
<main id="main" class="wrap page">
  <nav class="crumbs small" aria-label="You are here">${trail.map(([name, p], i) => (i < trail.length - 1 ? `<a href="${root}${p}">${esc(name)}</a> <span aria-hidden="true">/</span> ` : `<span aria-current="page">${esc(name)}</span>`)).join('')}</nav>
${body(root)}
  <section class="cta" aria-labelledby="cta">
    <h2 id="cta">Check your own PC</h2>
    <p>These are estimates for a typical desktop with DDR5-5200 memory. The free command reads your real parts, and can measure the real speed.</p>
    <button type="button" class="copy" data-copy="npx spec2model"><code>npx spec2model</code><span class="tag">Copy</span></button>
    <p>Or <a href="${root}#try">let the browser check it</a>, with nothing to install.</p>
  </section>
</main>
<footer class="wrap">
  <p>spec2model is free under the MIT license. Numbers updated <time datetime="${day}">${nice}</time>.</p>
  <p><a href="${REPO}">Source on GitHub</a></p>
</footer>
<p class="hidden" role="status" id="copied"></p>
<script src="${root}copy.js" defer></script>
<script>window.va = window.va || function () { (window.vaq = window.vaq || []).push(arguments); };</script>
<script src="/_vercel/insights/script.js" defer></script>
</body>
</html>
`);
    urls.push(path);
  }
  const table = (heads, rows) => `<table class="data">\n<thead><tr>${heads.map(([t, c]) => `<th scope="col"${c ? ` class="${c}"` : ''}>${t}</th>`).join('')}</tr></thead>\n<tbody>\n${rows.map(r => `<tr>${r.map((c, i) => (i ? `<td${heads[i][1] ? ` class="${heads[i][1]}"` : ''}>${c}</td>` : `<th scope="row">${c}</th>`)).join('')}</tr>`).join('\n')}\n</tbody></table>`;
  const N = 'num', X = 'num extra', links = items => `<ul class="links">${items.map(i => `<li>${i}</li>`).join('')}</ul>`;

  // ---- one page per model -----------------------------------------------------
  const SETUPS = [[8, 'none'], [16, 'none'], [32, 'none'], [64, 'none'], [32, 'rtx 3060'], [32, 'rtx 4060'], [32, 'rtx 5060 ti'], [32, 'rtx 4070 super'], [32, 'rx 7900 xtx'], [32, 'rtx 4090'], [32, 'rtx 5090'], [16, 'm4'], [24, 'm4 pro'], [64, 'm4 max'], [128, 'm4 max']];
  const pcLink = (root, ram, gpu) => (gpu === 'none' ? `${link(root, ramPath(ram), `${ram} GB of RAM`)}, no graphics card` : isApple(gpu) ? `${link(root, cardPath(gpu), cardName(gpu))}, ${ram} GB` : `${link(root, cardPath(gpu), `${cardName(gpu)} (${cardOf(gpu).vram} GB)`)}, ${ram} GB of RAM`);
  for (const m of models) {
    const name = modelName(m), lab = labName(m.lab), at = (ram, gpu) => on(ram, gpu).all.find(x => x.id === m.id);
    const good = m.quants.filter(q => q.bits >= 4).sort((a, b) => a.bits - b.bits || a.size - b.size), four = good.filter(q => q.bits === good[0].bits);
    const usual = four.find(q => /Q4_K_M/.test(q.name)) || four.at(-1) || m.quants[0], least = m.quants.reduce((a, q) => (q.size < a.size ? q : a));
    const huge = buildPc(1e5, 'none'), need = q => { const r = evalQuant(huge, m, q, CONTEXT); return r.need - (q.table || 0); };
    const rows = SETUPS.map(([ram, gpu]) => ({ ram, gpu, x: at(ram, gpu) })), works = rows.filter(r => r.x.best.fits);
    const minRam = RAM.find(n => at(n, 'none').best.fits), ramBest = minRam && at(minRam, 'none');
    const minVram = sizes.find(v => { const k = cards.find(c => cardOf(c).vram === v); const b = at(32, k).best; return b.fits && b.where === 'GPU' && b.bits >= 4; });
    const answer = [
      `${name} needs about <strong>${gb(need(usual))} of memory</strong> in its usual ${usual.bits}-bit version. The download is ${gb(usual.size)}.`,
      usual.table ? `Part of that download, a lookup table of ${gb(usual.table)}, can stay on your drive.` : '',
      minRam ? `The smallest ordinary PC that runs it has ${minRam} GB of RAM and no graphics card, at about ${tps(ramBest.best.tps)} tokens a second${ramBest.best.bits < 4 ? ', using a heavily squeezed version with weaker answers' : ''}.`
        : works.length ? 'It is too big for a PC without a graphics card, even with 128 GB of RAM.' : `It is too big for any home PC or Mac on this page. Even its smallest version needs ${gb(need(least))}.`,
      minVram ? `To run entirely on a graphics card, the fastest way, it needs one with ${minVram} GB.` : '',
    ].filter(Boolean).join(' ');
    const near = models.filter(o => o !== m).sort((a, b) => Math.abs(Math.log(a.params / m.params)) - Math.abs(Math.log(b.params / m.params))).slice(0, 6);
    const long = `Can I run ${name}? RAM, VRAM and speed`;
    page(modelPath(m), {
      title: long.length <= 62 ? long : `Can I run ${name}?`,
      about: `${name} needs about ${gb(need(usual))} of memory (${usual.bits}-bit, ${gb(usual.size)} download). ${minRam ? `Runs from ${minRam} GB of RAM${minVram ? ` or a ${minVram} GB graphics card` : ''}.` : works.length ? 'Too big for most PCs.' : 'Too big for home PCs.'} See speeds on common PCs and Macs.`,
      crumbs: [['Models', 'models/'], [name, modelPath(m)]],
      body: root => `  <h1>Can my PC run ${esc(name)}?</h1>
  <p class="answer">${answer}</p>
  <h2>How it runs on common PCs and Macs</h2>
  ${works.length ? table([['PC'], ['Tokens a second', N], ['Memory', X], ['Version', 'extra'], ['Fit']], works.map(({ ram, gpu, x }) => [pcLink(root, ram, gpu), tps(x.best.tps), gb(x.best.need), esc(x.best.name), x.fit])) : '<p>None of the 15 setups we check can hold it.</p>'}
  ${works.length && works.length < rows.length ? `<p class="small">Too small for it: ${list(rows.filter(r => !r.x.best.fits).map(r => (r.gpu === 'none' ? `${r.ram} GB of RAM alone` : `${esc(cardName(r.gpu))} with ${r.ram} GB`)))}.</p>` : ''}
  <p class="small">15 or more tokens a second is Excellent, 6 or more is Good and about as fast as you read. Estimates, usually within about 30%, for short chats.</p>
  <h2>Which file to download</h2>
  <p>Start with <strong>${esc(usual.name)}</strong>. Smaller files run faster and in less memory, but answer less accurately.</p>
  ${table([['Version'], ['Quality'], ['Download', N], ['Memory needed', N]], m.quants.map(q => [esc(q.name), quality(q.bits), gb(q.size), gb(need(q))]))}
  <h2>About the model</h2>
  <dl class="facts">
    <div><dt>Made by</dt><dd>${esc(lab)}</dd></div>
    <div><dt>Released</dt><dd>${m.created}</dd></div>
    <div><dt>Size</dt><dd>${params(m.params)} parameters${m.active < m.params ? `, ${params(m.active)} active for each token, so it is faster than its size suggests` : ''}</dd></div>
    <div><dt>Context</dt><dd>${ctxText(m.context)} tokens at most. The numbers here are for ${ctxText(Math.min(CONTEXT, m.context))}</dd></div>
    <div><dt>Good for</dt><dd>${esc(m.uses.join(', '))}</dd></div>
    <div><dt>License</dt><dd>${esc(licenseName(m.license))}</dd></div>
    <div><dt>Popularity</dt><dd>${count(m.downloads)} downloads a month</dd></div>
    <div><dt>Files</dt><dd><a href="https://huggingface.co/${esc(m.repo)}">${esc(m.repo)}</a>, for Ollama, LM Studio and llama.cpp</dd></div>
  </dl>
  <h2>Models of a similar size</h2>
  ${links(near.map(o => `${link(root, modelPath(o), modelName(o))} <span class="small">${params(o.params)}</span>`))}`,
    });
  }

  const place = s => `in the ${link('../../', 'ranking/', standing(s))}`;
  // ---- one page per graphics card and Mac chip ----------------------------------
  const modelRows = (root, xs) => xs.map(m => [`${link(root, modelPath(m), modelName(m))} <span class="small">${esc(labName(m.lab))}</span>`, tps(m.best.tps), gb(m.best.need), `${esc(m.best.name)}, ${gb(m.best.size)}`, m.fit]);
  const MODEL_HEADS = [['Model'], ['Tokens a second', N], ['Memory', X], ['Download', 'extra'], ['Fit']];
  const onCard = all => all.filter(m => m.best.fits && m.best.where === 'GPU' && m.best.bits >= 4 && !(m.best.table && !m.best.ssd));
  const biggest = xs => xs.reduce((a, m) => (!a || m.params > a.params ? m : a), null);
  for (const [group, keys] of groups) for (const k of keys) {
    const mac = isApple(k), name = cardName(k), card = cardOf(k);
    const main = !mac ? 32 : /max/.test(k) ? 64 : /ultra/.test(k) ? 96 : /pro/.test(k) && !/^a/.test(k) ? 24 : /^a/.test(k) ? 8 : 16;
    const { all } = on(main, k), best = recommend(all), fits = all.filter(m => m.best.fits), whole = mac ? [] : onCard(all), big = biggest(whole), top = best[0];
    const others = (mac ? (/^a/.test(k) ? [8] : /max|ultra/.test(k) ? [32, 64, 96, 128] : /pro/.test(k) ? [16, 24, 32, 48, 64] : [8, 16, 24, 32]) : [16, 32, 64, 128]).map(n => ({ n, r: on(n, k).all }));
    // closest in memory and speed; for Macs, the neighbours in the line-up
    const apart = o => (mac ? Math.abs(keys.indexOf(o) - keys.indexOf(k)) : 2 * Math.abs(Math.log(cardOf(o).vram / card.vram)) + Math.abs(Math.log(cardOf(o).bandwidth / card.bandwidth)));
    const siblings = keys.filter(o => o !== k).sort((a, b) => apart(a) - apart(b)).slice(0, 6);
    const answer = !top ? `None of the ${total} current models fit ${esc(name)} with ${main} GB of memory.`
      : [`With ${mac ? `an ${esc(name)} and ${main} GB of memory` : `an ${esc(name)} (${card.vram} GB) and ${main} GB of RAM`}, <strong>${fits.length} of ${total}</strong> current open models run.`,
        `The best match is ${esc(modelName(top))}, at about ${tps(top.best.tps)} tokens a second.`,
        mac ? 'The graphics share the Mac’s memory, so more memory means bigger models, not faster ones.'
          : big ? `The biggest one that fits entirely on the card is ${esc(modelName(big))}, at about ${tps(big.best.tps)}. Anything larger is split with your normal memory and slows down.` : `The card's ${card.vram} GB is too little for current models, so they run from your normal memory instead.`,
        `For running AI, it’s ${place(rank(buildPc(main, k)).card)} of ${mac ? 'Macs' : 'graphics cards'} on Steam.`].join(' ').replace(/an (Radeon|GTX)/, 'a $1');
    page(cardPath(k), {
      title: `Best local AI models for ${name}${mac ? '' : ` (${card.vram} GB)`}`,
      about: top ? `${fits.length} of ${total} current open models run on ${mac ? `${name} with ${main} GB` : `${name} (${card.vram} GB VRAM) with ${main} GB of RAM`}. Best match: ${modelName(top)} at about ${tps(top.best.tps)} tokens a second. See speeds and files.` : `Which open AI models run on ${name}, with memory and speed for each.`,
      crumbs: [['PCs and Macs', 'gpu/'], [name, cardPath(k)]],
      body: root => `  <h1>The best local AI models for ${esc(name)}</h1>
  <p class="answer">${answer}</p>
  ${best.length ? `<h2>What to run with ${main} GB of ${mac ? 'memory' : 'RAM'}</h2>\n  ${table(MODEL_HEADS, modelRows(root, best))}` : ''}
  <p class="small">15 or more tokens a second is Excellent, 6 or more is Good and about as fast as you read. ${mac || card.bench ? (mac && !on(main, k).hw.ram.bench ? 'Estimated from the chip’s memory speed.' : 'Scaled from published llama.cpp benchmarks.') : 'Estimated from the card’s memory speed.'}</p>
  ${whole.length ? `<h2>What fits entirely on the card</h2>\n  <p>These run at full speed and leave your normal memory free.</p>\n  ${table(MODEL_HEADS, modelRows(root, recommend(whole)))}` : ''}
  ${others.length > 1 ? `<h2>${mac ? 'How much memory to get' : 'Does more RAM help?'}</h2>\n  ${table([[mac ? 'Memory' : 'RAM'], ['Models that run', N], ['Rated Excellent', N], ['Best match']], others.map(({ n, r }) => { const b = recommend(r)[0]; return [`${n} GB`, r.filter(m => m.best.fits).length, r.filter(m => m.fit === 'Excellent').length, b ? link(root, modelPath(b), modelName(b)) : 'None']; }))}` : ''}
  <h2>Compare with</h2>
  ${links([...siblings.map(o => link(root, cardPath(o), cardName(o))), ...(card && sizes.includes(card.vram) ? [link(root, vramPath(card.vram), `Every ${card.vram} GB card`)] : [])])}`,
    });
  }

  // ---- by memory size -----------------------------------------------------------
  for (const n of RAM) {
    const { all } = on(n, 'none'), best = recommend(all), fits = all.filter(m => m.best.fits), top = best[0];
    page(ramPath(n), {
      title: `Best local LLMs for ${n} GB of RAM, no graphics card`,
      about: `${fits.length} of ${total} current open models run on a PC with ${n} GB of RAM and no graphics card.${top ? ` Best match: ${modelName(top)} at about ${tps(top.best.tps)} tokens a second.` : ''}`,
      crumbs: [['PCs and Macs', 'gpu/'], [`${n} GB of RAM`, ramPath(n)]],
      body: root => `  <h1>The best local AI models for ${n} GB of RAM</h1>
  <p class="answer">Without a graphics card, a PC with ${n} GB of RAM can run <strong>${fits.length} of ${total}</strong> current open models. ${top ? `The best match is ${esc(modelName(top))}, at about ${tps(top.best.tps)} tokens a second.` : ''} About ${Math.round(on(n, 'none').hw.ram.total / 1.073741824 - (on(n, 'none').hw.ram.total - Math.min(8, Math.max(2.5, on(n, 'none').hw.ram.total * 0.2))) / 1.073741824)} GB is kept back for the system, so a model can use the rest.</p>
  <h2>What to run</h2>
  ${table(MODEL_HEADS, modelRows(root, best))}
  <p class="small">For DDR5-5200 memory in a desktop. Thin laptops can be up to twice as slow, and older DDR4 is slower too.</p>
  <h2>What a graphics card would add</h2>
  ${table([['With'], ['Models rated Excellent', N], ['Best match']], [['none', 'No graphics card'], ...['rtx 3060', 'rtx 4060', 'rtx 5060 ti', 'rtx 4090'].map(k => [k, `${cardName(k)} (${cardOf(k).vram} GB)`])].map(([k, t]) => { const r = on(n, k).all, b = recommend(r)[0]; return [k === 'none' ? t : link(root, cardPath(k), t), r.filter(m => m.fit === 'Excellent').length, b ? link(root, modelPath(b), modelName(b)) : 'None']; }))}
  <h2>Other memory sizes</h2>
  ${links(RAM.filter(o => o !== n).map(o => link(root, ramPath(o), `${o} GB of RAM`)))}`,
    });
  }
  for (const v of sizes) {
    const same = cards.filter(k => cardOf(k).vram === v).sort((a, b) => cardOf(b).bandwidth - cardOf(a).bandwidth), slow = same.at(-1), fast = same[0];
    const whole = recommend(onCard(on(32, slow).all)), count_ = onCard(on(32, slow).all).length, top = whole[0];
    const range = m => { const s = [slow, fast].map(k => { const hw = on(32, k).hw; return tps(evalQuant(hw, m, m.quants.find(q => q.name === m.best.name), Math.min(CONTEXT, m.context)).tps); }); return s[0] === s[1] ? s[0] : `${s[0]} to ${s[1]}`; };
    page(vramPath(v), {
      title: `Best local LLMs for ${v} GB of VRAM`,
      about: `${count_} of ${total} current open models fit entirely in ${v} GB of VRAM.${top ? ` Best match: ${modelName(top)}.` : ''} See the speed on every ${v} GB graphics card.`,
      crumbs: [['PCs and Macs', 'gpu/'], [`${v} GB of VRAM`, vramPath(v)]],
      body: root => `  <h1>The best local AI models for ${v} GB of VRAM</h1>
  <p class="answer">A graphics card with ${v} GB of memory can hold <strong>${count_} of ${total}</strong> current open models entirely, which is the fastest way to run them.${top ? ` The best match is ${esc(modelName(top))}, at ${range(top)} tokens a second depending on the card.` : ''} Bigger models still run if they are split with your normal memory, but slower.</p>
  <h2>What fits entirely in ${v} GB</h2>
  ${whole.length ? table([['Model'], ['Tokens a second', N], ['Memory', X], ['Download', 'extra']], whole.map(m => [`${link(root, modelPath(m), modelName(m))} <span class="small">${esc(labName(m.lab))}</span>`, range(m), gb(m.best.need), `${esc(m.best.name)}, ${gb(m.best.size)}`])) : '<p>Nothing current fits entirely.</p>'}
  <p class="small">The range runs from ${esc(cardName(slow))} to ${esc(cardName(fast))}, the slowest and fastest cards here.</p>
  <h2>Cards with ${v} GB, fastest first</h2>
  ${table([['Card'], ['Memory speed', N], ['Best match with 32 GB of RAM']], same.map(k => { const b = recommend(on(32, k).all)[0]; return [link(root, cardPath(k), cardName(k)), `${cardOf(k).bandwidth} GB/s`, b ? `${link(root, modelPath(b), modelName(b))}, ${tps(b.best.tps)} tokens a second` : 'None']; }))}
  <h2>Other sizes</h2>
  ${links(sizes.filter(o => o !== v).map(o => link(root, vramPath(o), `${o} GB of VRAM`)))}`,
    });
  }

  // ---- the two lists --------------------------------------------------------------
  const byName = [...models].sort((a, b) => modelName(a).localeCompare(modelName(b), 'en', { numeric: true }));
  const smallest = m => RAM.find(n => on(n, 'none').all.find(x => x.id === m.id).best.fits);
  page('models/', {
    title: `Can I run it? RAM and VRAM for ${total} open AI models`,
    about: `How much memory each of the ${total} newest and most used open AI models needs, and the smallest PC that runs it. Updated ${nice}.`,
    crumbs: [['Models', 'models/']],
    body: root => `  <h1>How much memory each AI model needs</h1>
  <p class="answer">The ${total} newest and most used open models. Pick one to see its speed on common PCs and Macs, and which file to download.</p>
  ${table([['Model'], ['Size', X], ['Runs from, without a graphics card', N], ['License', 'extra']], byName.map(m => { const n = smallest(m); return [`${link(root, modelPath(m), modelName(m))} <span class="small">${esc(labName(m.lab))}</span>`, params(m.params), n ? `${n} GB of RAM` : 'Too big', esc(licenseName(m.license))]; }))}`,
  });
  page('gpu/', {
    title: 'Best local AI models for your graphics card, Mac or RAM',
    about: `Pick your graphics card, Mac chip or memory size to see which of ${total} current open AI models run on it, and how fast.`,
    crumbs: [['PCs and Macs', 'gpu/']],
    body: root => `  <h1>Which AI models run on your PC or Mac</h1>
  <p class="answer">Pick your graphics card or Mac chip. Without a separate card, pick your RAM.</p>
  <h2>By RAM, without a graphics card</h2>
  ${links(RAM.map(n => link(root, ramPath(n), `${n} GB of RAM`)))}
  <h2>By graphics card memory</h2>
  ${links(sizes.map(v => link(root, vramPath(v), `${v} GB of VRAM`)))}
  ${groups.map(([g, keys]) => `<h2>${g}</h2>\n  ${links(keys.map(k => link(root, cardPath(k), cardName(k))))}`).join('\n  ')}`,
  });

  // ---- the ranking
  const rows = survey.cards.filter(c => c[1]), owned = new Map();
  for (const [, k, s] of rows) owned.set(k, (owned.get(k) || 0) + s);
  const ordered = [...owned].map(([k, s]) => ({ k, s, at: rankOf(survey.cards, k) })).sort((a, b) => cardOrder(b.k) - cardOrder(a.k) || cardOf(b.k).bandwidth - cardOf(a.k).bandwidth), tenth = ordered.filter(c => c.at.ahead >= 0.9);
  const noCard = survey.cards.filter(c => !c[1]).reduce((n, c) => n + c[2], 0), pct = n => `${n < 10 ? n.toFixed(1) : Math.round(n)}%`;
  const amounts = [...new Set(survey.ram.map(r => r[0]))].filter(n => [8, 16, 24, 32, 48, 64, 96].includes(n)).sort((a, b) => b - a);
  const macRows = survey.mac.chips.filter(c => c[0]).map(([k, s]) => ({ k, s, r: rank(buildPc(16, k)).card })).sort((a, b) => b.r.ahead - a.r.ahead);
  const sample = (n, k) => [`${link('../', k === 'none' ? ramPath(n) : cardPath(k), k === 'none' ? 'No graphics card' : cardName(k))}, ${n} GB`, rank(buildPc(n, k)).rig];
  page('ranking/', {
    title: 'PC and GPU percentile ranking for local AI',
    about: `See which percentile your graphics card, memory and whole PC are in among PCs surveyed worldwide, ordered by how well they run AI. From the ${survey.month} Steam survey.`,
    crumbs: [['Ranking', 'ranking/']],
    body: root => `  <h1>Which percentile is your PC in?</h1>
  <p class="answer">The 90th percentile beats 90% of surveyed PCs at running AI. A graphics card needs about ${Math.min(...tenth.map(c => cardOf(c.k).vram))} GB of fast memory to get there, like the ${esc(cardName(tenth.at(-1).k))}. For memory, 64 GB puts you in the ${nth(rank(buildPc(64, 'none')).ram)}. <a href="${root}#try">Check where yours stands</a>.</p>
  <h2>Percentiles of common PCs</h2>
  ${bars([[64, 'rtx 5090'], [32, 'rtx 4090'], [64, 'm4 max'], [32, 'rtx 5070'], [32, 'rtx 3060'], [32, 'rtx 4060'], [16, 'rtx 4060'], [16, 'gtx 1650'], [16, 'm4'], [16, 'none']].map(([n, k]) => sample(n, k)).sort((a, b) => b[1].ahead - a[1].ahead))}
  <h2>Graphics cards, best for AI first</h2>
  ${table([['Card'], ['Percentile', N], ['Card memory', N], ['Memory speed', X], ['Share of PCs', X]], [...ordered.map(c => [link(root, cardPath(c.k), cardName(c.k)), nth(c.at), `${cardOf(c.k).vram} GB`, `${cardOf(c.k).bandwidth} GB/s`, pct(c.s)]), ['No separate card', nth(rankOf(survey.cards, null)), 'Shared', '', pct(noCard)]])}
  <h2>Memory (RAM)</h2>
  ${table([['Amount'], ['Percentile', N], ['Share of PCs', N]], amounts.map(n => [n === 96 ? 'More than 64 GB' : link(root, ramPath(n), `${n} GB`), nth(rank(buildPc(n, 'none')).ram), pct(survey.ram.filter(r => r[0] === n).reduce((a, r) => a + r[1], 0))]))}
  <h2>Mac chips, among Macs</h2>
  ${table([['Chip'], ['Percentile', N], ['Share of Macs', N]], macRows.map(c => [link(root, cardPath(c.k), cardName(c.k)), nth(c.r), pct(c.s)]))}
  <h2>How this is worked out</h2>
  <p>No one has a list of every PC in the world. The closest is <a href="https://store.steampowered.com/hwsurvey/">Valve’s monthly survey</a> of people who use Steam, and this page uses the one from ${survey.month}. Those are mostly gaming PCs, so against every PC, office laptops included, yours would stand higher.</p>
  <p>Cards are ordered by how fast they run small to very large AI models, which depends on how much memory they have and how fast it is. It isn’t a ranking for games. Cards too rare for Valve to list are left out, about ${Math.round(100 - survey.cards.reduce((n, c) => n + c[2], 0))}% of PCs.</p>
  <p>Valve doesn’t say which card goes with how much memory, so the standing of a whole PC is an estimate, and can be off by several points. The card and memory standings come straight from its numbers.</p>`,
  });

  if (new Set(urls).size !== urls.length) throw new Error(`Two pages share an address: ${urls.filter((u, i) => urls.indexOf(u) !== i)}`);
  // ---- what the front page links to and shows before its script runs
  const popular = [...models].filter(m => smallest(m)).sort((a, b) => b.downloads - a.downloads).slice(0, 12);
  const example = on(16, 'none').all, shown = recommend(example);
  const first = rank(buildPc(16, 'none'));
  return { urls, day, nice, rank: pcLine(first), rankWords: pcWords(first, ''), rankTitle: headline(first),
    count: `${example.filter(m => m.best.fits).length} of ${total} current models fit. These ${shown.length} suit it best.`,
    rows: shown.map(m => `<div class="still"><span class="row"><span class="model-name"><a href="${modelPath(m)}">${esc(modelName(m))}</a><small>${esc(labName(m.lab))}</small></span><span class="num">${gb(m.best.need)}</span><span class="num speed">${tps(m.best.tps)}</span><span class="fit">${m.fit}</span></span></div>`).join('\n'),
    popular: links(popular.map(m => link('', modelPath(m), modelName(m)))),
    hardware: links([...[8, 16, 32, 64].map(n => link('', ramPath(n), `${n} GB of RAM`)), ...[8, 12, 16, 24].filter(v => sizes.includes(v)).map(v => link('', vramPath(v), `${v} GB of VRAM`)), ...['rtx 3060', 'rtx 4060', 'rtx 4070', 'rtx 4090', 'rx 7900 xtx', 'm4', 'm4 pro'].filter(k => chips.includes(k)).map(k => link('', cardPath(k), cardName(k)))]),
  };
}
