'use strict';
// One shared terminal: the shell process, an off-screen mirror of its screen,
// and the web server guests connect to.
//
// Every viewer (host window and guests) receives the same ordered stream of
// output and resize messages, so every screen shows the same grid. Late
// joiners start from a snapshot of the mirror.
const { EventEmitter } = require('events');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const pty = require('node-pty');
const { WebSocketServer } = require('ws');
const { Terminal } = require('@xterm/headless');
const { SerializeAddon } = require('@xterm/addon-serialize');
const { Unicode11Addon } = require('@xterm/addon-unicode11');

const WEB_DIR = path.join(__dirname, '..', 'web');
const SCROLLBACK = 5000;
const SNAPSHOT_SCROLLBACK = 1000;
const FLUSH_MS = 5;
const HOLD_MS = 100;
const HOST_HIGH_WATER = 1_000_000;
const HOST_LOW_WATER = 200_000;
const GUEST_HIGH_WATER = 4_000_000;
const GUEST_LOW_WATER = 200_000;
const MAX_CONNECTIONS = 60; // a guest may hold three: the terminal, the screen and voice
const MAX_GUESTS = 10;
const GRACE_MS = 2 * 60_000; // a dropped guest may come back this long without asking again

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
};
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; " +
  "img-src 'self' data: blob:; connect-src 'self' ws: wss:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

// Split off a trailing, unfinished escape sequence so that a snapshot can never
// fall in the middle of one.
function splitIncomplete(s) {
  let state = 0; // 0 text, 1 after ESC, 2 CSI, 3 string (OSC/DCS/...), 4 ESC in string
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (state === 0) {
      if (c === 0x1b) { state = 1; start = i; }
    } else if (state === 1) {
      if (c === 0x5b) state = 2;
      else if (c === 0x5d || c === 0x50 || c === 0x5f || c === 0x5e || c === 0x58) state = 3;
      else if (c === 0x1b) start = i;
      else if (c >= 0x20 && c <= 0x2f) state = 1;
      else state = 0;
    } else if (state === 2) {
      if (c === 0x1b) { state = 1; start = i; } else if (c >= 0x40 && c <= 0x7e) state = 0;
    } else if (state === 3) {
      if (c === 0x07) state = 0;
      else if (c === 0x1b) state = 4;
    } else {
      state = c === 0x1b ? 4 : c === 0x5c ? 0 : 3;
    }
  }
  return state === 0 ? [s, ''] : [s.slice(0, start), s.slice(start)];
}

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, Math.floor(Number(n)) || lo));
const cleanName = (s) => [...String(s ?? '').replace(/[\p{C}\s]+/gu, ' ').trim()].slice(0, 40).join('').trim() || 'Guest'; // whole characters, so no emoji is cut in half
const randomKey = () => crypto.randomBytes(24).toString('base64url');
function sameKey(a, b) {
  const h = (x) => crypto.createHash('sha256').update(String(x)).digest();
  return crypto.timingSafeEqual(h(a), h(b));
}

function childEnv() {
  const env = { ...process.env, COLORTERM: 'truecolor', COOKSESH: '1' }; // the plugin sees that this Claude is in a room already
  // Do not let the shell believe it runs inside another Claude Code or Electron.
  for (const k of Object.keys(env)) {
    if (/^(CLAUDECODE|CLAUDE_CODE_(ENTRYPOINT|SSE_PORT|SESSION_ID|CHILD_SESSION|EXECPATH)|ELECTRON_.*|NODE_OPTIONS)$/i.test(k)) delete env[k];
  }
  if (process.platform !== 'win32') env.TERM = 'xterm-256color';
  return env;
}

// What to run. Claude runs inside cmd, so leaving Claude returns to a prompt.
function commandFor(mode, bypass, { resumeId = null, settingsFile = null, mcpFile = null, pluginDir = null } = {}) {
  const flags = [];
  if (mcpFile) flags.push(`--mcp-config "${mcpFile}"`); // the room's tools
  if (pluginDir) flags.push(`--plugin-dir "${pluginDir}"`); // the /cooksesh: commands
  if (settingsFile) flags.push(`--settings "${settingsFile}"`);
  if (bypass) flags.push('--dangerously-skip-permissions');
  if (/^[0-9a-f-]{36}$/i.test(resumeId || '')) flags.push(`--resume ${resumeId}`);
  else if (mode === 'claude-resume') flags.push('--resume');
  const claude = ['claude', ...flags].join(' ');
  if (process.platform === 'win32') {
    const cmd = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe');
    return [cmd, mode === 'terminal' ? '' : `/k "${claude}"`]; // cmd drops the outer quotes
  }
  const sh = process.env.SHELL || '/bin/zsh';
  return mode === 'terminal' ? [sh, ['-l']] : [sh, ['-l', '-i', '-c', `${claude}; exec "${sh}" -l`]];
}

