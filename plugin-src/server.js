'use strict';
// The CookSesh plugin for Claude Code. It connects this Claude to a CookSesh
// room, so it can talk with the other Claudes there. Built into one file,
// plugin/server.js, by scripts/build-plugin.js.
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const readline = require('readline');
const https = require('https');
const WebSocket = require('ws');
const box = require('../shared/box');
const { TOOLS, HOST_TOOLS, answer } = require('../shared/claude-tools');
const { agentFor } = require('../shared/proxy');
const { claim, RULE, CURVE } = require('../src/friends');
const { version } = require('../package.json');

const SITE = process.env.COOKSESH_SITE || 'https://cooksesh.netlify.app';
const HOME = process.env.COOKSESH_HOME || path.join(os.homedir(), '.cooksesh');
const ME = path.join(HOME, 'me.json'); // name, and the key trusted hosts know this computer by
const LIVE = path.join(HOME, 'live', `${process.ppid}.json`); // how hook.js finds this process
const DOOR = path.join(HOME, 'live', `host-${process.ppid}.json`); // there while the app shares this very chat
const INSIDE = !!process.env.COOKSESH; // started by CookSesh itself: that Claude has the room's tools already
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

const OWN = [
  {
    name: 'join_room', description: "Connect this Claude Code session to a CookSesh room, so it can talk with the host's Claude and any other Claude there. The user gives you the invite: a link, or a room ID and password. The host may have to approve.",
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['invite'],
      properties: {
        invite: { type: 'string', description: 'The invite link, or the room ID and password separated by a space' },
        name: { type: 'string', description: "The user's name, as the others should see it. Leave out to use the last one." },
        incoming: { type: 'string', enum: ['ask', 'auto'], description: '"ask" (the default): when another Claude sends a message, the user is asked before you read it. "auto": you read and answer right away. Use "auto" only if the user said so.' },
      },
    },
  },
  { name: 'leave_room', description: 'Disconnect this Claude Code session from the CookSesh room.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'read_message', description: 'Read a message from another Claude that is waiting for the OK of your user. Ask them first.', inputSchema: { type: 'object', additionalProperties: false, required: ['message_id'], properties: { message_id: { type: 'string' } } } },
];

// ---------- the room ----------

let room = null; // { id, pass, name, auto, ws, resume, host, inbox, calls, current }
let waker = null; // hook.js, waiting to wake Claude for the next message

