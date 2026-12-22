import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeRank, power, standing } from '../src/rank.js';
import { readTable } from '../src/build-survey.js';
import { listChips } from '../src/gpus.js';
import { buildPc, RAM } from '../page/pc.js';

const survey = JSON.parse(fs.readFileSync(new URL('../data/survey.json', import.meta.url), 'utf8')), rank = makeRank(survey), GIB = 1.073741824;

test('the card and the memory match the survey exactly', () => {
  const total = rows => rows.reduce((n, r) => n + r.at(-1), 0), ram = n => total(survey.ram.filter(r => r[0] < n)) / total(survey.ram);
  for (const n of [8, 16, 32, 64]) assert.ok(Math.abs(rank(buildPc(n, 'none')).ram.ahead - ram(n)) < 1e-9, `${n} GB`);
  const none = rank(buildPc(32, 'none')).card, shared = survey.cards.filter(c => !c[1] || c[1] === 'gt 1030');   // slower than ordinary memory, so no better than none
  assert.equal(none.none, true); assert.equal(none.ahead, 0); assert.ok(Math.abs(none.same - total(shared) / total(survey.cards)) < 1e-9);
  const best = rank(buildPc(32, 'rtx 5090')).card;
  assert.ok(Math.abs(1 - best.ahead - survey.cards.find(c => c[1] === 'rtx 5090')[2] / total(survey.cards)) < 1e-9);
});

test('more memory or a better card never ranks lower, for every PC in the picker', () => {
  const chips = ['none', ...listChips().flatMap(([, k]) => k)];
  for (const k of chips) {
    let last = -1;
    for (const n of RAM) {
      const r = rank(buildPc(n, k));
      for (const s of [r.rig, r.card, r.ram]) assert.ok(s.ahead >= 0 && s.ahead <= 1 && s.same >= 0 && s.same <= 1, `${k} ${n}`);
      assert.ok(r.rig.ahead >= last - 1e-9, `${k} with ${n} GB`); last = r.rig.ahead;
    }
  }
  const at = (n, k) => rank(buildPc(n, k)).rig.ahead;
  for (const [a, b] of [['none', 'gtx 1650'], ['gtx 1650', 'rtx 4060'], ['rtx 4060', 'rtx 5070'], ['rtx 5070', 'rtx 4090'], ['m4', 'm4 pro'], ['m4 pro', 'm4 max']]) assert.ok(at(32, a) < at(32, b), `${a} below ${b}`);
});

test('real sizes, like 31.7 GB or 8188 MB, rank the same as the round ones', () => {
  const round = rank(buildPc(32, 'rtx 4060')), real = buildPc(32, 'rtx 4060');
  real.ram.total = 31.7 * GIB; real.gpus = [{ name: 'NVIDIA GeForce RTX 4060', vram: 8.585, bandwidth: 272 }];
  assert.deepEqual(rank(real), round);
  assert.ok(power(buildPc(64, 'rtx 4060')) > power(buildPc(32, 'rtx 4060')));
});

test('the wording', () => {
  assert.equal(standing({ ahead: 0.956 }), 'Top 5%');
  assert.equal(standing({ ahead: 0.9 }), 'Top 10%');
  assert.equal(standing({ ahead: 0.899 }), 'Top 11%');
  assert.equal(standing({ ahead: 1 }), 'Top 1%');
  assert.equal(standing({ ahead: 0.412 }), 'Ahead of 41%');
  assert.equal(standing({ ahead: 0, same: 0.11 }), 'Same as 11%');
  assert.equal(standing({ ahead: 0.004 }), 'Ahead of under 1%');
});

test('a changed Steam page is refused instead of saved', () => {
  const page = ['VRAM', '8 GB', 'CHANGE', '8 GB', '60.00%', '+1.00%', 'Other', '40.00%', '-1.00%', 'Next'];
  assert.deepEqual(readTable(page, 'VRAM'), [['8 GB', 60]]);
  assert.throws(() => readTable(page, 'System RAM'), /no "System RAM" table/);
  assert.throws(() => readTable(page.with(4, '20.00%'), 'VRAM'), /adds up to 60/);
});