class Session extends EventEmitter {
  constructor({ cwd, mode = 'terminal', bypass = false, askFirst = true, hostName = '', command = null, resumeId = null, settingsFile = null, mcpFile = null, pluginDir = null, dropDir = null, key = null, source = null }) {
    super();
    Object.assign(this, { cwd, mode, bypass, askFirst, hostName: cleanName(hostName), command, resumeId, settingsFile, mcpFile, pluginDir, dropDir });
    this.source = source; // a window that is open already (attach.js), instead of a new terminal
    this.fixedKey = key;
    this.key = null;
    this.guests = new Map(); // id -> guest (approved, maybe briefly disconnected)
    this.requests = new Map(); // id -> { id, name, ws }
    this.hostLive = false;
    this.hostPending = null;
    this.hostUnacked = 0;
    this.buf = '';
    this.exited = false;
  }

  // ---------- terminal ----------

  start(cols, rows) {
    if (this.pty) return;
    this.cols = clamp(cols, 20, 400);
    this.rows = clamp(rows, 5, 200);
    const build = Number(require('os').release().split('.')[2]) || undefined;
    this.windowsPty = process.platform === 'win32' && !this.source ? { backend: 'conpty', buildNumber: build } : undefined;

    this.mirror = new Terminal({
      cols: this.cols, rows: this.rows, scrollback: SCROLLBACK, allowProposedApi: true, windowsPty: this.windowsPty,
    });
    this.serializer = new SerializeAddon();
    this.mirror.loadAddon(this.serializer);
    this.mirror.loadAddon(new Unicode11Addon());
    this.mirror.unicode.activeVersion = '11';
    this._trackModes();
    // The mirror alone answers the program's questions to the terminal (cursor
    // position, device type, colours). Viewers stay silent; if each of them
    // answered, the program would read the extra replies as typing.
    // A window that is open already has a terminal of its own to answer.
    if (!this.source) this.mirror.onData((d) => this._write(d));

    const [file, args] = this.source ? [] : this.command || commandFor(this.mode, this.bypass, this);
    this.pty = this.source || pty.spawn(file, args, {
      name: 'xterm-256color', cols: this.cols, rows: this.rows, cwd: this.cwd, env: childEnv(),
      ...(process.platform === 'win32' ? { useConpty: true, useConptyDll: true } : {}),
    });
    this.source?.onSize((c, r) => this._sized(c, r));
    this.pty.onData((d) => this._onOutput(d));
    this.pty.onExit(({ exitCode }) => {
      this.exited = true;
      this._flush(true);
      this._broadcast({ t: 'end', reason: 'closed' });
      this.emit('exit', exitCode);
      this.stopSharing('closed');
    });
  }

  _trackModes() {
    // Modes the serializer leaves out of a snapshot.
    this.modes = new Map();
    this.cursorStyle = 0;
    const tracked = new Set([25, 1005, 1006, 1015, 1016]);
    const set = (on) => (params) => {
      for (const p of params) if (tracked.has(p)) this.modes.set(p, on);
      return false;
    };
    const p = this.mirror.parser;
    p.registerCsiHandler({ prefix: '?', final: 'h' }, set(true));
    p.registerCsiHandler({ prefix: '?', final: 'l' }, set(false));
    p.registerCsiHandler({ intermediates: ' ', final: 'q' }, (params) => { this.cursorStyle = params[0] || 0; return false; });
    p.registerEscHandler({ final: 'c' }, () => { this.modes.clear(); this.cursorStyle = 0; return false; });
    // Colour queries: the off-screen terminal has no colours of its own.
    p.registerOscHandler(10, (d) => d === '?' && (this._write('\x1b]10;rgb:cccc/cccc/cccc\x1b\\'), true));
    p.registerOscHandler(11, (d) => d === '?' && (this._write('\x1b]11;rgb:1919/1a1a/1e1e\x1b\\'), true));
  }

  _write(d) {
    if (this.pty && !this.exited) this.pty.write(d);
  }

