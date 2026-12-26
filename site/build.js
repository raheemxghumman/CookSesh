// Bundles the join page into dist/. Run from this folder: node build.js
// (three.js, esbuild and the fonts come from the project root's node_modules.)
import { build } from 'esbuild';
import fs from 'node:fs';

fs.rmSync('dist', { recursive: true, force: true });
fs.mkdirSync('dist/assets', { recursive: true });
fs.cpSync('public', 'dist', { recursive: true });
fs.copyFileSync('../web/icon.svg', 'dist/icon.svg');
fs.copyFileSync('../node_modules/@fontsource/bagel-fat-one/files/bagel-fat-one-latin-400-normal.woff2', 'dist/assets/bagel.woff2');
fs.copyFileSync('../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', 'dist/assets/inter.woff2');

const out = await build({
  entryPoints: { main: 'src/main.js', style: 'src/style.css' }, bundle: true, minify: true, splitting: true, format: 'esm', target: 'es2022',
  outdir: 'dist/assets', entryNames: '[name]-[hash]', chunkNames: '[name]-[hash]', external: ['/assets/*'], metafile: true,
});
const file = (start) => Object.keys(out.metafile.outputs).find((f) => f.startsWith(`dist/assets/${start}-`)).replace('dist', '');
fs.writeFileSync('dist/index.html', fs.readFileSync('src/index.html', 'utf8').replace('/main.js', file('main')).replace('/style.css', file('style')));
for (const [f, { bytes }] of Object.entries(out.metafile.outputs)) console.log(`${(bytes / 1024).toFixed(0).padStart(5)} KB  ${f}`);
