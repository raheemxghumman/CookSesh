'use strict';
// The whole journey with real parts: the app, the join page, the public link
// and three browsers (Safari's engine, Chrome, and Chrome as a phone).
//   node test/e2e.js <screenshot folder> [path to CookSesh.exe] [--local]
// COOKSESH_SITE picks the join page (default: the live one). With --local the
// public link is replaced by this computer, so nothing depends on the link
// service; the test then walks guests from the join page to the room itself.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron, chromium, webkit } = require('playwright-core');

const root = path.join(__dirname, '..');
const local = process.argv.includes('--local');
const [shots, exe] = process.argv.slice(2).filter((a) => a !== '--local');
const site = process.env.COOKSESH_SITE || 'https://cooksesh.netlify.app';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function check(ok, what) { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) failed++; }

const readGrid = () => {
  const t = view.term; const b = t.buffer.active; const rows = [];
  const cell = b.getNullCell();
  for (let y = 0; y < t.rows; y++) {
    let r = '';
    for (let x = 0; x < t.cols; x++) { b.getLine(b.baseY + y).getCell(x, cell); r += `${cell.getChars() || ' '}|${cell.getFgColorMode()}:${cell.getFgColor()}|${cell.getBgColorMode()}:${cell.getBgColor()}|${cell.isBold()}${cell.isInverse()}${cell.isDim()};`; }
    rows.push(r);
  }
  return JSON.stringify([t.cols, t.rows, b.type, b.cursorX, b.cursorY, rows]);
};
const layout = () => {
  const c = view.cell(); const s = document.querySelector('.xterm-screen').getBoundingClientRect(); const b = view.box.getBoundingClientRect();
  return { font: view.term.options.fontSize, inside: s.left >= b.left - 0.5 && s.top >= b.top - 0.5 && s.right <= b.right + 0.5 && s.bottom <= b.bottom + 0.5,
    fill: Math.max(s.width / (b.width - 14), s.height / b.height), exact: Math.abs(s.width - c.width * view.term.cols) < 2 };
};
const has = (line) => { const b = view.term.buffer.active; for (let y = 0; y < b.length; y++) if (b.getLine(y).translateToString(true) === line) return true; return false; };

