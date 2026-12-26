'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const WebSocket = require('ws');
const { Room } = require('../src/room');
const { startHooks } = require('../src/hooks');
const { remember, newEntry } = require('../src/recents');
const box = require('../shared/box');
const { newer, findUpdate } = require('../src/update');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 15_000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await sleep(20);
  }
}
class Guest {
  constructor(port, key, name, extra = {}) {
    Object.assign(this, { msgs: [], notes: [], answers: [], chat: [], sys: [], frames: [], room: null });
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    this.ws.on('open', () => this.send({ t: 'hello', key, name, ...extra }));
    this.ws.on('message', (raw, binary) => {
      if (binary) { this.frames.push(raw); return; }
      const m = JSON.parse(raw);
      this.msgs.push(m);
      if (m.t === 'room') this.room = m;
      if (m.t === 'note') this.notes.push(m.text);
      if (m.t === 'prompt') this.answers.push(m);
      if (m.t === 'chat') for (const c of m.list) (c.sys ? this.sys : this.chat).push(c.sys ? c.text : c);
    });
    this.ws.on('close', () => { this.closed = true; });
  }
  send(m) { this.ws.send(JSON.stringify(m)); }
  async prompt(text, cid = `${Math.random()}`) {
    const n = this.answers.length;
    this.send({ t: 'prompt', cid, text });
    await until(() => this.answers.length > n, 'an answer to the prompt');
    return this.answers.at(-1);
  }
  resume() { return this.msgs.find((m) => m.t === 'welcome').resume; }
}
const text = (s) => { const b = s.mirror.buffer.active; let out = ''; for (let y = 0; y < b.length; y++) out += `${b.getLine(y).translateToString(true)}\n`; return out; };

async function make(t, { claude = false, ms = 300, ...options } = {}) {
  let hooks = null;
  let s;
  const sent = [];
  const running = { now: 0, most: 0 };
  if (claude) {
    hooks = await startHooks(os.tmpdir(), (e) => {
      if (e.hook_event_name === 'UserPromptSubmit') { sent.push(e.prompt); running.most = Math.max(running.most, ++running.now); } else running.now--;
      s.claudeEvent(e);
    });
  }
  s = new Room({ cwd: __dirname, askFirst: false, hostName: 'Hana', key: 'KEY', mode: claude ? 'claude' : 'terminal',
    command: claude ? [process.execPath, [path.join(__dirname, 'fake-claude.js'), hooks.url, String(ms)]] : null, ...options });
  t.after(() => { s.dispose(); hooks?.close(); });
  s.start(100, 30);
  const port = await s.startSharing();
  await until(() => (claude ? s._inputEmpty() : text(s).includes('>')), 'program ready');
  const join = async (name, role, extra) => {
    const g = new Guest(port, 'KEY', name, extra);
    await until(() => g.room, `${name} joined`);
    g.id = g.room.you.id;
    if (role) { s.setRole(g.id, role); await until(() => g.room.you.role === role, 'role'); }
    return g;
  };
  return { s, port, join, sent, running };
}

test('guests start as viewers; full control lets them type at once, and is taken away at once', async (t) => {
  const { s, join } = await make(t);
  const a = await join('Ann');
  const b = await join('Bo');
  assert.equal(a.room.you.role, 'view');
  a.send({ t: 'i', d: 'echo SNEAKY\r' });
  await sleep(300);
  assert.ok(!text(s).includes('SNEAKY'));

  s.setRole(a.id, 'control');
  await until(() => a.room.you.keyboard, 'keyboard handed over with the permission');
  a.send({ t: 'i', d: 'echo HELLO%OS:~0,0%ANN\r' });
  await until(() => text(s).includes('\nHELLOANN'), 'typing works');
  assert.equal(b.room.you.role, 'view', 'nobody else changed');

  s.setRole(b.id, 'control');
  await until(() => b.room.you.role === 'control', 'second controller');
  b.send({ t: 'i', d: 'BOTYPES' });
  await until(() => b.notes.some((n) => /Ann has the keyboard/.test(n)), 'told who has it');
  assert.ok(!text(s).includes('BOTYPES'));

  b.send({ t: 'ask', for: 'keyboard' });
  await until(() => s.state().guests[1].asks === 'keyboard', 'host sees the request');
  s.giveKeyboard(b.id);
  b.send({ t: 'i', d: 'echo FROM%OS:~0,0%BO\r' });
  await until(() => text(s).includes('\nFROMBO'), 'handed over');

  s.takeKeyboard();
  b.send({ t: 'i', d: 'TAKENBACK' });
  await until(() => b.notes.some((n) => /took the keyboard back/.test(n)), 'taking it back sticks');
  assert.ok(!text(s).includes('TAKENBACK'));
  a.send({ t: 'i', d: 'echo ANN%OS:~0,0%AGAIN\r' });
  await until(() => text(s).includes('\nANNAGAIN'), 'a free keyboard goes to whoever types');
  a.ws.close();
  await until(() => s.state().keyboard === null, 'leaving gives the keyboard back');
  s.hostInput('echo HOST%OS:~0,0%OK\r');
  await until(() => text(s).includes('\nHOSTOK'), 'the host can always type');
});

