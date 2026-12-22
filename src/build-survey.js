// Refreshes data/survey.json from Valve's monthly Steam hardware survey:  npm run survey
// If the page has changed shape, it stops and keeps the numbers from last time.
import fs from 'node:fs';
import { isIntegrated, lookupApple, lookupGpu } from './gpus.js';

const text = html => html.replace(/<(script|style)[^]*?<\/\1>/g, '').replace(/<[^>]+>/g, '\n').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').split('\n').map(x => x.trim()).filter(Boolean);
/** The rows of one table on the page, as [name, percent]. */
export function readTable(lines, title) {
  let i = lines.indexOf(title);
  if (i < 0) throw new Error(`Valve's page has no "${title}" table any more.`);
  i = lines.indexOf('CHANGE', i) + 1;
  const rows = [];
  for (; /^[\d.]+%$/.test(lines[i + 1] || '') && /^[+-]?[\d.]+%$/.test(lines[i + 2] || ''); i += 3) rows.push([lines[i], parseFloat(lines[i + 1])]);
  const total = rows.reduce((n, r) => n + r[1], 0);
  if (Math.abs(total - 100) > 1.5) throw new Error(`"${title}" adds up to ${total.toFixed(1)}%, not 100%.`);
  return rows.filter(([name]) => name !== 'Other');
}
const memory = rows => rows.map(([name, s]) => [/^More/.test(name) ? 96 : /^Less/.test(name) ? 2 : parseInt(name, 10), s]);

export function readSurvey(pcPage, macPage) {
  const pc = text(pcPage), mac = text(macPage), month = pc.map(l => l.match(/Survey: (\w+ \d{4})$/)?.[1]).find(Boolean);
  if (!month) throw new Error("Valve's page doesn't say which month it is.");
  const cards = [], unknown = [];
  for (const [name, s] of readTable(pc, 'Video Card Description (Windows)')) {
    const key = lookupGpu(name)?.key;
    if (key || isIntegrated(name)) cards.push([name.replace(/^(NVIDIA GeForce|AMD) /, ''), key || null, s]); else unknown.push(`${name} ${s}%`);
  }
  const chips = readTable(mac, 'Video Card Description (OSX)').map(([name, s]) => [lookupApple(name)?.key || null, s]);
  if (cards.length < 60 || chips.length < 10) throw new Error('Too few cards were recognised.');
  return { survey: { month, cards, ram: memory(readTable(pc, 'System RAM (Windows)')), mac: { chips, ram: memory(readTable(mac, 'System RAM (OSX)')) } }, unknown };
}

if (process.argv[1]?.endsWith('build-survey.js')) {
  const get = async p => { const r = await fetch(`https://store.steampowered.com/hwsurvey/?platform=${p}&l=english`, { signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error(`Steam answered ${r.status}.`); return r.text(); };
  try {
    const { survey, unknown } = readSurvey(...await Promise.all([get('pc'), get('mac')]));
    fs.writeFileSync(new URL('../data/survey.json', import.meta.url), JSON.stringify(survey));
    console.log(`Saved the ${survey.month} Steam survey: ${survey.cards.length} graphics cards.${unknown.length ? ` Left out, not in src/gpus.js: ${unknown.join(', ')}` : ''}`);
  } catch (e) { console.error(`The Steam survey was not updated, so last time's numbers stay. ${e.message}`); process.exitCode = 1; }
}
