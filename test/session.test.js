'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const path = require('path');
const WebSocket = require('ws');
const { Terminal } = require('@xterm/headless');
const { Session, splitIncomplete, commandFor } = require('../src/session');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 10_000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await sleep(25);
  }
}

class Guest {
  constructor(port, key, extra = {}) {
    this.msgs = [];
    this.term = new Terminal({ cols: 80, rows: 24, scrollback: 5000, allowProposedApi: true });
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    this.ws.on('open', () => this.send({ t: 'hello', key, name: 'Ann', ...extra }));
    this.ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      this.msgs.push(m);
      if (m.t === 'o') this.term.write(m.d);
      if (m.t === 'r') this.term.write('', () => this.term.resize(m.cols, m.rows));
      if (m.t === 'snap') { if (m.windowsPty) this.term.options.windowsPty = m.windowsPty; this.term.write('', () => { this.term.reset(); this.term.resize(m.cols, m.rows); }); this.term.write(m.d); }
    });
    this.ws.on('close', (c) => { this.closed = c; });
    this.ws.on('error', () => {});
  }
  send(m) { this.ws.send(JSON.stringify(m)); }
  got(t) { return this.msgs.find((m) => m.t === t); }
}
const screen = (t) => {
  const b = t.buffer.active;
  const out = [];
  for (let y = 0; y < t.rows; y++) out.push(b.getLine(b.viewportY + y)?.translateToString(true) ?? '');
  return `${out.join('\n')}\n@${b.cursorX},${b.cursorY} ${t.cols}x${t.rows}`;
};

async function make(options = {}) {
  const s = new Session({ cwd: __dirname, askFirst: false, ...options });
  s.start(100, 30);
  const port = await s.startSharing();
  await until(() => screen(s.mirror).includes('>'), 'prompt');
  return { s, port };
}

test('splitIncomplete holds back only unfinished sequences', () => {
  assert.deepEqual(splitIncomplete('a\x1b[31mb'), ['a\x1b[31mb', '']);
  assert.deepEqual(splitIncomplete('a\x1b[3'), ['a', '\x1b[3']);
  assert.deepEqual(splitIncomplete('a\x1b'), ['a', '\x1b']);
  assert.deepEqual(splitIncomplete('a\x1b]0;title'), ['a', '\x1b]0;title']);
  assert.deepEqual(splitIncomplete('a\x1b]0;title\x1b'), ['a', '\x1b]0;title\x1b']);
  assert.deepEqual(splitIncomplete('a\x1b]0;title\x1b\\b'), ['a\x1b]0;title\x1b\\b', '']);
  assert.deepEqual(splitIncomplete('a\x1b]0;t\x07b'), ['a\x1b]0;t\x07b', '']);
});

test('commands', () => {
  assert.equal(commandFor('claude-resume', true)[1], '/k "claude --dangerously-skip-permissions --resume"');
  assert.equal(commandFor('claude', false)[1], '/k "claude"');
  assert.equal(commandFor('terminal', true)[1], '');
  const resumeId = '0b9d7a52-1111-4222-8333-444455556666';
  assert.equal(commandFor('claude', false, { resumeId, settingsFile: 'C:\\a b\\h.json' })[1], `/k "claude --settings "C:\\a b\\h.json" --resume ${resumeId}"`);
  assert.equal(commandFor('claude', false, { resumeId: 'x & calc' })[1], '/k "claude"', 'anything else is not passed on');
});

test('access control', async (t) => {
  const { s, port } = await make({ askFirst: true });
  t.after(() => s.dispose());

  const bad = new Guest(port, 'wrong');
  await until(() => bad.closed, 'bad key closed');
  assert.equal(bad.got('end').reason, 'badlink');
  assert.ok(!bad.got('snap'));

  const g = new Guest(port, s.key);
  await until(() => g.got('wait'), 'waiting');
  g.send({ t: 'i', d: 'echo SNEAKY\r' });
  await sleep(400);
  assert.ok(!g.got('snap') && !g.got('o'), 'nothing is shown before approval');
  assert.ok(!screen(s.mirror).includes('SNEAKY'), 'nothing can be typed before approval');

  s.answer(s.state().requests[0].id, true);
  await until(() => g.got('snap'), 'snapshot');
  g.send({ t: 'i', d: 'echo ALLOWED\r' });
  await until(() => screen(s.mirror).includes('\nALLOWED'), 'typing works');

  const id = s.state().guests[0].id;
  s.setCanType(id, false);
  g.send({ t: 'i', d: 'echo READONLY\r' });
  await sleep(400);
  assert.ok(!screen(s.mirror).includes('READONLY'), 'view only is enforced by the host');

  // Reconnect without asking, keeping view-only.
  const { resume } = g.got('welcome');
  g.ws.terminate();
  await until(() => !s.state().guests[0].connected, 'drop noticed');
  const again = new Guest(port, s.key, { resume });
  await until(() => again.got('snap'), 'resumed');
  assert.equal(again.got('welcome').canType, false);

  s.removeGuest(id);
  await until(() => again.closed, 'removed');
  const back = new Guest(port, s.key, { resume });
  await until(() => back.got('wait'), 'removed guest must ask again');
  s.answer(s.state().requests[0].id, false);
  await until(() => back.got('end')?.reason === 'declined', 'declined');

  s.stopSharing();
  assert.equal(s.state().sharing, false);
  await assert.rejects(new Promise((ok, no) => http.get({ port, host: '127.0.0.1' }, ok).on('error', no)));
});