test('a guest who asked for the keyboard while only watching gets it with one click', async (t) => {
  const { s, join } = await make(t);
  const a = await join('Ann');
  a.send({ t: 'ask', for: 'keyboard' });
  await until(() => s.state().guests[0].asks, 'asked');
  s.giveKeyboard(a.id);
  a.send({ t: 'i', d: 'echo ONE%OS:~0,0%CLICK\r' });
  await until(() => text(s).includes('\nONECLICK'), 'typed');
});

test('prompts go in one at a time, in order', async (t) => {
  const { s, join, sent, running } = await make(t, { claude: true });
  const [a, b, c] = [await join('Ann', 'direct'), await join('Bo', 'direct'), await join('Cy')];
  assert.equal((await c.prompt('let me in')).ok, false);
  await a.prompt('first');
  await b.prompt('second\nwith two lines');
  await a.prompt('third');
  await b.prompt('fourth');
  await until(() => sent.length === 4 && !s.busy, 'all sent');
  assert.deepEqual(sent.map((x) => x.split('\n')[0].slice(0, 6)), ['first', 'second', 'third', 'fourth']);
  assert.equal(running.most, 1);
});

test('one prompt is one prompt', async (t) => {
  const { s, join, sent } = await make(t, { claude: true, ms: 900 });
  const [a, b] = [await join('Ann', 'direct'), await join('Bo', 'once')];
  for (const bad of ['', '  \n ', '/clear', '!dir', '\x1b\x03']) assert.equal((await b.prompt(bad)).ok, false, JSON.stringify(bad));
  assert.equal(b.room.you.role, 'once', 'a refused prompt costs nothing');
  await a.prompt('from ann');
  await until(() => s.busy, 'busy');
  assert.equal((await b.prompt('from bo', 'same')).ok, true);
  assert.equal((await b.prompt('from bo', 'same')).ok, true, 'a double click is one prompt');
  assert.equal((await b.prompt('another')).ok, false);
  await until(() => b.room.queue[0]?.mine && a.room.queue[0]?.name === 'Bo', 'everyone sees who is next');
  assert.equal(a.room.queue[0].text, undefined, 'but not what they wrote');
  assert.equal(a.room.claude.text, undefined);
  assert.deepEqual([s.state().claude.text, s.state().queue.map((q) => q.text)], ['from ann', ['from bo']], 'the host sees what everyone asked, now and next');
  assert.equal(b.room.you.role, 'once');
  await until(() => sent.length === 2, 'sent');
  await until(() => b.room.you.role === 'view', 'spent once Claude has it');
  assert.equal((await b.prompt('again')).ok, false);
  b.send({ t: 'ask', for: 'prompt' });
  await until(() => s.state().guests[1].asks === 'prompt', 'may ask for another');
  s.setRole(b.id, 'once');
  await until(() => b.room.you.role === 'once' && !b.room.you.asks, 'granted');
});

test('suggestions wait for the host', async (t) => {
  const { s, join, sent } = await make(t, { claude: true });
  const a = await join('Ann', 'suggest');
  await a.prompt('good idea');
  await a.prompt('bad idea');
  await sleep(300);
  assert.equal(sent.length, 0);
  const [good, bad] = s.state().suggestions;
  s.resolveSuggestion(bad.id, false);
  s.resolveSuggestion(good.id, true);
  await until(() => sent.length === 1 && !s.busy, 'approved one is sent');
  assert.deepEqual(sent, ['good idea']);
});