  _onOutput(d) {
    this.buf += d;
    if (!this.flushTimer) this.flushTimer = setTimeout(() => { this.flushTimer = null; this._flush(); }, FLUSH_MS);
  }

  _flush(force = false) {
    const [ready, rest] = force ? [this.buf, ''] : splitIncomplete(this.buf);
    this.buf = rest;
    clearTimeout(this.holdTimer);
    if (rest) this.holdTimer = setTimeout(() => this._flush(true), HOLD_MS);
    if (!ready) return;
    this.mirror.write(ready);
    this._broadcast({ t: 'o', d: ready });
  }

  resize(cols, rows) {
    cols = clamp(cols, 20, 400);
    rows = clamp(rows, 5, 200);
    if (!this.pty || this.source || this.exited || (cols === this.cols && rows === this.rows)) return;
    this.pty.resize(cols, rows);
    this._sized(cols, rows);
  }
  _sized(cols, rows) {
    if (cols === this.cols && rows === this.rows) return;
    this._flush();
    this.cols = cols;
    this.rows = rows;
    this.mirror.write('', () => this.mirror.resize(cols, rows));
    this._broadcast({ t: 'r', cols, rows });
  }

  // Calls back with the exact screen as of now, once the mirror has caught up.
  // Flush first: anything flushed later belongs after the snapshot.
  _snapshot(cb) {
    this.mirror.write('', () => {
      let d = this.serializer.serialize({ scrollback: SNAPSHOT_SCROLLBACK });
      for (const [mode, on] of this.modes) d += `\x1b[?${mode}${on ? 'h' : 'l'}`;
      if (this.cursorStyle) d += `\x1b[${this.cursorStyle} q`;
      cb({ t: 'snap', cols: this.mirror.cols, rows: this.mirror.rows, d, windowsPty: this.windowsPty });
    });
  }

  // Everything still in the terminal's memory, as plain text.
  transcript() {
    const b = this.mirror.buffer.active;
    const lines = [];
    for (let y = 0; y < b.length; y++) {
      const line = b.getLine(y);
      const text = line.translateToString(!b.getLine(y + 1)?.isWrapped); // keep the spaces where a long line continues
      if (line.isWrapped && lines.length) lines[lines.length - 1] += text; else lines.push(text);
    }
    while (lines.length && !lines.at(-1)) lines.pop();
    return `${lines.join('\r\n')}\r\n`;
  }

  // ---------- viewers ----------

  _broadcast(msg) {
    if (this.hostPending) this.hostPending.push(msg);
    else if (this.hostLive) this._toHost(msg);
    let text = null;
    for (const g of this.guests.values()) {
      if (!g.ws) continue;
      if (g.pending) { g.pending.push(msg); continue; }
      if (msg.t === 'o' && g.ws.bufferedAmount > GUEST_HIGH_WATER) { this._catchUp(g); continue; }
      g.ws.send(text ??= JSON.stringify(msg));
    }
  }

  _toHost(msg) {
    if (msg.t === 'o' || msg.t === 'snap') {
      this.hostUnacked += msg.d.length;
      if (this.hostUnacked > HOST_HIGH_WATER && !this.paused) { this.paused = true; this.pty.pause(); }
    }
    this.emit('host', msg);
  }

  hostAck(n) {
    this.hostUnacked = Math.max(0, this.hostUnacked - (Number(n) || 0));
    if (this.paused && this.hostUnacked < HOST_LOW_WATER) { this.paused = false; this.pty.resume(); }
  }

  attachHost() {
    this.hostUnacked = 0;
    this.hostPending = [];
    this._flush();
    this.hostPending = []; // what was just flushed is already in the snapshot
    this._snapshot((snap) => {
      const queued = this.hostPending;
      this.hostPending = null;
      this.hostLive = true;
      this._toHost(snap);
      queued.forEach((m) => this._toHost(m));
    });
  }

  hostInput(d) {
    if (typeof d === 'string') this._write(d);
  }

  _sendSnapshot(g) {
    const ws = g.ws;
    g.pending = [];
    this._flush();
    g.pending = []; // what was just flushed is already in the snapshot
    this._snapshot((snap) => {
      if (g.ws !== ws) return;
      const queued = g.pending;
      g.pending = null;
      ws.send(JSON.stringify(snap));
      queued.forEach((m) => ws.send(JSON.stringify(m)));
    });
  }

