// The other tests run the source. People run the packed file, where the interactive view is a
// bundle in another folder, so this one packs it, unpacks it far from here and opens it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const strip = s => s.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '');

// Stands in for a terminal window, which a test does not have.
const TERMINAL = `
for (const s of [process.stdout, process.stderr]) Object.assign(s, { isTTY: true, columns: 110, rows: 30, getColorDepth: () => 24 });
Object.assign(process.stdin, { isTTY: true, setRawMode() { return this; } });
`;

test('the packed tool opens its interactive view, moves, shows details and quits', { timeout: 90000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spec2model-packed-'));
  try {
    const pack = spawnSync(`npm pack --dry-run=false --ignore-scripts=false --pack-destination "${dir}"`, { cwd: root, shell: true, encoding: 'utf8' });
    const file = fs.readdirSync(dir).find(f => f.endsWith('.tgz'));
    assert.ok(file, `nothing was packed: ${pack.stderr}`);
    assert.equal(spawnSync('tar', ['-xzf', file], { cwd: dir }).status, 0);
    const tool = path.join(dir, 'package');
    assert.ok(!fs.existsSync(path.join(tool, 'src/tui.js')), 'the source view must stay out, or the bundle is never used');
    fs.writeFileSync(path.join(dir, 'terminal.mjs'), TERMINAL);

    const env = { ...process.env, XDG_CACHE_HOME: path.join(dir, 'cache'), TERM: 'xterm-256color' };
    for (const k of ['CI', 'NO_COLOR', 'FORCE_COLOR', 'NODE_TEST_CONTEXT']) delete env[k];
    const p = spawn(process.execPath, ['--import', pathToFileURL(path.join(dir, 'terminal.mjs')).href, path.join(tool, 'bin/cli.js'), '--offline', '--ram', '32', '--gpu', 'rtx 4060'], { cwd: dir, env });
    let out = '';
    p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
    const closed = new Promise(r => p.on('close', r));
    const shows = async (want, what) => {
      for (let i = 0; i < 300 && !want.test(strip(out)) && p.exitCode === null; i++) await new Promise(r => setTimeout(r, 50));
      if (!want.test(strip(out))) { p.kill(); await closed; assert.fail(`${what}:\n${strip(out).slice(-1500)}`); }
    };
    const press = key => { out = ''; p.stdin.write(key); };
    await shows(/Recommended \d+/, 'the view did not open');
    press('\x1b[B'); await shows(/> +2 /, 'it did not move down');
    press('\x1b[C'); await shows(/> DETAILS/, 'it did not switch to the details');
    press('q');
    const code = await Promise.race([closed, new Promise(r => setTimeout(r, 8000, 'still running'))]);
    p.kill(); await closed;
    assert.equal(code, 0);
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Windows may still hold it, which must not hide the real result */ }
  }
});