(async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'cooksesh-test-'));
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Sam' }));
  const env = { ...process.env, COOKSESH_DATA: data, COOKSESH_SITE: site };
  if (local) env.COOKSESH_TUNNEL = 'busy:1'; // the link service keeps us waiting once, then works
  // A computer without Claude Code: only Windows and Node are on the path.
  for (const k of Object.keys(env)) if (k.toLowerCase() === 'path') delete env[k];
  env.Path = [path.dirname(process.execPath), 'C:\\Windows\\System32', 'C:\\Windows'].join(';');
  const app = await _electron.launch(exe ? { executablePath: exe, env } : { executablePath: path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'), args: [root], env });
  const browsers = [];
  try {
    const host = await app.firstWindow();
    host.on('pageerror', (e) => check(false, `host page error: ${e.message}`));
    host.on('console', (m) => { if (m.type() === 'error') console.log(`      host console: ${m.text()}`); });
    const resize = (w, h) => app.evaluate(({ BrowserWindow }, s) => { const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setSize(s[0], s[1]); }, [w, h]);
    const [wk, ch] = await Promise.all([webkit.launch(), chromium.launch({ channel: 'chrome' })]);
    browsers.push(wk, ch);

    // Start screen
    await host.waitForSelector('#start-form');
    await host.fill('#folder', 'C:\\no such folder'); await host.click('#start');
    await host.waitForSelector('#start-error:not([hidden])');
    check((await host.textContent('#start-error')).includes("doesn't exist"), 'a wrong folder is explained');
    check(await host.isVisible('#home'), 'a mistake is explained on the start screen itself');
    check(await host.evaluate(() => !document.body.classList.contains('no3d') && document.getElementById('pot').width > 0), 'the 3D pot is drawn');
    await host.click('#theme');
    await host.waitForFunction(() => document.documentElement.dataset.theme === 'dark' && getComputedStyle(document.body).backgroundColor === 'rgb(20, 21, 24)');
    await host.click('#theme');
    await host.waitForFunction(() => document.documentElement.dataset.theme === 'light' && getComputedStyle(document.body).backgroundColor === 'rgb(246, 246, 243)');
    const bar = await host.evaluate(() => { const r = navigator.windowControlsOverlay.getTitlebarAreaRect(); const b = document.getElementById('settings-open').getBoundingClientRect(); return { buttons: innerWidth - r.width, clear: b.right <= r.width }; });
    check(bar.buttons > 100 && bar.clear, 'light and dark switch the whole window, and the top bar leaves room for minimize, maximize and close');
    await host.fill('#folder', path.join(root, 'test'));
    await host.click('input[value=claude]'); await host.click('#start');
    await host.waitForSelector('#start-help:not([hidden])');
    check(/isn't installed/.test(await host.textContent('#start-error-text')), 'a computer without Claude Code is told so, with a way to get it');
    await host.click('input[value=terminal]');
    check(await host.isHidden('#bypass-row'), 'bypass is only offered for Claude');
    await host.click('#start');

    // The invite is ready at once, before the room is live.
    const t0 = Date.now();
    await host.waitForFunction(() => document.getElementById('link').value.startsWith('http'), null, { timeout: 15_000 });
    const link = await host.inputValue('#link');
    const id = await host.textContent('#room-id');
    const pass = await host.textContent('#room-pass');
    // --local: the join page finds the room but can't be sent on to this computer, so the test takes that step.
    const door = async (name) => `http://127.0.0.1:${await app.evaluate(({ app: a }) => a.testPort())}/#${(await host.textContent('#room-pass')).replace('-', '')}.${encodeURIComponent(name)}`;
    const handOver = async (page, name) => {
      if (!local) return;
      await page.waitForFunction(() => /isn't live yet/.test(document.getElementById('say').textContent), null, { timeout: 20_000 });
      await host.waitForFunction(() => document.getElementById('live').textContent === 'Live', null, { timeout: 20_000 });
      await page.goto(await door(name));
    };
    if (local) {
      await host.waitForFunction(() => /^Next try in \d+ s$/.test(document.getElementById('live').textContent));
      check(/isn't answering right now/.test(await host.textContent('#nobody-text')), 'a busy link service is explained, with a countdown to the next try');
      await host.screenshot({ path: path.join(shots, 'host-waiting.png') });
    }
    check(new RegExp(`^${site}/[2-9A-Z]{6}#[2-9A-Z]{8}$`).test(link), `short link after ${((Date.now() - t0) / 1000).toFixed(1)}s: ${link.replace(/#.*/, '#…')}`);

    const open = async (name, b, o) => {
      const page = await (await b.newContext(o)).newPage();
      page.on('pageerror', (e) => check(false, `${name} page error: ${e.message}`));
      page.on('console', (m) => { if (m.type() === 'error' && !/404|ERR_NAME_NOT/.test(m.text())) console.log(`      ${name} console: ${m.text()}`); });
      return { name, page };
    };
    const guests = await Promise.all([
      open('mac-safari', wk, { viewport: { width: 1440, height: 800 }, deviceScaleFactor: 2 }),
      open('mac-chrome', ch, { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 }),
      open('phone', ch, { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }),
    ]);
    const [mac, chrome, phone] = guests;
    // One through the link (early, so it has to wait), two by typing the codes.
    await mac.page.goto(link);
    check(!mac.page.url().includes('#'), 'the password leaves the address bar');
    await mac.page.fill('#name', 'mac-safari'); await mac.page.click('#go');
    await handOver(mac.page, 'mac-safari');
    await Promise.all([chrome, phone].map(async ({ page, name }) => {
      await page.goto(site);
      await page.fill('#room', 'ZZZZZZ'); await page.fill('#pass', pass); await page.fill('#name', name); await page.click('#go');
      await page.waitForFunction(() => /No room with that ID/.test(document.getElementById('say').textContent));
      await page.fill('#room', ''); await page.click('#room'); await page.keyboard.type(id.toLowerCase(), { delay: 40 });
      await page.fill('#pass', 'WRNGPASS'); await page.click('#go');
      await page.waitForFunction(() => /doesn't open this room/.test(document.getElementById('say').textContent));
      if (name === 'mac-chrome') await page.screenshot({ path: path.join(shots, 'site-wrong.png') });
      await page.fill('#pass', pass); await page.click('#go');
      await handOver(page, name);
    }));
    check(true, 'wrong room ID and wrong password are explained');
    await host.waitForFunction(() => document.querySelectorAll('.ask-card').length === 3, null, { timeout: 90_000 });
    check(true, `all three got through to the host after ${((Date.now() - t0) / 1000).toFixed(1)}s, and wait for approval`);
    check(await mac.page.isVisible('#overlay') && !(await mac.page.evaluate(() => view.term.buffer.active.getLine(0).translateToString(true))), 'nothing is shown before approval');
    await host.screenshot({ path: path.join(shots, 'host-approve.png') });
    await mac.page.screenshot({ path: path.join(shots, 'guest-wait.png') });
    for (let i = 0; i < 3; i++) { await host.click('.ask-card .primary'); await sleep(200); }
    for (const g of guests) await g.page.waitForSelector('#overlay', { state: 'hidden', timeout: 15_000 });

    const compare = async (what) => {
      let same = [];
      for (let i = 0; i < 20; i++) {
        const [want, ...got] = await Promise.all([host, ...guests.map((g) => g.page)].map((p) => p.evaluate(readGrid)));
        same = got.map((g) => g === want);
        if (same.every(Boolean)) break;
        await sleep(250);
      }
      guests.forEach((g, i) => check(same[i], `${what}: ${g.name} matches the host cell by cell`));
      for (const g of guests) {
        const l = await g.page.evaluate(layout);
        check(l.inside && l.exact && l.fill > 0.85, `${what}: ${g.name} fits its window (text ${l.font}px, fills ${(l.fill * 100).toFixed(0)}%)`);
      }
    };
    await compare('after joining');
    await host.waitForFunction(() => [...document.querySelectorAll('#chat-list .sys')].filter((n) => / joined$/.test(n.textContent)).length === 3);
    check(true, 'the chat says who joined');

    // Permissions
    await mac.page.click('#term-box'); await mac.page.keyboard.type('echo sneaky'); await sleep(300);
    check(!(await host.evaluate(readGrid)).replace(/\|[^;]*;/g, '').includes('sneaky'), 'a viewer cannot type');
    await mac.page.click('#dock-buttons button');
    await host.waitForSelector('.person.asking');
    await host.click('.person.asking .soft');
    await mac.page.waitForFunction(() => document.getElementById('status').textContent === 'Full control');
    await mac.page.keyboard.type('echo typed on the mac'); await mac.page.keyboard.press('Enter');
    await host.waitForFunction(has, 'typed on the mac', { timeout: 8000 });
    check(true, 'a guest who asked for the keyboard gets it and can type right away');
    await host.locator('.person', { hasText: 'phone' }).locator('select').selectOption('suggest');
    await phone.page.waitForSelector('#prompt-form:not([hidden])');
    await phone.page.fill('#prompt', 'echo from the phone'); await phone.page.click('#prompt-form button');
    await host.waitForSelector('blockquote');
    await host.click('.ask-card .primary'); await host.click('#term-box'); await host.keyboard.press('Enter');
    await host.waitForFunction(has, 'from the phone', { timeout: 8000 });
    check(true, 'a suggestion lands in the terminal only after the host approves');

    // Chat
    await host.click('[data-tab=chat]'); await host.fill('#chat-form textarea', 'welcome to the kitchen'); await host.keyboard.press('Enter');
    await chrome.page.waitForFunction(() => /welcome to the kitchen/.test(document.getElementById('chat-list').textContent));
    await chrome.page.fill('#chat-form textarea', 'this is so smooth'); await chrome.page.keyboard.press('Enter');
    await host.waitForFunction(() => /this is so smooth/.test(document.getElementById('chat-list').textContent));
    await phone.page.waitForFunction(() => document.getElementById('unread').textContent === '2');
    check(true, 'chat goes both ways and counts unread messages');
    await host.fill('#chat-form textarea', 'the docs are at https://example.com/docs.'); await host.keyboard.press('Enter');
    await chrome.page.waitForSelector('#chat-list a[href="https://example.com/docs"]');
    await phone.page.waitForFunction(() => document.title.startsWith('(3) '));
    check(true, 'links in chat can be clicked, and the tab title counts what you missed');

    // Reactions and pointing
    await chrome.page.click('#react > button'); await chrome.page.click('.react-menu button >> nth=0');
    await Promise.all([host, mac.page, phone.page].map((p) => p.waitForSelector('.float', { state: 'attached' })));
    check(await host.textContent('.float small') === 'mac-chrome', 'a reaction drifts up on every screen, with the name');
    const at = ([col, row]) => { const r = document.querySelector('.xterm-screen').getBoundingClientRect(); const c = view.cell(); return { x: r.left + c.width * (col + 0.5), y: r.top + c.height * (row + 0.5) }; };
    const spot = (p, who) => p.waitForFunction((n) => { const s = view.pings.find((x) => x.node.textContent === n); return s && `${s.x},${s.line - view.term.buffer.active.baseY}`; }, who, { timeout: 8000 }).then((h) => h.jsonValue());
    const here = await host.evaluate(at, [7, 2]);
    await host.keyboard.down('Alt'); await host.mouse.click(here.x, here.y); await host.keyboard.up('Alt');
    const spots = await Promise.all([host, ...guests.map((g) => g.page)].map((p) => spot(p, 'Sam')));
    check(spots.every((s) => s === '7,2'), `Alt+click marks the same cell on every screen (${spots.join(' ')})`);
    await phone.page.click('#point');
    const there = await phone.page.evaluate(at, [3, 1]);
    await phone.page.touchscreen.tap(there.x, there.y);
    check(await spot(host, 'phone') === '3,1', 'someone who only watches can still point, from a phone');
    await host.screenshot({ path: path.join(shots, 'host-pointing.png') });

    // Find, and save as text
    await host.click('#find'); await host.keyboard.type('typed on the mac');
    await host.waitForFunction(() => /^\d+ of \d+$/.test(document.querySelector('.find-count').textContent));
    await host.keyboard.press('Escape');
    check(await host.isHidden('.find'), 'find in the terminal counts what it found, and Escape closes it');
    await host.click('#save-text');
    await host.waitForFunction(() => /Saved/.test(document.getElementById('toast').textContent));
    check(fs.readFileSync(path.join(data, 'transcript.txt'), 'utf8').includes('typed on the mac'), 'the terminal can be saved as a text file');

    // The terminal in a window of its own
    const [away] = await Promise.all([app.waitForEvent('window'), host.click('#detach')]);
    away.on('pageerror', (e) => check(false, `detached page error: ${e.message}`));
    await away.waitForFunction(() => typeof term !== 'undefined' && term?.live);
    await away.evaluate(() => { window.view = term.view; });
    check(await host.isVisible('#away'), 'the app window says where the terminal went');
    await chrome.page.evaluate(() => send({ t: 'ping', x: 2, y: 0 }));
    await away.waitForFunction(() => term.view.pings.length === 1);
    check(true, 'pointing shows in the detached terminal too');
    await away.click('#term-box'); await away.keyboard.type('echo from its own window'); await away.keyboard.press('Enter');
    await chrome.page.waitForFunction(has, 'from its own window', { timeout: 8000 });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('detached')).setSize(820, 520));
    await sleep(900);
    const same = async (page) => { for (let i = 0; i < 20; i++) { const [a, ...g] = await Promise.all([page, ...guests.map((x) => x.page)].map((p) => p.evaluate(readGrid))); if (g.every((x) => x === a)) return true; await sleep(250); } return false; };
    check(await same(away), 'the detached terminal works, and guests follow it cell by cell after a resize');
    await away.screenshot({ path: path.join(shots, 'host-detached.png') });
    await host.screenshot({ path: path.join(shots, 'host-away.png') });
    check(await away.textContent('#win-title') === 'test' && await away.evaluate(() => document.getElementById('dock').getBoundingClientRect().right <= navigator.windowControlsOverlay.getTitlebarAreaRect().width), 'the detached terminal has its own top bar, clear of the window buttons');
    await Promise.all([away.waitForEvent('close'), away.click('#dock').catch(() => {})]); // the click closes the page it was made on
    await host.waitForSelector('#away', { state: 'hidden' });
    check(app.windows().length === 1, '"Back to the app" closes that window');
    await host.click('#term-box'); await host.keyboard.type('echo back home'); await host.keyboard.press('Enter');
    await chrome.page.waitForFunction(has, 'back home', { timeout: 8000 });
    check(await same(host), 'the terminal is back in the app window, still matching');

    // Live redraws while the host window changes size
    await host.click('#term-box'); await host.keyboard.type('node busy.js'); await host.keyboard.press('Enter');
    for (const [w, h] of [[1500, 900], [960, 640], [1360, 820]]) { await resize(w, h); await sleep(700); }
    await sleep(2500);
    await compare('after live redraws and resizes');
    await chrome.page.click('#bigger'); await chrome.page.click('#bigger');
    check(await chrome.page.evaluate(() => view.term.options.fontSize > view.fitSize), 'a guest can zoom on their own');
    await chrome.page.click('#reset-size');

    // The host's screen
    check(await chrome.page.locator('#screen-toggle').count() === 0, 'guests have no share-screen button');
    await host.click('#screen-toggle');
    await host.waitForSelector('.source');
    await host.screenshot({ path: path.join(shots, 'host-picker.png') });
    await host.click('.source');
    const playing = (g) => g.page.waitForFunction(() => { const c = document.getElementById('screen'); if (Number(c.dataset.frames || 0) < 3) return false; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; const seen = new Set(); for (let i = 0; i < d.length; i += 4001) seen.add(d[i] >> 3); return seen.size > 3 ? c.width : false; }, null, { timeout: 20_000 }).then((h) => h.jsonValue(), () => 0);
    const widths = await Promise.all([chrome, phone].map(playing));
    check(widths.every(Boolean), `the host's screen plays for guests (${widths.join(', ')} px wide)`);
    const macSees = await mac.page.evaluate(() => 'VideoDecoder' in window);
    console.log(`      Safari engine here ${macSees ? 'has' : 'lacks'} the video decoder`);
    if (macSees) check(await playing(mac), 'the screen plays in Safari\'s engine too');
    await host.screenshot({ path: path.join(shots, 'host-live.png') });
    for (const g of guests) await g.page.screenshot({ path: path.join(shots, `guest-${g.name}.png`) });
    await host.click('#invite-open'); await sleep(300);
    await host.screenshot({ path: path.join(shots, 'host-invite.png') });
    await host.click('#invite [data-close]');
    await host.click('#screen-toggle');
    await chrome.page.waitForSelector('#views', { state: 'hidden' });
    check(true, 'stopping the screen stops it for everyone');

    // A locked room, and leaving
    await host.click('[data-tab=people]'); await host.click('#locked');
    await host.waitForSelector('#lock-pill:not([hidden])');
    const late = await open('latecomer', ch, { viewport: { width: 1100, height: 700 } });
    await late.page.goto(link); await late.page.fill('#name', 'latecomer'); await late.page.click('#go');
    await handOver(late.page, 'latecomer');
    await late.page.waitForFunction(() => document.getElementById('title')?.textContent === 'The room is locked', null, { timeout: 30_000 });
    check(await host.locator('.ask-card').count() === 0, 'a locked room turns new people away, and says why');
    await late.page.screenshot({ path: path.join(shots, 'guest-locked.png') });
    await host.click('#locked');
    await late.page.click('#go');
    await host.waitForSelector('.ask-card');
    await host.click('.ask-card .line');
    await late.page.waitForFunction(() => document.getElementById('title').textContent === 'Not this time');
    check(true, 'unlocked, they can knock again, and the host can still say no');
    await late.page.context().close();
    await phone.page.click('#side-toggle'); await phone.page.click('[data-tab=people]'); await phone.page.click('#leave');
    await phone.page.waitForFunction(() => document.getElementById('title').textContent === 'You left the sesh');
    await host.waitForFunction(() => [...document.querySelectorAll('#chat-list .sys')].some((n) => n.textContent === 'phone left'));
    check(await host.locator('.person', { hasText: 'phone' }).count() === 0, 'a guest can leave, and everyone is told at once');

    // Stop, start again: the same link still works.
    await host.click('#share-toggle');
    await mac.page.waitForFunction(() => document.getElementById('title').textContent === 'Sharing stopped');
    check(!(await host.isVisible('#ended')), 'stopping disconnects everyone but keeps the terminal');
    await mac.page.click('#go');
    await mac.page.waitForSelector('#ticket');
    await mac.page.waitForFunction(() => document.getElementById('pass').value.length === 9);
    await mac.page.click('#go');
    await mac.page.waitForFunction(() => /isn't live yet/.test(document.getElementById('say').textContent));
    await mac.page.screenshot({ path: path.join(shots, 'site-waiting.png') });
    await host.click('#share-toggle');
    await host.click('[data-tab=people]');
    await handOver(mac.page, 'mac-safari');
    await host.waitForSelector('.ask-card', { timeout: 90_000 });
    check(await host.inputValue('#link') === link, 'the link is unchanged after stopping and starting');
    await host.click('.ask-card .primary');
    await mac.page.waitForSelector('#overlay', { state: 'hidden', timeout: 15_000 });
    check(true, 'the old link lets people back in by itself once the host is live');

    // A new link retires the old one without throwing anyone out.
    await host.click('#invite-open'); await host.click('#new-link');
    await host.waitForFunction((l) => document.getElementById('link').value !== l && /ready/.test(document.getElementById('new-link-note').textContent), link, { timeout: 15_000 });
    const fresh = await host.inputValue('#link');
    await host.click('#invite [data-close]');
    await chrome.page.goto(link); await chrome.page.fill('#name', 'late'); await chrome.page.click('#go');
    await chrome.page.waitForFunction(() => /No room with that ID/.test(document.getElementById('say').textContent), null, { timeout: 15_000 });
    check(await mac.page.isHidden('#overlay'), 'a new link retires the old one, and people inside stay');
    await chrome.page.goto(fresh); await chrome.page.fill('#name', 'late'); await chrome.page.click('#go');
    await handOver(chrome.page, 'late');
    await host.waitForSelector('.ask-card', { timeout: 30_000 });
    check(true, 'the new link works');

    // The end, and one click to come back.
    await host.click('#term-box'); await host.keyboard.press('Control+C'); await host.keyboard.type('exit'); await host.keyboard.press('Enter');
    await host.waitForSelector('#ended[open]');
    await mac.page.waitForFunction(() => document.getElementById('title').textContent === 'Session ended');
    await host.click('#again');
    await host.waitForSelector('.recent-open');
    await host.screenshot({ path: path.join(shots, 'host-home.png') });
    await host.click('.recent-open');
    await host.waitForFunction((l) => document.getElementById('link').value === l, fresh, { timeout: 15_000 });
    check(true, 'one click reopens a recent session, with its link');
  } catch (e) {
    check(false, e.stack);
    for (const [i, w] of app.windows().entries()) { await w.screenshot({ path: path.join(shots, `failed-${i}.png`) }).catch(() => {}); }
    for (const b of browsers) for (const c of b.contexts()) for (const p of c.pages()) await p.screenshot({ path: path.join(shots, `failed-guest-${await p.title()}-${p.viewportSize().width}.png`.replace(/[|:?']/g, '')) }).catch(() => {});
  } finally {
    await Promise.all(browsers.map((b) => b.close()));
    await app.evaluate(({ app: a }) => a.exit()).catch(() => {});
    await sleep(1500);
    try { fs.rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* still closing */ }
  }
  console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
  process.exit(failed ? 1 : 0);
})();