  // A guest on a slow connection skips ahead to the current screen.
  _catchUp(g) {
    const ws = g.ws;
    g.pending = [];
    const timer = setInterval(() => {
      if (g.ws !== ws || ws.readyState !== ws.OPEN) return clearInterval(timer);
      if (ws.bufferedAmount > GUEST_LOW_WATER) { g.pending = []; return; }
      clearInterval(timer);
      this._sendSnapshot(g);
    }, 100);
  }

  // ---------- sharing ----------

  async startSharing() {
    if (this.server) return this.port;
    this.key = this.fixedKey || randomKey();
    const server = http.createServer((req, res) => this._serve(req, res));
    this.wss = new WebSocketServer({ server, path: '/ws', maxPayload: 1 << 20, perMessageDeflate: { threshold: 1024 } });
    this.wss.on('connection', (ws) => this._onConnection(ws));
    this.wss.on('error', () => {});
    // Local only: guests come in through the tunnel, never straight off the network.
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    this.server = server;
    this.port = server.address().port;
    this.pingTimer = setInterval(() => {
      for (const ws of this.wss.clients) {
        if (ws.dead) { ws.terminate(); continue; }
        ws.dead = true;
        ws.ping();
      }
    }, 20_000);
    this._changed();
    return this.port;
  }

  stopSharing(reason = 'stopped') {
    if (!this.server) return;
    clearInterval(this.pingTimer);
    this.key = null;
    for (const ws of this.wss.clients) {
      this._send(ws, { t: 'end', reason });
      ws.close(4000);
      setTimeout(() => ws.terminate(), 1500).unref();
    }
    this.guests.clear();
    this.requests.clear();
    this.wss.close();
    this.server.close();
    this.server = this.wss = null;
    this._changed();
  }

