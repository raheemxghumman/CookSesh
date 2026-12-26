'use strict';
// One-time setup after "npm install": fetches the tool that makes the public
// link (cloudflared, from Cloudflare's own releases, checked against a known
// fingerprint), prepares web/vendor, and on Windows builds the small helper that
// reads the window of a chat that is already running.
//   node scripts/setup.js --soft   never fails the install; says what is missing instead
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const VERSION = '2026.12.2';
const TOOLS = {
  'darwin-arm64': { file: 'cloudflared', asset: 'cloudflared-darwin-arm64.tgz', sha256: '9a01239dc2fbdb1af4b7ea7230db612069ae2e6a2ca4466ee70e18b04b7156e3' },
  'darwin-x64': { file: 'cloudflared', asset: 'cloudflared-darwin-amd64.tgz', sha256: 'f64432dc7b116f78f70853900cc2bb2fd8bc2d9b38acd704b23dcdce2cacfa97' },
  'win32-x64': { file: 'cloudflared.exe', asset: 'cloudflared-windows-amd64.exe', sha256: '6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264' },
};
const root = path.join(__dirname, '..');
const soft = process.argv.includes('--soft');
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

async function getTool() {
  const tool = TOOLS[`${process.platform}-${process.arch}`];
  if (process.env.COOKSESH_SKIP_DOWNLOAD) { console.log('Skipping the cloudflared download (COOKSESH_SKIP_DOWNLOAD is set).'); return; }
  if (!tool) { console.log(`Hosting needs Windows on x64, or a Mac. On ${process.platform}-${process.arch} only the tests that need no link will run.`); return; }
  const target = path.join(root, 'bin', tool.file);
  const packed = tool.asset.endsWith('.tgz');
  const stamp = `${target}.version`;
  if (fs.existsSync(target) && (packed ? fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === VERSION : sha256(fs.readFileSync(target)) === tool.sha256)) { console.log('cloudflared is already here'); return; }
  const url = `https://github.com/cloudflare/cloudflared/releases/download/${VERSION}/${tool.asset}`;
  console.log(`Downloading cloudflared ${VERSION} (20 to 56 MB)`);
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  const body = Buffer.from(await res.arrayBuffer());
  if (sha256(body) !== tool.sha256) throw new Error('The download does not match the expected fingerprint, so it was not kept.');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (packed) {
    const tgz = `${target}.tgz`;
    fs.writeFileSync(tgz, body);
    execFileSync('tar', ['-xzf', tgz, '-C', path.dirname(target), tool.file]);
    fs.rmSync(tgz);
    fs.chmodSync(target, 0o755);
    fs.writeFileSync(stamp, VERSION);
  } else fs.writeFileSync(target, body);
  // Its license travels with it (Apache 2.0 asks for that).
  const license = await fetch(`https://raw.githubusercontent.com/cloudflare/cloudflared/${VERSION}/LICENSE`).catch(() => null);
  if (license?.ok) fs.writeFileSync(path.join(root, 'bin', 'cloudflared.LICENSE.txt'), await license.text());
  console.log('cloudflared is ready');
}

// Windows comes with the compiler this needs.
function buildLink() {
  if (process.platform !== 'win32') return;
  const out = path.join(root, 'bin', 'console-link.exe');
  const src = path.join(root, 'native', 'console-link.cs');
  if (!fs.existsSync(src) || (fs.existsSync(out) && fs.statSync(out).mtimeMs > fs.statSync(src).mtimeMs)) return;
  const csc = path.join(process.env.SystemRoot || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  if (!fs.existsSync(csc)) { console.log('The .NET Framework 4 compiler is missing, so chats in other windows can not be shared.'); return; }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  execFileSync(csc, ['/nologo', '/optimize', '/target:winexe', '/platform:anycpu', `/out:${out}`, src], { stdio: 'inherit' });
  console.log('console-link is ready');
}
// npm drops the "may run" mark of this file on a Mac, and no terminal opens without it.
function fixPty() {
  if (process.platform === 'win32') return;
  const dir = path.join(root, 'node_modules', 'node-pty', 'prebuilds');
  for (const d of fs.existsSync(dir) ? fs.readdirSync(dir) : []) { const f = path.join(dir, d, 'spawn-helper'); if (fs.existsSync(f)) fs.chmodSync(f, 0o755); }
}

(async () => {
  try {
    execFileSync(process.execPath, [path.join(__dirname, 'prepare.js')], { stdio: 'inherit' });
    fixPty();
    buildLink();
    await getTool();
  } catch (e) {
    console.error(`Setup did not finish: ${e.message}\nRun "npm run setup" to try again.`);
    process.exitCode = soft ? 0 : 1;
  }
})();
