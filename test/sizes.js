// Shared by the two size tests, which are separate files so they run at the same time.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createElement as h } from 'react';
import { renderToString } from 'ink';
import { App } from '../src/tui.js';
import { setFineLogos } from '../src/render.js';
import { analyse } from '../src/estimate.js';
import { makeRank } from '../src/rank.js';

const { models } = JSON.parse(fs.readFileSync(new URL('../data/snapshot.json', import.meta.url), 'utf8'));
const hw = { platform: 'win32', os: 'Windows 11 Pro', cpu: { name: 'Test CPU' }, ram: { total: 34, free: 15, bandwidth: 80 }, gpus: [], integrated: [], diskFree: 26 };
const all = analyse(hw, models, 8192);
const rank = makeRank(JSON.parse(fs.readFileSync(new URL('../data/survey.json', import.meta.url), 'utf8')))(hw);

export const checkSizes = fine => test(`every screen size fits: nothing wider or taller than the window (${fine ? 'fine' : 'ASCII'} logos)`, () => {
  setFineLogos(fine);
  const allowed = fine ? /^[\x20-\x7e\u2800-\u28ff]*$/ : /^[\x20-\x7e]*$/;
  for (const columns of [20, 30, 40, 60, 80, 97, 98, 120, 200]) for (const rows of [8, 12, 14, 22, 24, 26, 27, 34, 35, 50]) for (const initialOpen of [false, true]) {
    const out = renderToString(h(App, { hw, rank, models: all, ctx: 8192, size: { columns, rows }, initialOpen }), { columns }).replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '').split('\n');
    const at = `${columns}x${rows} open=${initialOpen}`;
    assert.ok(out.length <= rows, `${at}: ${out.length} lines`);
    if (rows >= 27 && columns >= 40 && !(initialOpen && columns < 98)) assert.ok(out.some(l => /^Rank .*of gaming PCs/.test(l)), `${at}: no ranking`);
    assert.ok(out.every(l => l.length <= columns), `${at}: ${Math.max(...out.map(l => l.length))} wide`);
    assert.ok(out.every(l => allowed.test(l)), `${at}: unexpected character`);
  }
});
