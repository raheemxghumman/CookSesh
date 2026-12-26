'use strict';
// Does the built app work on this computer? Opens it, starts a terminal, shares
// it, and lets a guest see what is typed. Nothing leaves this computer.
//   node test/smoke.js <path to the built program>
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron, chromium } = require('playwright-core');

(async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'cooksesh-smoke-'));
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Sam', mode: 'terminal', cwd: os.tmpdir(), askFirst: false, updates: false, notify: false, sounds: false }));
  const env = { ...process.env, COOKSESH_DATA: data, COOKSESH_TUNNEL: 'local', COOKSESH_SITE: 'http://127.0.0.1:9' };
  const app = await _electron.launch({ executablePath: path.resolve(process.argv[2]), env });
  await app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) w.setOpacity(0); });
  let ok = false;
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const host = await app.firstWindow();
    host.on('pageerror', (e) => { throw e; });
    await host.waitForSelector('#start-form');
    await host.click('#start');
    await host.waitForFunction(() => document.getElementById('live')?.textContent === 'Live', null, { timeout: 30_000 });
    const port = await app.evaluate(({ app: a }) => a.testPort());
    const pass = (await host.textContent('#room-pass')).replace('-', '');
    const guest = await browser.newPage();
    await guest.goto(`http://127.0.0.1:${port}/#${pass}.Ana`);
    await guest.waitForSelector('#overlay', { state: 'hidden' });
    await host.locator('.xterm-helper-textarea').focus();
    await host.keyboard.type('node -p "[6*7,process.platform].join()"\r');
    await guest.waitForFunction((want) => { const b = view.term.buffer.active; for (let y = 0; y < b.length; y++) if (b.getLine(y).translateToString(true) === want) return true; return false; }, `42,${process.platform}`, { timeout: 20_000 });
    ok = true;
  } catch (e) { console.error(e.message); } finally {
    await browser.close();
    await app.evaluate(({ app: a }) => a.exit()).catch(() => {});
  }
  console.log(ok ? 'PASS  the built app starts, shares a terminal, and a guest sees it' : 'FAIL');
  process.exit(ok ? 0 : 1);
})();
