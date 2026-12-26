'use strict';
// Real Claude Code inside the real app, the way the right-click entry starts
// it. Checks that Claude comes up in the chosen folder, that a guest sees the
// same picture, and that turn-taking is switched on. Sends nothing to Claude.
//   node test/claude.e2e.js <screenshot folder> [path to CookSesh.exe]
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron, chromium } = require('playwright-core');

const [shots, exe] = process.argv.slice(2);
const root = path.join(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) failed++; };
const screen = () => { const t = view.term; const b = t.buffer.active; const r = []; for (let y = 0; y < t.rows; y++) r.push(b.getLine(b.baseY + y).translateToString(true)); return `${t.cols}x${t.rows}\n${r.join('\n')}`; };

async function run(mode, cwd, data, browser) {
  const args = [`--mode=${mode}`, '--bypass', `--cwd=${cwd}\\.`]; // exactly what the right-click entry passes
  const env = { ...process.env, COOKSESH_DATA: data, COOKSESH_TUNNEL: 'local' };
  const app = await _electron.launch(exe ? { executablePath: exe, args, env } : { executablePath: path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'), args: [root, ...args], env });
  try {
    const host = await app.firstWindow();
    host.on('pageerror', (e) => check(false, `${mode}: page error: ${e.message}`));
    await host.waitForFunction(() => document.getElementById('live')?.textContent === 'Live', null, { timeout: 30_000 });
    check(await host.isHidden('#home'), `${mode}: opens straight into the session, no start screen`);
    const seen = await host.waitForFunction(() => { const b = view.term.buffer.active; let s = ''; for (let y = 0; y < b.length; y++) s += `${b.getLine(y).translateToString(true)}\n`; return /Claude Code|trust this folder|No conversations found|Resume/i.test(s) && s; }, null, { timeout: 60_000 }).then((h) => h.jsonValue());
    check(true, `${mode}: Claude Code came up (${seen.split('\n').filter((l) => l.trim()).length} lines on screen)`);
    check(await host.locator('#default-role option').count() === 5, `${mode}: prompt roles and the queue are available`);
    const port = await app.evaluate(({ app: a }) => a.testPort());
    const pass = (await host.textContent('#room-pass')).replace('-', '');
    const guest = await (await browser.newContext({ viewport: { width: 1280, height: 760 } })).newPage();
    await guest.goto(`http://127.0.0.1:${port}/#${pass}.Maya`);
    await guest.waitForSelector('#overlay', { state: 'hidden', timeout: 15_000 });
    await sleep(2500); // let Claude finish drawing
    let same = false;
    for (let i = 0; i < 25 && !same; i++) { const [a, b] = await Promise.all([host.evaluate(screen), guest.evaluate(screen)]); same = a === b; if (!same) await sleep(200); }
    check(same, `${mode}: the guest sees exactly what the host sees`);
    if (shots) { await host.screenshot({ path: path.join(shots, `claude-${mode}-host.png`) }); await guest.screenshot({ path: path.join(shots, `claude-${mode}-guest.png`) }); }
    await guest.context().close();
  } finally {
    await app.evaluate(({ app: a }) => a.exit()).catch(() => {});
    await sleep(1200);
  }
}

(async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'cooksesh-test-'));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'cooksesh-folder-'));
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Sam', askFirst: false }));
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    for (const mode of ['claude', 'claude-resume']) await run(mode, cwd, data, browser);
  } catch (e) { check(false, e.stack); } finally {
    await browser.close();
    for (const dir of [data, cwd]) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* still closing */ } }
  }
  console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
  process.exit(failed ? 1 : 0);
})();