test('the line respects pause, cancel, leaving, removal and lost permission', async (t) => {
  const { s, join, sent } = await make(t, { claude: true, ms: 1500 });
  const guests = await Promise.all(['A1', 'B1', 'C1', 'D1', 'E1'].map((n) => join(n, 'direct')));
  const [a, b, c, d, e] = guests;
  for (const g of guests) await g.prompt(`from ${g.room.you.name}`);
  await until(() => sent.length === 1 && s.queue.length === 4, 'four in line');
  s.setPaused(true);
  b.ws.close();
  s.removeGuest(c.id);
  s.setRole(d.id, 'view');
  await until(() => s.queue.length === 1, 'only one left');
  assert.equal((await a.prompt('while paused')).ok, false);
  await until(() => !s.busy, 'first one finished');
  await sleep(900);
  assert.equal(sent.length, 1, 'nothing goes in while paused');
  s.setPaused(false);
  await until(() => sent.length === 2, 'resumed');
  assert.equal(sent[1], 'from E1');
  await a.prompt('never mind');
  await until(() => a.room.queue.length, 'in line');
  a.send({ t: 'unqueue', id: a.room.queue[0].id });
  await until(() => !s.queue.length, 'cancelled');
  assert.ok(e.room);
});

test('a prompt never answers a menu and never lands on top of half-typed text', async (t) => {
  const { s, join, sent } = await make(t, { claude: true });
  const a = await join('Ann', 'direct');
  s.hostInput('M');
  await until(() => text(s).includes('Allow this?'), 'menu');
  await a.prompt('waits for the menu');
  await sleep(900);
  assert.ok(!text(s).includes('ANSWERED') && !sent.length && s.state().claude.blocked);
  s.hostInput('M');
  await until(() => sent.length === 1 && !s.busy, 'sent after the menu');
  s.hostInput('draft');
  await until(() => text(s).includes('draft'), 'draft');
  await a.prompt('waits for the draft');
  await sleep(900);
  assert.equal(sent.length, 1);
  s.hostInput('\r');
  await until(() => sent.length === 3, 'both sent');
  assert.deepEqual(sent.slice(1), ['draft', 'waits for the draft']);
});

test('chat reaches everyone, late joiners included, but nobody still waiting', async (t) => {
  const { s, port, join } = await make(t);
  const a = await join('Ann');
  const twin = await join('ann');
  assert.equal(twin.room.you.name, 'ann 2');
  assert.equal((await join('Hana')).room.you.name, 'Hana 2', 'nobody can pose as the host');
  a.send({ t: 'chat', text: '  hi <b>all</b>\x1b[2J ' });
  await until(() => twin.chat.length === 1, 'chat');
  assert.equal(twin.chat[0].text, 'hi <b>all</b>[2J');
  s.hostChat('hello');
  const late = await join('Late');
  assert.deepEqual(late.chat.map((m) => m.name), ['Ann', 'Hana']);
  s.setAskFirst(true);
  const w = new Guest(port, 'KEY', 'Waiting');
  await until(() => w.msgs.some((m) => m.t === 'wait'), 'waiting');
  w.send({ t: 'chat', text: 'psst' });
  s.hostChat('secret');
  await sleep(200);
  assert.deepEqual(w.msgs.map((m) => m.t), ['wait']);
  assert.equal(s.chat.filter((m) => !m.sys).length, 3);
  s.answer(s.state().requests[0].id, true, 'suggest');
  await until(() => w.room?.you.role === 'suggest', 'let in with the chosen role');
});

test('the chat says who came, who left and who came back', async (t) => {
  const { s, port, join } = await make(t, { leftAfter: 250 });
  const a = await join('Ann');
  const b = await join('Bo');
  await until(() => a.sys.includes('Bo joined'), 'joining is announced');
  assert.deepEqual(b.sys, ['Ann joined', 'Bo joined'], 'a newcomer reads what happened before');
  b.ws.close();
  await sleep(100);
  assert.ok(!a.sys.includes('Bo left'), 'a blip is not leaving');
  const back = new Guest(port, 'KEY', 'Bo', { resume: b.resume() });
  await until(() => back.room, 'back in without asking');
  await sleep(400);
  assert.ok(!a.sys.includes('Bo left'));
  back.ws.close();
  await until(() => a.sys.includes('Bo left'), 'gone for a while is announced');
  const again = new Guest(port, 'KEY', 'Bo', { resume: b.resume() });
  await until(() => a.sys.includes('Bo is back'), 'and so is coming back');
  again.send({ t: 'bye' });
  await until(() => a.sys.filter((x) => x === 'Bo left').length === 2 && again.closed, 'leaving on purpose is announced at once');
  assert.equal(s.state().guests.length, 1);
  s.setAskFirst(true);
  const knock = new Guest(port, 'KEY', 'Bo', { resume: b.resume() });
  await until(() => knock.msgs.some((m) => m.t === 'wait'), 'after leaving, coming back means knocking');
  s.removeGuest(a.id);
  assert.equal(s.chat.at(-1).text, 'Ann left');
});

