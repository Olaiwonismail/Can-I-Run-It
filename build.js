// Bundles the interactive view with Ink and React into one file, so `npx`
// downloads a single small package instead of forty.
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const view = path.resolve('src/tui.js');
const result = await build({
  entryPoints: ['src/tui.js'], outfile: 'dist/tui.js', bundle: true, platform: 'node', format: 'esm', target: 'node22', minify: true, metafile: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  plugins: [{ name: 'project', setup(b) {
    b.onResolve({ filter: /^react-devtools-core$/ }, () => ({ path: 'react-devtools-core', namespace: 'empty' }));   // debugging aid, unused
    b.onLoad({ filter: /.*/, namespace: 'empty' }, () => ({ contents: 'export default {}' }));
    // Our own files ship in src, so the bundle uses them there. A copy inside it would look for its data files in dist.
    b.onResolve({ filter: /^\.\// }, a => (a.importer === view ? { path: `../src/${a.path.slice(2)}`, external: true } : null));
  } }],
});
const ours = Object.keys(result.metafile.inputs).filter(f => f.startsWith('src/') && f !== 'src/tui.js');
if (ours.length) throw new Error(`These belong outside the bundle: ${ours.join(', ')}`);
const dirs = new Set(Object.keys(result.metafile.inputs).map(f => f.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1]).filter(Boolean));
const notices = [...dirs].sort().map(d => {
  const p = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8'));
  const file = fs.readdirSync(d).find(f => /^licen[cs]e/i.test(f));
  return `${p.name} ${p.version} (${p.license})\n\n${file ? fs.readFileSync(path.join(d, file), 'utf8').trim() : ''}`;
});
fs.writeFileSync('dist/THIRD-PARTY-LICENSES.txt', notices.join(`\n\n${'-'.repeat(70)}\n\n`) + '\n');
console.log(`Bundled ${notices.length} packages, ${Math.round(fs.statSync('dist/tui.js').size / 1024)} KB.`);
