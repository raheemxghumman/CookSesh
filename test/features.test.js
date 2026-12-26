'use strict';
// Files, pictures, votes, trusted friends, voice, preview, recap, and the talk
// between Claudes, with the plugin running for real.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const WebSocket = require('ws');
const { Room } = require('../src/room');
const { startHooks } = require('../src/hooks');
const { startPreview } = require('../src/preview');
const { LogReader } = require('../src/attach');
const { recap } = require('../src/recap');
const { looksSecret } = require('../src/activity');
const { claim, setFriend, RULE, CURVE } = require('../src/friends');
const box = require('../shared/box');

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
async function until(fn, what, ms = 10_000) {
  for (const end = Date.now() + ms; ;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await sleep(15);
  }
}
const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cooksesh-f-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

class Guest {
  constructor(port, key, name, extra = {}) {
    Object.assign(this, { port, room: null, notes: [], feed: { turns: new Map(), changes: new Map(), talk: new Map() }, binary: [], msgs: [] });
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    this.ws.on('open', () => this.send({ t: 'hello', key, name, ...extra }));
    this.ws.on('message', (raw, binary) => {
      if (binary) { this.binary.push(raw); return; }
      const m = JSON.parse(raw);
      this.msgs.push(m);
      if (m.t === 'room') this.room = m;
      if (m.t === 'note') this.notes.push(m.text);
      if (m.t === 'welcome') this.resume = m.resume;
      if (m.t === 'feed') for (const k of ['turns', 'changes', 'talk']) { if (m.all) this.feed[k].clear(); for (const x of m[k] || []) this.feed[k].set(x.id, x); }
    });
    this.ws.on('close', () => { this.closed = true; });
  }
  send(m) { this.ws.send(JSON.stringify(m)); }
  http(url, options = {}) { return fetch(`http://127.0.0.1:${this.port}${url}`, { ...options, headers: { authorization: `Bearer ${this.resume}`, connection: 'close' } }); }
}
// A room whose terminal never runs: Claude's events are made up here.
async function make(t, options = {}) {
  const dir = tmp(t);
  const s = new Room({ cwd: dir, mode: 'claude', askFirst: false, hostName: 'Sam', key: 'PASSWORD', dropDir: path.join(dir, 'pictures'), ...options });
  s.typed = [];
  s._pump = () => { // Claude takes each prompt at once
    const q = s.queue[0];
    if (!q || s.busy || s.injecting) return;
    s.injecting = q;
    s.typed.push(q.send || q.text);
    setImmediate(() => s.claudeEvent({ hook_event_name: 'UserPromptSubmit', prompt: q.send || q.text, session_id: 'x' }));
  };
  s._snapshot = (cb) => cb({ t: 'snap', cols: 80, rows: 24, d: '' });
  const port = await s.startSharing();
  t.after(() => s.dispose());
  const join = async (name, extra) => { const g = new Guest(port, 'PASSWORD', name, extra); await until(() => g.room, `${name} is in`); return g; };
  const says = (text) => s.claudeEvent({ hook_event_name: 'Stop', last_assistant_message: text });
  return { s, port, dir, join, says };
}

test('replies, catching up, and "Claude is done"', async (t) => {
  const { s, join, says } = await make(t);
  const early = await join('Ana');
  s.claudeEvent({ hook_event_name: 'UserPromptSubmit', prompt: 'Add a timer', at: Date.now() - 60_000 });
  says('Done. The **timer** works.');
  const late = await join('Leo');
  await until(() => [...late.feed.turns.values()].some((x) => x.reply === 'Done. The **timer** works.' && x.by === 'Sam' && x.prompt === 'Add a timer'), 'the late guest catches up');
  const done = await until(() => early.msgs.find((m) => m.t === 'done'), 'the done alert');
  assert.equal(done.by, 'Sam');
  assert.ok(done.secs >= 59);
  assert.equal(early.feed.turns.size, 1, 'one turn, updated in place');
});