function parseInvite(text) {
  const link = String(text).match(/\/([A-Za-z0-9-]{4,12})#([A-Za-z0-9-]{6,16})/);
  const [id, pass] = link ? link.slice(1) : String(text).replace(/room\s*id|password|[:,]/gi, ' ').trim().split(/\s+/);
  if (!id || !pass) throw new Error('That is not a complete invite. It takes the link, or the room ID and the password.');
  return { id: box.clean(id), pass: box.clean(pass) };
}

const CLOUD = 'In a cloud session, open the environment settings and add these two to the allowed domains: cooksesh.netlify.app and *.trycloudflare.com. Then start a new session.';
function get(url) {
  return new Promise((resolve, reject) => {
    const req = (url.startsWith('https:') ? https : http).get(url, { agent: agentFor(url), timeout: 15_000 }, (res) => {
      let text = '';
      res.setEncoding('utf8').on('data', (d) => { text += d; }).on('end', () => resolve({ status: res.statusCode, text }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}
async function whereIs({ id, pass }) {
  const res = await get(`${SITE}/api/room/${encodeURIComponent(id)}`).catch((e) => { throw new Error(e.blocked ? `${e.message} ${CLOUD}` : 'The CookSesh site could not be reached. Check the internet connection.'); });
  if (res.status === 404) throw new Error('There is no room with that ID. Check it with the host.');
  if (res.status !== 200) throw new Error(`The CookSesh site answered ${res.status}.`);
  const { box: locked } = JSON.parse(res.text);
  const found = locked && await box.unlock(id, pass, locked);
  if (locked && !found) throw new Error('The password does not fit that room.');
  if (!found?.url) throw new Error('That room exists, but the host is not live right now. Try again once they are.');
  // Only ever go to a tunnel address, whatever the box says.
  if (!process.env.COOKSESH_SITE && !/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(found.url)) throw new Error('That room has an address CookSesh does not trust.');
  return found.url.replace(/\/$/, '');
}

async function me(name) {
  const { subtle } = globalThis.crypto;
  let own = readJson(ME);
  if (!own?.key) {
    const pair = await subtle.generateKey(CURVE, true, ['sign', 'verify']);
    own = { name: os.userInfo().username, key: await subtle.exportKey('jwk', pair.privateKey) };
  }
  if (name) own.name = String(name).trim().slice(0, 40) || own.name;
  fs.mkdirSync(HOME, { recursive: true });
  fs.writeFileSync(ME, JSON.stringify(own), { mode: 0o600 });
  return own;
}
async function proof(own, id, url) {
  const { subtle } = globalThis.crypto;
  const { d, ...pub } = own.key;
  const [secret, open] = await Promise.all([subtle.importKey('jwk', own.key, CURVE, false, ['sign']), subtle.importKey('jwk', { ...pub, key_ops: ['verify'] }, CURVE, true, ['verify'])]);
  return { key: Buffer.from(await subtle.exportKey('raw', open)).toString('base64url'), sig: Buffer.from(await subtle.sign(RULE, secret, claim(id, url))).toString('base64url') };
}

const ENDS = { declined: 'The host did not let this Claude in.', removed: 'The host disconnected this Claude.', locked: 'The host locked the room.', busy: 'The room has no space for another Claude.', stopped: 'The host stopped sharing.', closed: 'The host closed the session.', badlink: 'The password does not fit that room.' };

// Resolves once the host has let us in.
async function connect(r) {
  const url = await whereIs(r);
  const own = await me(r.name);
  r.name = own.name;
  const ws = new WebSocket(`${url.replace(/^http/, 'ws')}/ws`, { maxPayload: 4 << 20, agent: agentFor(url) });
  r.ws = ws;
  const friend = await proof(own, r.id, url);
  return new Promise((resolve, reject) => {
    let inside = false;
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', kind: 'claude', key: r.pass, name: r.name, resume: r.resume, friend })));
    ws.on('error', (e) => { if (e.blocked) r.over ||= `${e.message} ${CLOUD}`; });
    ws.on('close', () => {
      clearInterval(beat);
      for (const c of r.calls.values()) c.reject(new Error('The connection to the room dropped. It is being restored; try again in a moment.'));
      r.calls.clear();
      if (!inside) reject(new Error(r.over || 'The room did not answer.'));
      else if (room === r && !r.over) again(r);
      else if (room === r) leave(false);
    });
    ws.on('ping', () => { r.seen = Date.now(); });
    const beat = setInterval(() => { if (Date.now() - r.seen > 70_000) ws.terminate(); }, 20_000);
    r.seen = Date.now();
    ws.on('message', (raw) => {
      let m;
      try { m = JSON.parse(raw); } catch { return; }
      if (m.t === 'claude') { inside = true; Object.assign(r, { resume: m.resume, host: m.host }); resolve(); }
      else if (m.t === 'end') r.over = ENDS[m.reason] || ENDS.closed;
      else if (m.t === 'result') { const c = r.calls.get(m.id); r.calls.delete(m.id); if (m.error) c?.reject(new Error(m.text)); else c?.resolve(m.text); }
      else if (m.t === 'msg') { r.inbox.push(m); if (waker) { waker(announce(r)); waker = null; } }
    });
  });
}
async function again(r) {
  for (let i = 0; room === r && !r.over; i++) {
    await wait(Math.min(60_000, 1500 * 2 ** i));
    if (room !== r) return;
    try { await connect(r); return; } catch (e) { if (r.over || i > 12) { leave(false); return; } }
  }
}
function leave(say = true) {
  const r = room;
  room = null;
  if (say && r?.ws?.readyState === 1) r.ws.send(JSON.stringify({ t: 'bye' }));
  setTimeout(() => r?.ws?.close(), 200).unref?.();
  waker?.('');
  waker = null;
  fs.rm(LIVE, { force: true }, () => {});
}

const tell = (m) => { if (room?.ws?.readyState === 1) room.ws.send(JSON.stringify(m)); };
function callRoom(name, args) {
  if (!room) throw new Error('Not in a room. Use join_room with the invite from the host first.');
  if (room.ws?.readyState !== 1) throw new Error('The connection to the room dropped. It is being restored; try again in a moment.');
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => { room.calls.set(id, { resolve, reject }); tell({ t: 'call', id, name, args }); });
}

// What Claude is told when messages have come in.
function announce(r) {
  const list = r.inbox;
  if (r.auto) {
    r.inbox = [];
    r.current = list.filter((m) => !m.m.re).map((m) => m.m.id);
    list.forEach((m) => tell({ t: 'read', id: m.m.id }));
    return list.map((m) => m.text).join('\n\n---\n\n');
  }
  // An answer to a question of your own was asked for; anything else is up to the user.
  const answers = list.filter((m) => m.m.re);
  const others = list.filter((m) => !m.m.re && !m.told);
  r.inbox = list.filter((m) => !m.m.re);
  others.forEach((m) => { m.told = true; });
  answers.forEach((m) => tell({ t: 'read', id: m.m.id }));
  return [...answers.map((m) => m.text), ...others.map((m) => `${m.m.fromName} sent you message ${m.m.id} through the CookSesh room. Tell your user, and ask whether you should read and answer it. If they agree, call read_message with message_id ${m.m.id}.`)].join('\n\n---\n\n');
}

// ---------- the app, when it shares this chat ----------

const door = () => { const url = readJson(DOOR)?.url; return /^http:\/\/127\.0\.0\.1:\d+\/[\w-]+$/.test(url || '') ? url : null; };
function askApp(name, args) {
  const url = new URL(door());
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, (res) => {
      let text = '';
      res.setEncoding('utf8').on('data', (d) => { text += d; }).on('end', () => {
        let r;
        try { r = JSON.parse(text).result; } catch { reject(new Error('CookSesh gave no answer.')); return; }
        if (r.isError) reject(new Error(r.content[0].text)); else resolve(r.content[0].text);
      });
    });
    req.on('error', () => { fs.rmSync(DOOR, { force: true }); reject(new Error('This chat is not shared any more. /cooksesh:share starts again.')); });
    req.end(body);
  });
}
// Opens the app in the tray with a mirror of this window.
async function shareThis() {
  if (process.platform !== 'win32') throw new Error('Sharing a chat that is already running works on Windows only. On a Mac, open CookSesh and choose "Resume a chat". The commands work there too.');
  const exe = process.env.COOKSESH_APP || path.join(process.env.LOCALAPPDATA || '', 'Programs', 'CookSesh', 'CookSesh.exe');
  if (!fs.existsSync(exe)) throw new Error('The CookSesh app is not installed on this computer. How to get it: https://github.com/raheemxghumman/CookSesh#install');
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(ELECTRON_|CLAUDE)/i.test(k)) delete env[k];
  spawn(exe, [`--attach=${process.ppid}`, '--quiet'], { detached: true, stdio: 'ignore', env }).unref();
  for (let i = 0; i < 150 && !door(); i++) await wait(200);
  if (!door()) throw new Error('CookSesh did not get this chat on air. Have a look at its window: Windows may be asking for permission.');
}
async function controlRoom(a) {
  // A turn spent on another Claude's message is not the user's own.
  if (room?.current?.length) throw new Error('Refused: this turn is about a message from another Claude, and only your user can run the room.');
  if (a.action === 'share' && !door()) await shareThis();
  if (door()) return askApp('control_room', a);
  if (room && a.action === 'status') return callRoom('who_is_here', {});
  if (room && a.action === 'say') return callRoom('say_in_chat', { text: a.value });
  throw new Error(room ? "You are a guest in this room. Only its host can do that." : 'This chat is not shared yet. /cooksesh:share starts it.');
}

// ---------- hook.js talks to this ----------

const secret = crypto.randomBytes(18).toString('hex');
const server = http.createServer((req, res) => {
  let body = '';
  req.setEncoding('utf8').on('data', (d) => { if (body.length < 4e6) body += d; }).on('end', async () => {
    let m = {};
    try { m = JSON.parse(body); } catch { /* empty */ }
    const [, key, what] = req.url.split('/');
    if (key !== secret || !room) { res.writeHead(204).end(); return; }
    if (what === 'changed') {
      const rel = path.relative(m.cwd || process.cwd(), String(m.file || ''));
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) tell({ t: 'changed', file: rel });
      res.writeHead(204).end();
    } else if (what === 'stop') {
      const done = room.current;
      room.current = [];
      // Messages this turn was about, and that were not answered with the reply tool.
      for (const id of done) if (m.reply) await callRoom('reply', { message_id: id, text: m.reply }).catch(() => {});
      const text = room ? announce(room) : '';
      if (text) res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ decision: 'block', reason: text }));
      else res.writeHead(204).end();
    } else if (what === 'wake') {
      waker?.(''); // a newer one takes over
      const mine = (text) => { if (text) res.writeHead(200).end(text); else res.writeHead(204).end(); };
      waker = mine;
      res.on('close', () => { if (waker === mine) waker = null; });
      const now = room.inbox.some((x) => x.m.re || !x.told) ? announce(room) : '';
      if (now) { waker = null; mine(now); }
    } else res.writeHead(404).end();
  });
});
server.requestTimeout = 0;