test('a locked room lets nobody new in, but people inside can reconnect', async (t) => {
  const { s, port, join } = await make(t);
  const a = await join('Ann');
  s.setLocked(true);
  assert.equal(s.state().locked, true);
  const late = new Guest(port, 'KEY', 'Late');
  await until(() => late.msgs.some((m) => m.t === 'end' && m.reason === 'locked'), 'told it is locked');
  assert.equal(s.state().requests.length, 0);
  a.ws.close();
  const back = new Guest(port, 'KEY', 'Ann', { resume: a.resume() });
  await until(() => back.room, 'someone already inside gets back in');
  s.setLocked(false);
  await join('Later');
});

test('reactions and pointing reach everyone, within limits', async (t) => {
  const { s, port, join } = await make(t);
  const a = await join('Ann');
  const b = await join('Bo');
  const seen = [];
  s.on('react', (m) => seen.push(m));
  s.on('ping', (m) => seen.push(m));
  const got = (g, kind) => g.msgs.filter((m) => m.t === kind);
  a.send({ t: 'react', e: '\u{1F525}' });
  await until(() => got(b, 'react').length === 1, 'reaction');
  assert.deepEqual(got(b, 'react')[0], { t: 'react', e: '\u{1F525}', name: 'Ann' });
  assert.equal(got(a, 'react').length, 1, 'the sender sees it too');
  a.send({ t: 'react', e: '<img src=x>' });
  a.send({ t: 'ping', x: 4, y: 2 });
  a.send({ t: 'ping', x: 4000, y: 2 });
  a.send({ t: 'ping', x: 'nope', y: 2 });
  a.send({ t: 'ping', x: 3, y: 30 });
  a.send({ t: 'ping', x: 99, y: -200 });
  await until(() => got(b, 'ping').length === 2, 'pings');
  await sleep(150);
  assert.deepEqual(got(b, 'ping'), [{ t: 'ping', x: 4, y: 2, name: 'Ann' }, { t: 'ping', x: 99, y: -200, name: 'Ann' }], 'only spots that exist');
  assert.equal(got(b, 'react').length, 1, 'only the reactions on offer');
  s.hostReact('\u2705');
  s.hostPing(0, 0);
  await until(() => got(a, 'react').length === 2 && got(a, 'ping').length === 3, 'from the host');
  assert.equal(got(a, 'ping').at(-1).name, 'Hana');
  assert.equal(seen.length, 5, 'the host window gets every one of them');
  for (let i = 0; i < 30; i++) b.send({ t: 'react', e: '\u{1F44F}' });
  await sleep(300);
  assert.equal(got(a, 'react').length, 2 + 12, 'a flood is cut off');
  s.setPaused(true);
  a.send({ t: 'ping', x: 1, y: 1 });
  await sleep(150);
  assert.equal(got(b, 'ping').length, 3, 'paused guests cannot point');
  s.setAskFirst(true);
  const w = new Guest(port, 'KEY', 'Waiting');
  await until(() => w.msgs.some((m) => m.t === 'wait'), 'waiting');
  w.send({ t: 'react', e: '\u{1F525}' });
  await sleep(150);
  assert.equal(got(a, 'react').length, 14, 'nothing from someone still at the door');
});

test('the terminal can be saved as text', async (t) => {
  const { s } = await make(t);
  s.hostInput(`echo ${'wide'.repeat(40)}\r`);
  await until(() => s.transcript().split('\r\n').some((l) => l === 'wide'.repeat(40)), 'a long line comes back in one piece');
  assert.ok(!/\x1b/.test(s.transcript()), 'no colour codes');
  assert.ok(s.transcript().endsWith('\r\n') && !s.transcript().endsWith('\r\n\r\n'), 'no empty tail');
});

test('names keep whole characters', async (t) => {
  const { join } = await make(t);
  const g = await join(`${'a'.repeat(39)}\u{1F469}\u200D\u{1F4BB}`);
  assert.equal([...g.room.you.name].length, 40);
  assert.ok(g.room.you.name.endsWith('\u{1F469}'), 'an emoji is kept or dropped, never cut in half');
  assert.equal((await join(' \x00\t ')).room.you.name, 'Guest');
});

