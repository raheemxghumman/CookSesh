'use strict';
// Gets web/vendor ready: the browser libraries, fonts, icons and the start
// screen's 3D scene. Run by "npm run setup"; run again after changing web/3d.
//   node scripts/prepare.js --icon   also redraws web/icon.ico and icon.png from icon.svg (needs Chrome)
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const vendor = path.join(root, 'web', 'vendor');
const nm = (...p) => path.join(root, 'node_modules', ...p);

fs.mkdirSync(path.join(vendor, 'files'), { recursive: true });
for (const [from, to] of [
  [nm('@xterm/xterm/lib/xterm.js'), 'xterm.js'],
  [nm('@xterm/xterm/css/xterm.css'), 'xterm.css'],
  [nm('@xterm/addon-webgl/lib/addon-webgl.js'), 'addon-webgl.js'],
  [nm('@xterm/addon-unicode11/lib/addon-unicode11.js'), 'addon-unicode11.js'],
  [nm('@xterm/addon-search/lib/addon-search.js'), 'addon-search.js'],
]) fs.writeFileSync(path.join(vendor, to), fs.readFileSync(from, 'utf8').replace(/\/\/# sourceMappingURL=.*/g, ''));

// Fonts: Cascadia Mono for the terminal, Inter for the page, Bagel Fat One for headlines.
let css = '';
for (const weight of ['400', '700']) css += fs.readFileSync(nm('@fontsource/cascadia-mono', `${weight}.css`), 'utf8');
css = css.replace(/,\s*url\([^)]*\.woff\)\s*format\(['"]woff['"]\)/g, '').replace(/url\(\.\/files\//g, 'url(files/');
fs.writeFileSync(path.join(vendor, 'fonts.css'), css);
for (const [, f] of css.matchAll(/url\(files\/([^)]+)\)/g)) fs.copyFileSync(nm('@fontsource/cascadia-mono/files', f), path.join(vendor, 'files', f));

const inter = fs.readFileSync(nm('@fontsource-variable/inter/index.css'), 'utf8').split('@font-face').filter((f) => /inter-latin(-ext)?-wght/.test(f));
for (const f of inter) { const file = f.match(/files\/([^)'"]+)/)[1]; fs.copyFileSync(nm('@fontsource-variable/inter/files', file), path.join(vendor, 'files', file)); }
const bagel = 'bagel-fat-one-latin-400-normal.woff2';
fs.copyFileSync(nm('@fontsource/bagel-fat-one/files', bagel), path.join(vendor, 'files', bagel));
fs.writeFileSync(path.join(vendor, 'inter.css'), `${inter.map((f) => `@font-face${f.replace(/\/\*[\s\S]*?\*\//g, '')}`).join('').replace(/url\(\.\/files\//g, 'url(files/')}
@font-face{font-family:Bagel;font-display:block;src:url(files/${bagel}) format('woff2')}\n`);

const ICONS = ['users', 'gauge', 'user-plus', 'message-circle', 'monitor-up', 'monitor-x', 'monitor', 'square-terminal', 'minus', 'plus', 'maximize', 'minimize',
  'settings', 'copy', 'check', 'x', 'eye', 'lightbulb', 'ticket', 'messages-square', 'keyboard', 'crown', 'folder', 'folder-open', 'history', 'play',
  'pause', 'refresh-cw', 'link', 'send', 'radio', 'lock-keyhole', 'columns-2', 'sparkles', 'square', 'triangle-alert', 'log-out', 'hand', 'app-window',
  'arrow-right', 'sun', 'moon', 'external-link', 'search', 'download', 'mouse-pointer-click', 'smile', 'lock', 'chevron-up', 'chevron-down', 'gift',
  'door-open', 'arrow-up-right', 'flame', 'hourglass', 'pin', 'bot', 'file', 'file-diff', 'image-plus', 'mic', 'mic-off', 'phone-off', 'star', 'bell', 'bell-off',
  'thumbs-up', 'clipboard-list', 'plug'];
const icons = Object.fromEntries(ICONS.map((n) => [n, fs.readFileSync(nm('lucide-static/icons', `${n}.svg`), 'utf8').replace(/<!--[\s\S]*?-->/, '').replace(/^\s*<svg[^>]*>|<\/svg>\s*$/g, '').replace(/\s*\n\s*/g, '')]));
fs.writeFileSync(path.join(vendor, 'icons.js'), `'use strict';\nconst ICONS = ${JSON.stringify(icons)};\n`);

// The pot on the start screen: three.js and our scene in one file.
require('esbuild').buildSync({
  entryPoints: [path.join(root, 'web', '3d', 'home.js')], bundle: true, minify: true, format: 'iife', globalName: 'Home3D', target: 'chrome120',
  outfile: path.join(vendor, 'home3d.js'), legalComments: 'none', logLevel: 'error',
});

if (process.argv.includes('--icon')) drawIcon(); else console.log('web/vendor is ready');

// icon.svg at the sizes Windows asks for, packed into one .ico.
async function drawIcon() {
  const { chromium } = require('playwright-core');
  const browser = await chromium.launch({ channel: 'chrome' });
  const svg = fs.readFileSync(path.join(root, 'web', 'icon.svg'), 'utf8');
  const sizes = [16, 24, 32, 48, 64, 256];
  const pngs = [];
  for (const s of sizes) {
    const page = await browser.newPage({ viewport: { width: s, height: s } });
    await page.setContent(`<style>*{margin:0}svg{display:block;width:${s}px;height:${s}px}</style>${svg}`);
    pngs.push(await page.screenshot({ omitBackground: true }));
  }
  await browser.close();
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(sizes.length, 4);
  let offset = head.length;
  sizes.forEach((s, i) => {
    const e = 6 + 16 * i;
    head[e] = head[e + 1] = s % 256;
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(pngs[i].length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += pngs[i].length;
  });
  fs.writeFileSync(path.join(root, 'web', 'icon.ico'), Buffer.concat([head, ...pngs]));
  fs.writeFileSync(path.join(root, 'web', 'icon.png'), pngs.at(-1)); // Windows shows this one on notifications
  console.log('web/vendor, web/icon.ico and web/icon.png are ready');
}
