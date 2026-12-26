'use strict';
// One-time setup after "npm install": fetches the tool that makes the public
// link (cloudflared, from Cloudflare's own releases, checked against a known
// fingerprint) and prepares web/vendor.
//   node scripts/setup.js --soft   never fails the install; says what is missing instead
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const VERSION = '2026.12.2';
const TOOLS = {
  'win32-x64': { file: 'cloudflared.exe', asset: 'cloudflared-windows-amd64.exe', sha256: '6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264' },
};
const root = path.join(__dirname, '..');
const soft = process.argv.includes('--soft');
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

async function getTool() {
  const tool = TOOLS[`${process.platform}-${process.arch}`];
  if (process.env.COOKSESH_SKIP_DOWNLOAD) { console.log('Skipping the cloudflared download (COOKSESH_SKIP_DOWNLOAD is set).'); return; }
  if (!tool) { console.log(`Hosting needs Windows on x64. On ${process.platform}-${process.arch} only the tests that need no link will run.`); return; }
  const target = path.join(root, 'bin', tool.file);
  if (fs.existsSync(target) && sha256(fs.readFileSync(target)) === tool.sha256) { console.log('cloudflared is already here'); return; }
  const url = `https://github.com/cloudflare/cloudflared/releases/download/${VERSION}/${tool.asset}`;
  console.log(`Downloading cloudflared ${VERSION} (about 56 MB)`);
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  const body = Buffer.from(await res.arrayBuffer());
  if (sha256(body) !== tool.sha256) throw new Error('The download does not match the expected fingerprint, so it was not kept.');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, body);
  // Its license travels with it (Apache 2.0 asks for that).
  const license = await fetch(`https://raw.githubusercontent.com/cloudflare/cloudflared/${VERSION}/LICENSE`).catch(() => null);
  if (license?.ok) fs.writeFileSync(path.join(root, 'bin', 'cloudflared.LICENSE.txt'), await license.text());
  console.log('cloudflared is ready');
}

(async () => {
  try {
    execFileSync(process.execPath, [path.join(__dirname, 'prepare.js')], { stdio: 'inherit' });
    await getTool();
  } catch (e) {
    console.error(`Setup did not finish: ${e.message}\nRun "npm run setup" to try again.`);
    process.exitCode = soft ? 0 : 1;
  }
})();
