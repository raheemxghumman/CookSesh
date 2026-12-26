'use strict';
// Every piece of text on every screen, light and dark, must be readable:
// at least 4.5:1 against what is behind it (3:1 for large text).
//   node test/contrast.e2e.js <screenshot folder>
const fs = require('fs'); const os = require('os'); const path = require('path');
const { _electron, chromium } = require('playwright-core');
const root = path.join(__dirname, '..');
const shots = process.argv[2];
let failed = 0;
const measure = () => {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (c) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); const d = ctx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
  const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const top = [...document.querySelectorAll('dialog[open]')].at(-1) || (document.getElementById('overlay')?.hidden === false ? document.getElementById('overlay') : document.body);
  const bad = []; let n = 0;
  for (const el of top.querySelectorAll('*')) {
    if (el.closest('.xterm, svg, script, option, #toast')) continue;
    const own = [...el.childNodes].some((c) => c.nodeType === 3 && c.data.trim()) || el.matches('input[type=text], textarea, select');
    if (!own || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || !el.getClientRects().length || el.disabled || el.closest('[disabled]')) continue;
    const layers = [];
    for (let p = el; p; p = p.parentElement) { const c = rgba(getComputedStyle(p).backgroundColor); if (c[3]) layers.push(c); if (c[3] === 1) break; if (p.tagName === 'DIALOG' && c[3] < 1) bad.push(`${p.id}: pop-up without its own background`); }
    if (layers.at(-1)?.[3] !== 1) bad.push(`${el.tagName}: no solid background`);
    const back = layers.reverse().reduce((b, l) => over(l, b), [255, 255, 255, 1]);
    const st = getComputedStyle(el);
    const [a, b] = [lum(over(rgba(st.color), back)), lum(back)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    const size = parseFloat(st.fontSize);
    n++;
    if (ratio < (size >= 24 || (size >= 18.66 && st.fontWeight >= 700) ? 3 : 4.5)) bad.push(`${ratio.toFixed(2)} "${(el.value || el.textContent).trim().slice(0, 40)}" ${el.tagName.toLowerCase()}.${el.className}`);
  }
  return { n, bad };
};
(async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'cooksesh-test-'));
  const recent = (o) => ({ id: Math.random().toString(36), cwd: root, mode: 'claude', bypass: true, sessionId: null, title: '', at: Date.now() - 36e5, room: null, ...o });
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Sam', cwd: root, recents: [recent({ title: 'Add a leaderboard to the game' }), recent({ mode: 'terminal', bypass: false }), recent({ title: 'Fix the login bug', cwd: 'C:\\gone' })] }));
  const env = { ...process.env, COOKSESH_DATA: data, COOKSESH_TUNNEL: 'busy:1:9000' }; // no link service needed; it "keeps us waiting" for the first screens
  const app = await _electron.launch({ executablePath: path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'), args: [root], env, colorScheme: null });
  const chrome = await chromium.launch({ channel: 'chrome' });
  try {
    const host = await app.firstWindow();
    const guest = await (await chrome.newContext({ viewport: { width: 1280, height: 760 } })).newPage();
    const both = async (page, name) => {
      for (const theme of ['light', 'dark']) {
        if (page === host) await host.evaluate((t) => app.save({ theme: t }), theme); else await guest.evaluate((t) => setGuestTheme(t), theme);
        await page.waitForFunction((t) => document.documentElement.dataset.theme === t, theme);
        await page.waitForTimeout(350);
        const { n, bad } = await page.evaluate(measure);
        console.log(`${bad.length ? 'FAIL' : 'PASS'}  ${name}, ${theme}: ${n} pieces of text${bad.map((b) => `\n        ${b}`).join('')}`);
        if (bad.length) failed++;
        await page.screenshot({ path: path.join(shots, `${name}-${theme}.png`) });
      }
    };
    await host.waitForSelector('#start-form');
    await both(host, 'home');
    await host.click('#settings-open'); await both(host, 'settings'); await host.click('#settings [data-close]');
    await host.click('input[value=terminal]'); await host.click('#start');
    await host.waitForFunction(() => document.getElementById('link').value);
    await both(host, 'starting');
    await host.click('#invite-open'); await both(host, 'invite'); await host.click('#invite [data-close]');
    await host.click('#find'); await host.keyboard.type('Microsoft'); await host.click('#react > button');
    await both(host, 'tools'); await host.keyboard.press('Escape');
    // Join on this computer, so this test needs no tunnel.
    const port = await app.evaluate(({ app: a }) => a.testPort?.());
    if (!port) throw new Error('no port');
    const pass = (await host.textContent('#room-pass')).replace('-', '');
    await guest.goto(`http://127.0.0.1:${port}/#${pass}`);
    await both(guest, 'guest-join');
    const [away] = await Promise.all([app.waitForEvent('window'), host.click('#detach')]);
    await away.waitForFunction(() => typeof term !== 'undefined' && term?.live);
    await guest.fill('#name', 'Maya'); await guest.click('#go');
    await away.waitForSelector('.knock');
    for (const theme of ['light', 'dark']) {
      await host.evaluate((t) => app.save({ theme: t }), theme);
      await away.waitForFunction((t) => document.documentElement.dataset.theme === t, theme);
      await away.waitForTimeout(350); // colours glide for a moment
      const [a, h] = [await away.evaluate(measure), await host.evaluate(measure)];
      const bad = [...a.bad, ...h.bad];
      console.log(`${bad.length ? 'FAIL' : 'PASS'}  detached, ${theme}: ${a.n + h.n} pieces of text${bad.map((b) => `\n        ${b}`).join('')}`);
      if (bad.length) failed++;
      await away.screenshot({ path: path.join(shots, `detached-${theme}.png`) }); await host.screenshot({ path: path.join(shots, `away-${theme}.png`) });
    }
    await away.close();
    await host.waitForSelector('#away', { state: 'hidden' });
    await host.waitForSelector('.ask-card');
    await both(host, 'request'); await both(guest, 'guest-waiting');
    await host.click('.ask-card .primary'); await guest.waitForSelector('#overlay', { state: 'hidden' });
    await guest.fill('#chat-form textarea', 'Hey! This is live?'); await guest.keyboard.press('Enter');
    await guest.click('#dock-buttons button');
    await both(guest, 'guest-view');
    await host.waitForSelector('.person.asking'); await both(host, 'asking');
    await host.click('.person.asking .soft');
    await guest.click('[data-tab=people]'); await both(guest, 'guest-control');
    await host.selectOption('.person select', 'suggest'); await guest.fill('#prompt', 'Make the button bounce'); await guest.click('#prompt-form button');
    await host.waitForSelector('blockquote'); await both(host, 'suggestion'); await both(guest, 'guest-suggest');
    await host.click('[data-tab=chat]'); await host.fill('#chat-form textarea', 'Yes, very live. Notes: https://example.com/notes'); await host.keyboard.press('Enter');
    await both(host, 'chat');
    await guest.click('[data-tab=chat]'); await both(guest, 'guest-chat');
    await host.click('#term-box'); await host.keyboard.type('exit'); await host.keyboard.press('Enter');
    await host.waitForSelector('#ended[open]'); await both(host, 'ended'); await both(guest, 'guest-ended');
  } catch (e) { console.log('FAIL', e.stack); failed++; } finally {
    await chrome.close(); await app.evaluate(({ app: a }) => a.exit()).catch(() => {});
    await new Promise((r) => setTimeout(r, 1500));
    try { fs.rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* still closing */ }
  }
  console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
  process.exit(failed ? 1 : 0);
})();
