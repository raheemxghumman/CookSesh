'use strict';
// The join page on its own: a room ID and password lead to the live room, and
// every way that can go wrong is explained. Needs no internet: the room
// service and the public link are played by this test.
//   npm run build:site, then: node test/site.e2e.js [screenshot folder]
const fs = require('fs');
const http = require('http');
const path = require('path');
const { chromium, webkit } = require('playwright-core');
const box = require('../shared/box');

const dist = path.join(__dirname, '..', 'site', 'dist');
const shots = process.argv[2];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };
const ROOM = 'K7M2QX'; const PASS = 'T4HN9WPC'; const LINK = 'https://pasta-timer-demo.trycloudflare.com';
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) failed++; };

(async () => {
  if (!fs.existsSync(path.join(dist, 'index.html'))) throw new Error('Build the site first: npm run build:site');
  const server = http.createServer((req, res) => { // any other path is the page itself, as on Netlify
    let file = path.join(dist, decodeURI(req.url.split('?')[0]));
    if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, 'index.html');
    res.setHeader('content-type', TYPES[path.extname(file)] || 'application/octet-stream');
    res.end(fs.readFileSync(file));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const site = `http://127.0.0.1:${server.address().port}`;
  const browsers = await Promise.all([chromium.launch({ channel: 'chrome' }), webkit.launch()]);
  try {
    for (const [name, browser, options] of [['Chrome', browsers[0], { viewport: { width: 1280, height: 800 } }], ['Safari engine, phone size', browsers[1], { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }]]) {
      const page = await (await browser.newContext(options)).newPage();
      page.on('pageerror', (e) => check(false, `${name} page error: ${e.message}`));
      let live = false;
      const locked = { live: await box.lock(ROOM, PASS, { url: LINK }), off: await box.lock(ROOM, PASS, { url: null }) };
      await page.route('**/api/room/*', (route) => {
        const known = route.request().url().endsWith(`/${ROOM}`);
        return route.fulfill({ status: known ? 200 : 404, contentType: 'application/json', body: JSON.stringify(known ? { box: live ? locked.live : locked.off, at: Date.now() } : { error: 'no such room' }) });
      });
      await page.route(`${LINK}/**`, (route) => {
        const url = route.request().url();
        if (url.endsWith('/hello')) return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"app":"cooksesh"}' });
        return route.fulfill({ status: 200, contentType: 'text/html', body: '<title>the room</title>' });
      });
      const said = (re) => page.waitForFunction((s) => new RegExp(s).test(document.getElementById('say').textContent), re.source, { timeout: 15_000 });

      await page.goto(site);
      await page.fill('#name', 'Maya');
      await page.fill('#room', 'zzzzzz'); await page.fill('#pass', PASS); await page.click('#go');
      await said(/No room with that ID/);
      await page.fill('#room', ROOM); await page.fill('#pass', 'WRONGPAS'); await page.click('#go');
      await said(/doesn't open this room/);
      check(true, `${name}: a wrong room ID and a wrong password are explained`);
      await page.fill('#pass', PASS); await page.click('#go');
      await said(/isn't live yet/);
      check(await page.textContent('#go') === 'Stop waiting', `${name}: a room that isn't live yet makes the guest wait, with a way out`);
      if (shots) await page.screenshot({ path: path.join(shots, `site-${name.split(' ')[0].toLowerCase()}-waiting.png`) });
      live = true; // the host goes live
      await page.waitForURL(`${LINK}/**`, { timeout: 30_000 });
      check(page.url() === `${LINK}/#${PASS}.Maya`, `${name}: the moment the host is live, the guest is taken to the room with their name`);

      // An invite link fills everything in and hides the password at once.
      await page.goto(`${site}/${ROOM}#${PASS}`);
      await page.waitForFunction(() => document.getElementById('pass').value.length === 9);
      check(!page.url().includes('#') && await page.inputValue('#room') === 'K7M-2QX', `${name}: an invite link fills in the room and takes the password out of the address bar`);
      await page.click('#go');
      await page.waitForURL(`${LINK}/**`, { timeout: 30_000 });
      check(page.url() === `${LINK}/#${PASS}.Maya`, `${name}: one click from an invite link to the room`);

      // A pasted invite text works in either box.
      await page.goto(site);
      await page.evaluate(([id, pw]) => { const d = new DataTransfer(); d.setData('text', `Join my CookSesh\nRoom ID: ${id}\nPassword: ${pw}`); document.getElementById('room').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }, ['K7M-2QX', 'T4HN-9WPC']);
      check(await page.inputValue('#room') === 'K7M-2QX' && await page.inputValue('#pass') === 'T4HN-9WPC', `${name}: pasting a whole invite fills in both boxes`);
      await page.context().close();
    }
  } catch (e) { check(false, e.stack); } finally {
    await Promise.all(browsers.map((b) => b.close()));
    server.close();
  }
  console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
  process.exit(failed ? 1 : 0);
})();