  _serve(req, res) {
    let name = decodeURIComponentSafe((req.url || '/').split('?')[0]);
    if (name === '/hello') { // lets the join page see that this room is up
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' }).end('{"app":"cooksesh"}');
      return;
    }
    if (this._http(req, res, name)) return;
    if (name === '/') name = '/guest.html';
    const file = path.normalize(path.join(WEB_DIR, name));
    const allowed = /^\/(guest\.(html|js)|(termview|common|theme|screen-view|panels|voice|voice-worklet)\.js|style\.css|icon\.svg|vendor\/[\w./-]+)$/.test(name) && file.startsWith(WEB_DIR + path.sep);
    if (req.method !== 'GET' || !allowed) { res.writeHead(404).end(); return; }
    fs.readFile(file, (err, body) => {
      if (err) { res.writeHead(404).end(); return; }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
        'Cache-Control': name.endsWith('.woff2') ? 'public, max-age=86400' : 'no-cache',
        'Content-Security-Policy': CSP,
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'X-Robots-Tag': 'noindex',
      }).end(body);
    });
  }

  _send(ws, msg) {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  }

  _onConnection(ws) {
    ws.on('error', () => {});
    ws.on('pong', () => { ws.dead = false; });
    if (this.wss.clients.size > MAX_CONNECTIONS) { ws.close(4008); return; }
    const helloTimer = setTimeout(() => ws.close(4002), 10_000);
    ws.on('close', () => { clearTimeout(helloTimer); this._onClose(ws); });
    ws.on('message', async (raw, binary) => {
      if (binary && ws.bytes) { ws.bytes(raw); return; }
      let m;
      try { m = JSON.parse(raw); } catch { return; }
      if (binary || !m || typeof m !== 'object') return;
      if (ws.guest) {
        if (ws.guest.ws === ws) this._guestMessage(ws.guest, m);
        return;
      }
      if (ws.extra) { ws.extra(m); return; }
      if (m.t !== 'hello' || ws.greeted) return;
      ws.greeted = true;
      clearTimeout(helloTimer);
      if (!this.key || !sameKey(m.key, this.key)) {
        this._send(ws, { t: 'end', reason: 'badlink' });
        ws.close(4001);
        return;
      }
      if (m.kind && this._extraSocket(ws, m)) return;
      // Someone already let in may reconnect without asking again.
      const known = m.resume && [...this.guests.values()].find((g) => sameKey(g.resume, m.resume));
      if (known) {
        if (known.ws) known.ws.close(4003);
        this._connect(known, ws);
        return;
      }
      const friend = m.friend ? await this._friend(m.friend) : null;
      if (ws.readyState !== ws.OPEN) return;
      if (this._gate()) {
        this._send(ws, { t: 'end', reason: this._gate() });
        ws.close(4008);
      } else if (!this.askFirst || friend?.trusted) {
        this._admit(this._uniqueName(m.name), ws, friend);
      } else {
        const id = randomKey();
        ws.requestId = id;
        const name = this._uniqueName(m.name);
        this.requests.set(id, { id, name, ws, friend });
        this._send(ws, { t: 'wait', host: this.hostName });
        this.emit('request', name);
        this._changed();
      }
    });
  }

  _onClose(ws) {
    if (ws.requestId && this.requests.delete(ws.requestId)) this._changed();
    const g = ws.guest;
    if (!g || g.ws !== ws) return;
    g.ws = null;
    g.pending = null;
    // Keep their place for a while, in case it is only a network blip.
    this._guestGone(g);
    g.goneTimer = setTimeout(() => { if (this.guests.delete(g.id)) this._changed(); }, GRACE_MS);
    g.goneTimer.unref();
    this._changed();
  }

  // The rules layer (room.js) builds on these.
  _guestMessage(g, m) {
    if (m.t === 'i' && typeof m.d === 'string' && g.canType) this._write(m.d);
  }
  _guestGone() {}
  _http() { return false; }
  _friend() { return null; } // who this proof belongs to, and whether the host trusts them
  _extraSocket() { return false; }

  // Why nobody new may come in right now, or null.
  _gate() { return this._full() ? 'busy' : null; }

  _full() {
    return [...this.guests.values()].filter((g) => g.ws).length + this.requests.size >= MAX_GUESTS;
  }

  _uniqueName(raw) {
    const name = cleanName(raw);
    const taken = new Set([this.hostName, 'host', 'you', ...[...this.guests.values(), ...this.requests.values()].map((x) => x.name)].map((n) => n.toLowerCase()));
    if (!taken.has(name.toLowerCase())) return name;
    for (let i = 2; ; i++) if (!taken.has(`${name} ${i}`.toLowerCase())) return `${name} ${i}`;
  }

  _admit(name, ws, friend = null) {
    const g = { id: randomKey(), name, resume: randomKey(), canType: true, ws: null, pending: null, friend };
    this.guests.set(g.id, g);
    this._connect(g, ws);
    this.emit('joined', name);
    return g;
  }

  _connect(g, ws) {
    clearTimeout(g.goneTimer);
    ws.guest = g;
    g.ws = ws;
    this._send(ws, { t: 'welcome', resume: g.resume, canType: g.canType, claude: this.mode !== 'terminal', host: this.hostName });
    this._sendSnapshot(g);
    this._changed();
  }

  answer(requestId, allow) {
    const r = this.requests.get(requestId);
    if (!r) return;
    this.requests.delete(requestId);
    r.ws.requestId = null;
    if (allow) {
      this._changed();
      return this._admit(r.name, r.ws, r.friend);
    } else {
      this._send(r.ws, { t: 'end', reason: 'declined' });
      r.ws.close(4001);
    }
    this._changed();
  }

  setCanType(id, canType) {
    const g = this.guests.get(id);
    if (!g) return;
    g.canType = !!canType;
    if (g.ws) this._send(g.ws, { t: 'perm', canType: g.canType });
    this._changed();
  }

  removeGuest(id) {
    const g = this.guests.get(id);
    if (!g) return;
    this.guests.delete(id);
    if (g.ws) { this._send(g.ws, { t: 'end', reason: 'removed' }); g.ws.close(4001); }
    this._changed();
  }

  setAskFirst(on) {
    this.askFirst = !!on;
    this._changed();
  }

  state() {
    return {
      sharing: !!this.server,
      askFirst: this.askFirst,
      guests: [...this.guests.values()].map((g) => ({ id: g.id, name: g.name, canType: g.canType, connected: !!g.ws })),
      requests: [...this.requests.values()].map((r) => ({ id: r.id, name: r.name, kind: r.kind || '' })),
    };
  }

  _changed() {
    this.emit('state', this.state());
  }

  dispose() {
    this.stopSharing('closed');
    clearTimeout(this.flushTimer);
    clearTimeout(this.holdTimer);
    if (this.pty && !this.exited) { this.exited = true; try { this.pty.kill(); } catch { /* already gone */ } }
  }
}

function decodeURIComponentSafe(s) {
  try { return decodeURIComponent(s); } catch { return ''; }
}

module.exports = { Session, splitIncomplete, commandFor };
