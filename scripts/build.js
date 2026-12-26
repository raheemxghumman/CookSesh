'use strict';
// Builds the app for this computer into dist/.
//   node scripts/build.js
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const mac = process.platform === 'darwin';
const { platform, arch } = process;

// The Mac icon format is a list of PNG pictures, each with a name for its size.
function icns(pngs) {
  const parts = Object.entries(pngs).map(([type, png]) => {
    const head = Buffer.alloc(8);
    head.write(type, 'latin1');
    head.writeUInt32BE(png.length + 8, 4);
    return Buffer.concat([head, png]);
  });
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.write('icns', 'latin1');
  head.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([head, body]);
}

(async () => {
  const need = platform === 'win32' ? ['cloudflared.exe', 'console-link.exe'] : ['cloudflared'];
  for (const f of need) if (!fs.existsSync(path.join(root, 'bin', f))) throw new Error(`bin/${f} is missing. Run "npm run setup" first.`);
  fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
  const icon = path.join(root, 'dist', 'icon.icns');
  if (mac) fs.writeFileSync(icon, icns({ ic08: fs.readFileSync(path.join(root, 'web', 'icon.png')) }));
  const { packager } = await import('@electron/packager');
  const [out] = await packager({
    dir: root, name: 'CookSesh', platform, arch, out: path.join(root, 'dist'), overwrite: true, asar: false,
    icon: mac ? icon : path.join(root, 'web', 'icon.ico'), appCopyright: 'MIT License', appBundleId: 'com.cooksesh.app', appCategoryType: 'public.app-category.developer-tools',
    extendInfo: { NSMicrophoneUsageDescription: 'For voice chat with the people in your session.' },
    ignore: [
      /^\/(test|scripts|dist|site|docs|native|plugin-src|\.github|\.claude-plugin|\.git)($|\/)/, /^\/web\/3d($|\/)/, /^\/plugin\/(server\.js|hook\.js|hooks)($|\/)/, /^\/shared\/(pot3d\.js|letters\.json)$/, /\.(pdb|map|ts)$/,
      /node-pty\/(src|deps|third_party)/, (p) => { const m = /node-pty\/prebuilds\/([^/]+)/.exec(p); return !!m && m[1] !== `${platform}-${arch}`; },
    ].reduce((all, rule) => (p) => all(p) || (rule instanceof RegExp ? rule.test(p) : rule(p)), () => false),
  });
  // Without a paid certificate: signed by nobody, which Apple's chips still require.
  if (mac) execFileSync('codesign', ['--force', '--deep', '--sign', '-', path.join(out, 'CookSesh.app')], { stdio: 'inherit' });
  console.log(`Built ${path.relative(root, out)}`);
})().catch((e) => { console.error(e.message); process.exitCode = 1; });