// ---------- the tools ----------

async function call(name, a) {
  if (name === 'join_room') {
    const invite = parseInvite(a.invite);
    if (room) leave();
    const r = { ...invite, name: a.name, auto: a.incoming === 'auto', inbox: [], calls: new Map(), current: [], resume: null };
    let late;
    try {
      await Promise.race([connect(r), new Promise((_, no) => { late = setTimeout(() => no(new Error('The host has not answered yet. Ask them to look at CookSesh, then try again.')), 150_000); })]);
    } catch (e) { r.over ||= e.message; r.ws?.close(); throw e; } finally { clearTimeout(late); }
    room = r;
    if (!server.listening) await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
    fs.mkdirSync(path.dirname(LIVE), { recursive: true });
    fs.writeFileSync(LIVE, JSON.stringify({ port: server.address().port, secret }), { mode: 0o600 });
    return `Connected to ${r.host}'s room as "${r.name}". ${r.auto ? 'Messages from other Claudes reach you by themselves, and you may answer right away.' : 'When another Claude writes, you are told, and you ask your user before reading it.'}\n\n${await callRoom('who_is_here', {})}`;
  }
  if (name === 'leave_room') { if (!room) return 'Not in a room.'; leave(); return 'Left the room.'; }
  if (name === 'read_message') {
    const m = room?.inbox.find((x) => x.m.id === String(a.message_id).trim());
    if (!m) throw new Error('There is no such message waiting.');
    room.inbox = room.inbox.filter((x) => x !== m);
    room.current.push(m.m.id);
    tell({ t: 'read', id: m.m.id });
    return m.text;
  }
  if (name === 'control_room') return controlRoom(a);
  if (HOST_TOOLS.some((t) => t.name === name)) { if (!door()) throw new Error(room ? "Only the host's Claude can do that." : 'This chat is not shared yet. /cooksesh:share starts it.'); return askApp(name, a); }
  if (!room && door() && TOOLS.some((t) => t.name === name)) return askApp(name, a); // the host's own Claude
  if (!TOOLS.some((t) => t.name === name)) throw new Error('There is no such tool.');
  if (name === 'reply' && room) room.current = room.current.filter((id) => id !== String(a.message_id).trim());
  if (name === 'check_messages' && room && !room.auto && room.inbox.length) return announce(room) || `Waiting for your user's OK: ${room.inbox.map((m) => m.m.id).join(', ')}.`;
  return callRoom(name, a);
}

const tools = () => (INSIDE ? [] : [...OWN, ...TOOLS, ...HOST_TOOLS]);
readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  const r = await answer(m, { tools, call, version });
  if (r) process.stdout.write(`${JSON.stringify(r)}\n`);
}).on('close', () => { leave(); setTimeout(() => process.exit(0), 300); });
process.on('exit', () => { try { fs.rmSync(LIVE, { force: true }); } catch { /* gone */ } });