test('changes are readable, secrets are not, and the host can keep changes private', async (t) => {
  const { s, dir, join } = await make(t);
  const g = await join('Ana');
  s.claudeEvent({ hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(dir, 'src', 'app.js') }, tool_response: { structuredPatch: [{ newStart: 4, lines: [' a', '-b', '+c', '+d'] }] } });
  s.claudeEvent({ hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: path.join(dir, '.env'), content: 'TOKEN=abc123' }, tool_response: { type: 'create' } });
  s.claudeEvent({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'x' }, tool_response: { bashEditDiff: { files: [{ filePath: path.join(dir, 'b.txt'), created: true, hunks: [{ newStart: 1, lines: ['+hi'] }] }] } } });
  await until(() => g.feed.changes.size === 3, 'the changes');
  const [edit, env, made] = [...g.feed.changes.values()];
  assert.deepEqual([edit.file, edit.add, edit.del, edit.kind], ['src/app.js', 2, 1, 'changed']);
  assert.ok(env.secret && !env.hunks.length && !JSON.stringify(g.msgs).includes('abc123'), 'the secret never left');
  assert.equal(made.kind, 'created');
  s.setShareChanges(false);
  await until(() => g.feed.changes.size === 0 && g.room.shareChanges === false, 'changes are gone');
  s.claudeEvent({ hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: path.join(dir, 'c.txt'), content: 'x' }, tool_response: {} });
  await sleep(60);
  assert.equal(g.feed.changes.size, 0);
  assert.ok(looksSecret('C:\\a\\id_rsa') && looksSecret('/x/.env.local') && looksSecret('server.pem') && !looksSecret('.env.example') && !looksSecret('monkey.js'));
});

test('only files the host added can be downloaded, and only from inside the room', async (t) => {
  const { s, dir, port, join } = await make(t);
  const g = await join('Ana');
  const file = path.join(dir, 'r\u00e9port "1".txt'.replace(/"/g, '_'));
  fs.writeFileSync(file, 'hello');
  fs.writeFileSync(path.join(dir, 'private.txt'), 'no');
  const f = s.addFile(file);
  await until(() => g.room.files.length === 1, 'the file is listed');
  assert.ok(!JSON.stringify(g.room).includes(dir.replace(/\\/g, '\\\\')), 'guests never see where it is');
  const res = await g.http(`/file/${f.id}`);
  assert.equal(await res.text(), 'hello');
  assert.match(res.headers.get('content-disposition'), /^attachment/);
  fs.writeFileSync(file, 'newer text');
  assert.equal(await (await g.http(`/file/${f.id}`)).text(), 'newer text');
  assert.equal((await fetch(`http://127.0.0.1:${port}/file/${f.id}`)).status, 403);
  assert.equal((await g.http('/file/..%2Fprivate.txt')).status, 404);
  s.removeFile(f.id);
  assert.equal((await g.http(`/file/${f.id}`)).status, 404);
  assert.throws(() => s.addFile(dir), /folder/);
  s.offerFile('private.txt', 'notes');
  assert.equal(s.files.length, 0, 'an offer shares nothing');
  s.resolveOffer(s.offers[0].id, true);
  assert.equal(s.files[0].name, 'private.txt');
});

test('a prompt can carry pictures, real ones, from people who may prompt', async (t) => {
  const { s, join, says } = await make(t, { defaultRole: 'direct' });
  const g = await join('Ana');
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(50)]);
  const { id } = await (await g.http('/upload', { method: 'POST', body: png })).json();
  assert.equal((await g.http('/upload', { method: 'POST', body: 'MZ not a picture' })).status, 415);
  g.send({ t: 'prompt', cid: 'a', text: 'Why is this crooked?', images: [id, 'nonsense'] });
  await until(() => s.typed.length, 'the prompt');
  const file = s.images.get(id).path;
  assert.ok(s.typed[0].startsWith('Why is this crooked?') && s.typed[0].includes(file) && fs.existsSync(file));
  assert.equal([...s.activity.turns].at(-1).prompt, 'Why is this crooked?', 'the path is not shown');
  says('Fixed.');
  const w = await join('Leo');
  s.setRole([...s.guests.values()].find((x) => x.name === 'Leo').id, 'view');
  assert.equal((await w.http('/upload', { method: 'POST', body: png })).status, 403);
});