test('a newer version is noticed, and only from the real place', async () => {
  assert.ok(newer('v1.0.1', '1.0.0') && newer('1.10.0', '1.9.9') && newer('2.0.0', '1.99.99'));
  assert.ok(!newer('1.0.0', '1.0.0') && !newer('0.9.9', '1.0.0') && !newer('latest', '1.0.0'));
  const answer = (body, ok = true) => async () => ({ ok, json: async () => body });
  const good = { tag_name: 'v1.2.0', html_url: 'https://github.com/raheemxghumman/CookSesh/releases/tag/v1.2.0' };
  assert.deepEqual(await findUpdate('1.0.0', answer(good)), { version: '1.2.0', url: good.html_url });
  assert.equal(await findUpdate('1.2.0', answer(good)), null);
  assert.equal(await findUpdate('1.0.0', answer({ ...good, html_url: 'https://example.com/CookSesh' })), null);
  assert.equal(await findUpdate('1.0.0', answer(good, false)), null);
  assert.equal(await findUpdate('1.0.0', async () => { throw new Error('offline'); }), null);
});

test('only approved guests get the screen, slow ones skip, and guests cannot share', async (t) => {
  const { s, port, join } = await make(t);
  const a = await join('Ann');
  let keys = 0;
  s.on('need-key', () => { keys++; });
  const v = new Guest(port, 'KEY', '', { kind: 'screen', resume: a.resume() });
  const spy = new Guest(port, 'KEY', '', { kind: 'screen', resume: 'nope' });
  await until(() => spy.closed, 'refused');
  a.send({ t: 'startScreen', codec: 'vp8' });
  await sleep(100);
  assert.equal(s.screen, null);
  s.startScreen({ codec: 'vp8', w: 640, h: 360 });
  await until(() => v.msgs.some((m) => m.t === 'cfg') && a.room.screen, 'config');
  assert.ok(keys > 0);
  s.screenFrame(false, 1, new Uint8Array(10));
  s.screenFrame(true, 2, new Uint8Array(10));
  for (let i = 0; i < 60; i++) s.screenFrame(false, 3 + i, new Uint8Array(10));
  await sleep(200);
  assert.equal(v.frames[0][0], 1, 'starts with a whole picture');
  assert.equal(v.frames.length, 25, 'a viewer that does not keep up is not flooded');
  s.removeGuest(a.id);
  await until(() => v.closed, 'removal ends the picture too');
});

test('ten guests at most', async (t) => {
  const { port, join } = await make(t);
  await Promise.all(Array.from({ length: 10 }, (_, i) => join(`G${i}`)));
  const extra = new Guest(port, 'KEY', 'Eleven');
  await until(() => extra.msgs.some((m) => m.t === 'end' && m.reason === 'busy'), 'full');
});

test('stopping and starting keeps the key; a new one replaces it', async (t) => {
  const { s, join } = await make(t);
  const a = await join('Ann');
  s.stopSharing();
  await until(() => a.msgs.some((m) => m.reason === 'stopped'), 'told');
  assert.ok(!s.exited, 'the terminal keeps running');
  const port = await s.startSharing();
  const again = new Guest(port, 'KEY', 'Ann');
  await until(() => again.room, 'same key works');
  s.fixedKey = s.key = 'NEW';
  const old = new Guest(port, 'KEY', 'Bo');
  await until(() => old.msgs.some((m) => m.reason === 'badlink'), 'old key refused');
  assert.ok(again.room && !again.closed, 'people inside stay');
});

test('room codes and the locked address', async () => {
  const [id, pass] = [box.code(6), box.code(8)];
  assert.match(id + pass, /^[2-9A-HJKMNP-Z]{14}$/);
  assert.equal(box.clean(` ${box.pretty(pass).toLowerCase()} `), pass);
  const locked = await box.lock(id, pass, { url: 'https://a-b.trycloudflare.com' });
  assert.ok(!locked.includes('trycloudflare'));
  assert.deepEqual(await box.unlock(id, box.pretty(pass).toLowerCase(), locked), { url: 'https://a-b.trycloudflare.com' });
  assert.equal(await box.unlock(id, box.code(8), locked), null);
  assert.equal(await box.unlock(box.code(6), pass, locked), null);
});

test('recent sessions', () => {
  const a = newEntry({ cwd: 'C:\\a', mode: 'claude' });
  let list = remember([], a);
  list = remember(list, newEntry({ cwd: 'C:\\a', mode: 'claude' }));
  assert.equal(list.length, 1, 'the same thing is listed once');
  list = remember(list, newEntry({ cwd: 'C:\\a', mode: 'claude', sessionId: 'x' }));
  assert.equal(list.length, 2, 'a chat with a history is its own entry');
  for (let i = 0; i < 20; i++) list = remember(list, newEntry({ cwd: `C:\\${i}`, mode: 'terminal' }));
  assert.equal(list.length, 12);
});