test('only web files are served', async (t) => {
  const { s, port } = await make();
  t.after(() => s.dispose());
  const get = (p) => new Promise((ok, no) => http.get({ host: '127.0.0.1', port, path: p }, (r) => { r.resume(); ok(r.statusCode); }).on('error', no));
  for (const p of ['/', '/guest.js', '/termview.js', '/common.js', '/theme.js', '/screen-view.js', '/hello', '/style.css', '/vendor/xterm.js', '/vendor/fonts.css']) assert.equal(await get(p), 200, p);
  for (const p of ['/host.js', '/screen-host.js', '/host.html', '/../package.json', '/vendor/../../package.json', '/vendor/%2e%2e/%2e%2e/src/main.js', '/vendor/..%5c..%5cpackage.json', '/%', '/vendor/none.js']) assert.equal(await get(p), 404, p);
});

test('every viewer shows the same screen through output, late joins and resizes', async (t) => {
  const { s, port } = await make();
  t.after(() => s.dispose());
  const early = new Guest(port, s.key);
  await until(() => early.got('snap'), 'early');
  s.hostInput(`"${process.execPath}" "${path.join(__dirname, 'busy.js')}"\r`);
  await until(() => screen(s.mirror).includes('frame'), 'busy program running');
  const late = [];
  for (const [c, r] of [[132, 40], [90, 24], [160, 45], [101, 31], [120, 35]]) {
    late.push(new Guest(port, s.key));
    await sleep(150);
    s.resize(c, r);
    await sleep(350);
  }
  await until(() => screen(s.mirror).includes('FINISHED'), 'busy program done', 15_000);
  await sleep(500);
  const want = screen(s.mirror);
  assert.match(want, /120x35$/);
  for (const g of [early, ...late]) assert.equal(screen(g.term), want);
});

test('programs get exactly one answer to a terminal query', async (t) => {
  const { s, port } = await make();
  t.after(() => s.dispose());
  const guests = [new Guest(port, s.key), new Guest(port, s.key)];
  await until(() => guests.every((g) => g.got('snap')), 'joined');
  s.hostInput(`"${process.execPath}" "${path.join(__dirname, 'query.js')}"\r`);
  await until(() => /REPLIES=\d+/.test(screen(s.mirror)), 'answer');
  assert.match(screen(s.mirror), /REPLIES=1\b/);
});

test('a flood of output does not lose or reorder anything', async (t) => {
  const { s, port } = await make();
  t.after(() => s.dispose());
  const g = new Guest(port, s.key);
  await until(() => g.got('snap'), 'joined');
  s.hostInput('for /L %i in (1,1,3000) do @echo line %i of a fairly long line of text to fill the pipe\r');
  await until(() => screen(s.mirror).includes('line 3000 of'), 'flood done', 30_000);
  await sleep(500);
  assert.equal(screen(g.term), screen(s.mirror));
});

test('joining after a long history, then resizing, still matches', async (t) => {
  const { s, port } = await make();
  t.after(() => s.dispose());
  s.hostInput('for /L %i in (1,1,1500) do @echo %i a line long enough to wrap once the window becomes much narrower than it was, so that reflow has real work to do here\r');
  await until(() => screen(s.mirror).includes('1500 a line'), 'history', 30_000);
  await sleep(300);
  const g = new Guest(port, s.key);
  await until(() => g.got('snap'), 'joined');
  for (const [c, r] of [[60, 20], [170, 50], [80, 24], [140, 40]]) {
    s.resize(c, r);
    await sleep(400);
    await until(() => screen(g.term) === screen(s.mirror), `same at ${c}x${r}`, 3000);
  }
});