test('guests vote on ideas, once each and not for their own', async (t) => {
  const { s, join } = await make(t, { defaultRole: 'suggest' });
  const [a, b, c] = [await join('Ana'), await join('Leo'), await join('Mia')];
  a.send({ t: 'prompt', cid: '1', text: 'First idea' });
  b.send({ t: 'prompt', cid: '2', text: 'Second idea' });
  const list = await until(() => c.room.suggestions?.length === 2 && c.room.suggestions, 'both ideas');
  const id = list.find((x) => x.text === 'Second idea').id;
  c.send({ t: 'vote', id }); a.send({ t: 'vote', id }); b.send({ t: 'vote', id });
  await until(() => s.state().suggestions[0].votes === 2, 'two votes');
  assert.equal(s.state().suggestions[0].text, 'Second idea', 'the favourite comes first');
  c.send({ t: 'vote', id });
  await until(() => s.state().suggestions[0].votes === 1, 'a vote taken back');
});

test('a trusted friend skips the knock; a copied or old proof does not', async (t) => {
  const { s, port } = await make(t, { askFirst: true });
  const { subtle } = globalThis.crypto;
  const pair = await subtle.generateKey(CURVE, true, ['sign', 'verify']);
  const key = Buffer.from(await subtle.exportKey('raw', pair.publicKey)).toString('base64url');
  const proof = async (id, url) => ({ key, sig: Buffer.from(await subtle.sign(RULE, pair.privateKey, claim(id, url))).toString('base64url') });
  s.where = { id: 'ROOM22', url: 'https://a.trycloudflare.com' };
  s.on('friend', (f, on) => { s.friends = setFriend(s.friends, f, on); });
  const first = new Guest(port, 'PASSWORD', 'Ana', { friend: await proof('ROOM22', 'https://a.trycloudflare.com') });
  await until(() => s.requests.size === 1, 'she knocks the first time');
  s.answer([...s.requests.keys()][0], true, 'direct');
  await until(() => first.room, 'in');
  assert.equal(s.state().guests[0].friend, 'can');
  s.trust(s.state().guests[0].id, true);
  first.send({ t: 'bye' });
  await until(() => first.closed, 'left');
  const again = new Guest(port, 'PASSWORD', 'Ana', { friend: await proof('ROOM22', 'https://a.trycloudflare.com') });
  await until(() => again.room, 'straight in');
  assert.equal(again.room.you.role, 'direct', 'with the role she had');
  new Guest(port, 'PASSWORD', 'Eve', { friend: await proof('OTHER2', 'https://a.trycloudflare.com') }); // made for another room
  await until(() => s.requests.size === 1, 'that proof only gets a knock');
});

test('voice reaches the others in voice, marked with who speaks', async (t) => {
  const { s, port, join } = await make(t);
  const heard = [];
  s.on('voice', (p) => heard.push(p));
  s.hostVoice(true);
  const [a, b, c] = [await join('Ana'), await join('Leo'), await join('Mia')];
  const talk = async (g) => { const w = new WebSocket(`ws://127.0.0.1:${port}/ws`); w.got = []; w.on('message', (raw, bin) => bin && w.got.push(raw)); await new Promise((r) => { w.on('open', r); }); w.send(JSON.stringify({ t: 'hello', kind: 'voice', key: 'PASSWORD', resume: g.resume })); return w; };
  const [va, vb] = [await talk(a), await talk(b)];
  await until(() => s.voice.in.size === 3, 'three in voice');
  va.send(Buffer.from('sound'));
  await until(() => heard.length && vb.got.length, 'both others hear it');
  const n = s.voice.state().find((v) => v.name === 'Ana').n;
  assert.deepEqual([vb.got[0][0], vb.got[0].subarray(1).toString()], [n, 'sound']);
  assert.ok(!va.got.length && !c.binary.length, 'not the speaker, and nobody outside voice');
  va.send(JSON.stringify({ t: 'mute', on: true }));
  await until(() => s.voice.state().find((v) => v.name === 'Ana').muted, 'muted');
  va.send(Buffer.from('more'));
  s.voice.say('host', Buffer.from('host'));
  await until(() => vb.got.length === 2, 'the host is heard');
  assert.equal(heard.length, 1, 'a muted guest is not');
});

test('live preview opens one port, and only with its key', async (t) => {
  const site = http.createServer((q, r) => { r.setHeader('x-host', q.headers.host); r.end(`page ${q.url} ${q.headers.cookie || ''}`); });
  await new Promise((r) => { site.listen(0, '127.0.0.1', r); });
  const p = await startPreview(site.address().port, { secure: false });
  t.after(() => { site.close(); p.close(); });
  const base = `http://127.0.0.1:${p.port}`;
  const get = (url, cookie) => fetch(url, { redirect: 'manual', headers: { connection: 'close', ...(cookie ? { cookie } : {}) } });
  assert.equal((await get(`${base}/`)).status, 403);
  assert.equal((await get(`${base}/?cooksesh=wrong`)).status, 403);
  const enter = await get(p.entry(base));
  assert.equal(enter.status, 302);
  const cookie = enter.headers.get('set-cookie').split(';')[0];
  const res = await get(`${base}/a?b=1`, `mine=1; ${cookie}`);
  assert.equal(await res.text(), 'page /a?b=1 mine=1', 'the page never sees the key');
  assert.equal(res.headers.get('x-host'), `localhost:${site.address().port}`);
});

test("the log of a running chat becomes the same events as Claude's hooks", () => {
  const got = [];
  const r = new LogReader((e) => got.push(e));
  const put = (o) => r.line(JSON.stringify({ sessionId: 's', timestamp: '2026-01-01T00:00:00Z', ...o }));
  put({ type: 'user', message: { content: 'Fix it' } });
  put({ type: 'user', isMeta: true, message: { content: 'hidden' } });
  put({ type: 'assistant', message: { stop_reason: 'tool_use', content: [{ type: 'text', text: 'Looking.' }, { type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: '/a' } }] } });
  put({ type: 'user', toolUseResult: { filePath: '/a', structuredPatch: [] }, message: { content: [{ type: 'tool_result', tool_use_id: 't1' }] } });
  put({ type: 'assistant', message: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Fixed.' }] } });
  put({ type: 'system', subtype: 'turn_duration' });
  put({ type: 'user', message: { content: '<command-name>/clear</command-name>' } });
  assert.deepEqual(got.map((e) => e.hook_event_name), ['UserPromptSubmit', 'PostToolUse', 'Stop']);
  assert.equal(got[2].last_assistant_message, 'Fixed.');
});

test('the recap holds prompts, replies, files and notes', () => {
  const text = recap({ title: 'pasta', startedAt: 0, people: ['Sam', 'Ana'], turns: [{ by: 'Ana', prompt: 'Hi', reply: '# Big\nok', at: 1, end: 2001 }], changes: [{ file: 'a.js', kind: 'changed', add: 2, del: 1 }], files: [{ name: 'x.zip', by: 'Sam' }], notes: [{ by: 'Sam', text: 'Use UTC' }], talk: [], chat: [{ sys: true, text: 'joined' }] });
  for (const part of ['with Sam, Ana', '`a.js`: changed, 2 lines added', 'x.zip (Sam)', 'Use UTC', '### Ana', '> Hi', '#### Big']) assert.ok(text.includes(part), part);
  assert.ok(!text.includes('## Chat'));
});

// ---------- Claude to Claude ----------

// Runs the plugin the way Claude Code does: over its standard input and output.
async function plugin(t, site, home) {
  const env = { ...process.env, COOKSESH_SITE: site, COOKSESH_HOME: home };
  delete env.COOKSESH;
  const p = spawn(process.execPath, [path.join(__dirname, '..', 'plugin', 'server.js')], { env, stdio: ['pipe', 'pipe', 'inherit'] });
  t.after(() => p.kill());
  const waiting = new Map();
  let buf = '';
  let n = 0;
  p.stdout.setEncoding('utf8').on('data', (d) => { buf += d; const l = buf.split('\n'); buf = l.pop(); for (const x of l) { const m = JSON.parse(x); waiting.get(m.id)?.(m); } });
  const rpc = (method, params) => new Promise((resolve) => { const id = ++n; waiting.set(id, resolve); p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
  const use = async (name, args = {}) => { const { result } = await rpc('tools/call', { name, arguments: args }); return { text: result.content[0].text, error: !!result.isError }; };
  // hook.js finds the server by the process that started both, which here is this test.
  const hook = (what, event = {}) => new Promise((resolve) => {
    const h = spawn(process.execPath, [path.join(__dirname, '..', 'plugin', 'hook.js'), what], { env });
    let out = ''; let err = '';
    h.stdout.on('data', (d) => { out += d; }); h.stderr.on('data', (d) => { err += d; });
    h.on('close', (code) => resolve({ code, out, err }));
    h.stdin.end(JSON.stringify(event));
  });
  return { rpc, use, hook };
}
async function withSite(t, port) {
  const locked = await box.lock('ROOM22', 'PASSWORD', { url: `http://127.0.0.1:${port}`, v: 2 });
  const site = http.createServer((q, r) => { r.statusCode = q.url.endsWith('/ROOM22') ? 200 : 404; r.end(JSON.stringify({ box: locked })); });
  await new Promise((r) => { site.listen(0, '127.0.0.1', r); });
  t.after(() => site.close());
  return `http://127.0.0.1:${site.address().port}`;
}

test('two Claudes talk: the host decides, answers travel back, notes are shared', async (t) => {
  const { s, port, says } = await make(t, { askFirst: true, claudes: { askWait: 5000 } });
  const site = await withSite(t, port);
  const p = await plugin(t, site, tmp(t));
  const { result } = await p.rpc('tools/list');
  assert.ok(['join_room', 'ask_claude', 'reply'].every((n) => result.tools.some((x) => x.name === n)));
  assert.match((await p.use('who_is_here')).text, /join_room/);
  assert.match((await p.use('join_room', { invite: 'https://x/ROOM22#WRONGPWD' })).text, /password/);
  const joining = p.use('join_room', { invite: 'https://cooksesh.netlify.app/ROOM22#PASSWORD', name: 'Ana', incoming: 'auto' });
  const r = await until(() => [...s.requests.values()][0], 'the knock');
  assert.equal(r.kind, 'claude');
  s.answer(r.id, true);
  assert.match((await joining).text, /Connected to Sam's room[\s\S]*Sam's Claude/);

  // Ana's Claude asks. The host has to pass it on.
  const asking = p.use('ask_claude', { to: 'Sam', message: 'Which port does the API use?' });
  const m = await until(() => s.claudes.talk.find((x) => x.state === 'review'), 'waits for the host');
  assert.equal(s.typed.length, 0, 'nothing reached Claude yet');
  s.decideMessage(m.id, true);
  await until(() => s.typed.length === 1, 'Claude got it');
  assert.match(s.typed[0], /from Ana's Claude[\s\S]*Which port/);
  await until(() => s.busy, 'working on it');
  says('It uses port 4000.');
  assert.match((await asking).text, /Sam's Claude[\s\S]*port 4000/);

  // The host's Claude asks back, through its own tools. Ana's Claude is idle: it is woken.
  const waking = p.hook('wake');
  await sleep(250);
  const back = s.claudes.call('host', 'ask_claude', { to: "Ana's Claude", message: 'Can you take the login page?' });
  const woke = await waking;
  assert.equal(woke.code, 2, 'exit code 2 wakes Claude');
  assert.match(woke.err, /login page/);
  const stop = await p.hook('stop', { last_assistant_message: 'Yes, starting now.' });
  assert.equal(stop.out, '', 'nothing else is waiting');
  assert.match(await back, /Yes, starting now/);

  await p.use('share_note', { text: 'The API runs on 4000' });
  assert.match(await s.claudes.call('host', 'read_notes', {}), /4000 \(Ana's Claude\)/);
  await s.claudes.call('host', 'set_working_on', { task: 'login', files: ['src/login.js'] });
  assert.match((await p.use('set_working_on', { task: 'forms', files: ['src/login.js'] })).text, /Sam's Claude is also in src\/login\.js/);
  await p.hook('changed', { cwd: path.resolve('/x'), tool_input: { file_path: path.resolve('/x/a/b.js') } });
  await until(() => [...s.claudes.peers.values()][0].changed[0] === 'a/b.js', 'the changed file');
  assert.match((await p.use('offer_file', { path: 'x' })).text, /no such tool/);
  await p.use('leave_room');
  await until(() => s.claudes.peers.size === 0, 'left');
});

test('a careful guest is asked before reading, and endless talk stops for a person', async (t) => {
  const { s, port } = await make(t, { claudes: { askWait: 100, limit: 3 } });
  const p = await plugin(t, await withSite(t, port), tmp(t));
  await p.use('join_room', { invite: 'Room ID: ROOM22, password: PASS-WORD', name: 'Leo' });
  await s.claudes.call('host', 'ask_claude', { to: 'Leo', message: 'The secret plan' });
  const stop = JSON.parse((await p.hook('stop', {})).out);
  assert.equal(stop.decision, 'block');
  assert.ok(!stop.reason.includes('secret plan') && /read_message/.test(stop.reason));
  assert.match((await p.use('read_message', { message_id: 'm1' })).text, /secret plan/);
  for (let i = 0; i < 3; i++) await s.claudes.call('host', 'ask_claude', { to: 'all', message: `again ${i}` });
  assert.ok(s.claudes.held && s.claudes.talk.at(-1).state === 'held');
  s.claudesGoOn();
  assert.ok(!s.claudes.held && s.claudes.talk.at(-1).state === 'sent');
  s.setClaudesPaused(true);
  await assert.rejects(s.claudes.call('host', 'ask_claude', { to: 'Leo', message: 'x' }), /paused/);
});

test("the host's Claude gets the room's tools over HTTP", async (t) => {
  const calls = [];
  const h = await startHooks(tmp(t), () => {}, async (name, args) => { calls.push([name, args]); return 'ok'; });
  t.after(() => h.close());
  const { mcpServers } = JSON.parse(fs.readFileSync(h.mcpFile, 'utf8'));
  const rpc = async (method, params) => { const r = await fetch(mcpServers.cooksesh.url, { method: 'POST', headers: { connection: 'close' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }); return (await r.json()).result; };
  assert.equal((await rpc('initialize', { protocolVersion: '2025-06-18' })).serverInfo.name, 'cooksesh');
  assert.ok((await rpc('tools/list')).tools.some((x) => x.name === 'offer_file'));
  assert.equal((await rpc('tools/call', { name: 'share_note', arguments: { text: 'x' } })).content[0].text, 'ok');
  assert.deepEqual(calls, [['share_note', { text: 'x' }]]);
  assert.ok(JSON.parse(fs.readFileSync(h.file, 'utf8')).permissions.allow.every((x) => !/ask|reply|offer|share/.test(x)), 'nothing that sends is allowed by itself');
});
