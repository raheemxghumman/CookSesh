'use strict';
// The rules of a shared session, on top of the terminal sharing in session.js:
// what each guest may do, whose prompt goes next, who has the keyboard, chat and
// the host's screen. Everything is decided here; the pages only show the result.
const crypto = require('crypto');
const { Session } = require('./session');

const ROLES = ['view', 'suggest', 'once', 'direct', 'control'];
const PROMPT_ROLES = ['once', 'direct', 'control'];
const KEYBOARD_IDLE_MS = 90_000;
const MAX_PROMPT = 8000;
const MAX_WAITING = 5; // prompts one guest may have in line
const CHAT_KEEP = 200;
const CHAT_MAX = 600;
const SCREEN_AHEAD = 24; // frames sent but not yet shown before a slow viewer skips
const LEFT_AFTER_MS = 8000; // a reload or a network blip is not "left"
const REACTIONS = ['\u{1F525}', '\u{1F44F}', '\u{1F440}', '\u{1F602}', '\u2705', '\u2764\uFE0F'];

const newId = () => crypto.randomBytes(9).toString('base64url');
const wait = (ms, fn) => { const t = setTimeout(fn, ms); t.unref(); return t; };
// Plain text only: no escape codes that could press other keys in the terminal.
const plain = (s, max) => String(s ?? '').replace(/\r\n?/g, '\n').replace(/[^\P{C}\n\t]/gu, '').trim().slice(0, max);

class Room extends Session {
  constructor(options) {
    super(options);
    this.isClaude = this.mode !== 'terminal';
    this.claudeOn = this.isClaude;
    this.busy = false; // Claude is working on a prompt
    this.running = null; // { name, guestId, text } whose prompt that is; text only for a guest's
    this.queue = []; // { id, cid, guestId, name, text, approved }
    this.injecting = null;
    this.blocked = false;
    this.suggestions = [];
    this.keyboard = null; // guest id, or null for the host alone
    this.guestsPaused = false;
    this.defaultRole = ROLES.includes(options.defaultRole) ? options.defaultRole : 'view';
    this.chat = [];
    this.screen = null;
    this.invite = options.invite || '';
    this.locked = false; // nobody new may knock
    this.leftAfter = options.leftAfter ?? LEFT_AFTER_MS;
  }

  // ---------- letting people in ----------

  _admit(name, ws) {
    const g = super._admit(name, ws);
    g.role = this.nextRole || this.defaultRole;
    if (g.role === 'control' && !this.keyboard) this._handKeyboard(g);
    this._send(ws, { t: 'chat', all: true, list: this.chat });
    this._system(`${g.name} joined`);
    this._changed();
    return g;
  }

  answer(id, allow, role) {
    this.nextRole = this._role(role);
    try { super.answer(id, allow); } finally { this.nextRole = null; }
  }

  _role(role) {
    if (!ROLES.includes(role)) return this.defaultRole;
    return !this.isClaude && (role === 'once' || role === 'direct') ? 'view' : role;
  }

  _connect(g, ws) {
    clearTimeout(g.leftTimer);
    super._connect(g, ws);
    if (!g.role) return; // being let in right now
    this._send(ws, { t: 'chat', all: true, list: this.chat });
    if (g.away) { g.away = false; this._system(`${g.name} is back`); }
  }

  setLocked(on) { this.locked = !!on; this._changed(); }
  _gate() { return this.locked ? 'locked' : super._gate(); }

  _guestGone(g) {
    this._dropWork(g);
    g.asks = null;
    g.screen?.close();
    clearTimeout(g.leftTimer);
    g.leftTimer = wait(this.leftAfter, () => {
      if (g.ws || g.away || this.guests.get(g.id) !== g) return;
      g.away = true;
      this._system(`${g.name} left`);
    });
  }

  removeGuest(id) {
    const g = this.guests.get(id);
    if (!g) return;
    this._guestGone(g);
    clearTimeout(g.leftTimer);
    super.removeGuest(id);
    if (!g.away) this._system(`${g.name} left`);
  }

  // The guest chose to go: no waiting to see whether they come back.
  _leave(g) {
    const ws = g.ws;
    this._guestGone(g);
    clearTimeout(g.leftTimer);
    clearTimeout(g.goneTimer);
    g.ws = null;
    this.guests.delete(g.id);
    ws?.close(4000);
    if (!g.away) this._system(`${g.name} left`);
    this._changed();
  }

  stopSharing(reason) {
    this.stopScreen();
    this.queue = this.queue.filter((q) => q === this.injecting);
    this.suggestions = [];
    this._releaseKeyboard();
    super.stopSharing(reason);
  }

  // ---------- permissions ----------

  setRole(id, role) {
    const g = this.guests.get(id);
    role = this._role(role);
    if (!g) return;
    g.asks = null;
    g.held = false;
    if (g.role === role) { this._changed(); return; }
    g.role = role;
    if (role !== 'control' && this.keyboard === id) this._releaseKeyboard();
    if (!PROMPT_ROLES.includes(role)) this.queue = this.queue.filter((q) => q.guestId !== id || q.approved || q === this.injecting);
    if (role === 'once') this._trimToOne(id);
    if (role !== 'suggest') this.suggestions = this.suggestions.filter((s) => s.guestId !== id);
    if (role === 'control' && !this.keyboard) this._handKeyboard(g);
    this._changed();
  }

  _trimToOne(id) {
    let seen = false;
    this.queue = this.queue.filter((q) => q.guestId !== id || q.approved || q === this.injecting || (!seen && (seen = true)));
  }

  setDefaultRole(role) { this.defaultRole = this._role(role); this._changed(); }
  setPaused(on) { this.guestsPaused = !!on; if (on) this._releaseKeyboard(); this._changed(); this._pump(); }
  denyAsk(id) {
    const g = this.guests.get(id);
    if (!g?.asks) return;
    g.asks = null;
    this._note(g, 'The host said not right now.');
    this._changed();
  }

  _dropWork(g) {
    this.queue = this.queue.filter((q) => q.guestId !== g.id || q.approved || q === this.injecting);
    this.suggestions = this.suggestions.filter((s) => s.guestId !== g.id);
    if (this.keyboard === g.id) this._releaseKeyboard();
  }

  // ---------- keyboard: one guest at a time; the host can always type ----------

  _handKeyboard(g) {
    this.keyboard = g.id;
    g.held = false;
    if (g.asks === 'keyboard') g.asks = null;
    this._keepKeyboard();
  }
  _keepKeyboard() {
    clearTimeout(this.keyboardTimer);
    this.keyboardTimer = wait(KEYBOARD_IDLE_MS, () => { this._releaseKeyboard(); this._changed(); });
  }
  _releaseKeyboard() { clearTimeout(this.keyboardTimer); this.keyboard = null; }

  giveKeyboard(id) {
    const g = this.guests.get(id);
    if (!g?.ws) return;
    g.role = 'control';
    this._handKeyboard(g);
    this._changed();
  }
  // Taking it back sticks: that guest has to ask before typing again.
  takeKeyboard() {
    const g = this.guests.get(this.keyboard);
    if (g) g.held = true;
    this._releaseKeyboard();
    this._changed();
  }

  _guestTypes(g, d) {
    if (g.role !== 'control') return;
    if (/^\x1b\[[<M]/.test(d) && this.keyboard !== g.id) return; // only moving the mouse is not typing
    if (this.guestsPaused) return this._noteOnce(g, 'The host paused guests for a moment.');
    if (this.keyboard && this.keyboard !== g.id) return this._noteOnce(g, `${this.guests.get(this.keyboard)?.name} has the keyboard. You can ask for it.`);
    if (g.held) return this._noteOnce(g, 'The host took the keyboard back. You can ask for it.');
    if (!this.keyboard) { this._handKeyboard(g); this._changed(); } else this._keepKeyboard();
    this._type(d);
  }

  hostInput(d) { if (typeof d === 'string') this._type(d); }
  // Keys pressed while a prompt is being entered wait until it is sent.
  _type(d) { if (this.typedAhead != null) this.typedAhead += d; else this._write(d); }

  // ---------- messages from guests ----------

  _guestMessage(g, m) {
    if (!g.role) return;
    if (m.t === 'i' && typeof m.d === 'string') this._guestTypes(g, m.d);
    else if (m.t === 'prompt') this._guestPrompt(g, m);
    else if (m.t === 'unqueue') { this.queue = this.queue.filter((q) => q.id !== m.id || q.guestId !== g.id || q === this.injecting); this._changed(); }
    else if (m.t === 'yield' && this.keyboard === g.id) { this._releaseKeyboard(); this._changed(); }
    else if (m.t === 'ask') this._guestAsks(g, m.for);
    else if (m.t === 'chat') this._guestChats(g, m.text);
    else if (m.t === 'bye') this._leave(g);
    else if (m.t === 'react') { if (this._allow(g, 'react', 12, 6000)) this._react(g.name, m.e); }
    else if (m.t === 'ping') { if (!this.guestsPaused && this._allow(g, 'ping', 6, 3000)) this._point(g.name, m.x, m.y); }
  }

  _guestAsks(g, what) {
    const ok = { prompt: this.isClaude && !PROMPT_ROLES.includes(g.role), keyboard: this.keyboard !== g.id }[what];
    const next = ok ? what : null;
    if (g.asks === next) return;
    g.asks = next;
    if (next) this.emit('note', `${g.name} is asking ${what === 'prompt' ? 'to send a prompt' : 'for the keyboard'}.`);
    this._changed();
  }

  _guestPrompt(g, m) {
    const cid = String(m.cid || '').slice(0, 40);
    const text = plain(m.text, MAX_PROMPT);
    const say = (ok, note) => g.ws && this._send(g.ws, { t: 'prompt', cid, ok, note });
    if (cid && g.lastCid === cid) return say(true); // the same click, sent twice
    if (this.guestsPaused) return say(false, 'The host paused guests for a moment.');
    if (!text) return say(false, 'Write something first.');
    if (this.isClaude && /^[!/]/.test(text)) return say(false, "Prompts can't start with ! or /.");
    if (g.role === 'suggest') {
      if (this.suggestions.filter((s) => s.guestId === g.id).length >= 3) return say(false, 'The host still has to look at your last ideas.');
      this.suggestions.push({ id: newId(), guestId: g.id, name: g.name, text });
      this.emit('note', `${g.name} suggested a prompt.`);
    } else if (PROMPT_ROLES.includes(g.role) && this.isClaude) {
      if (!this.claudeOn) return say(false, "Claude isn't running right now.");
      const mine = this.queue.filter((q) => q.guestId === g.id && !q.approved).length;
      if (mine >= (g.role === 'once' ? 1 : MAX_WAITING)) return say(false, g.role === 'once' ? 'Your prompt is already in line.' : 'You already have several prompts in line.');
      this.queue.push({ id: newId(), cid, guestId: g.id, name: g.name, text, approved: false });
    } else {
      return say(false, 'You need permission to send prompts.');
    }
    g.lastCid = cid;
    say(true);
    this._changed();
    this._pump();
  }

  // ---------- host decisions about prompts ----------

  resolveSuggestion(id, accept) {
    const s = this.suggestions.find((x) => x.id === id);
    if (!s) return;
    this.suggestions = this.suggestions.filter((x) => x !== s);
    const g = this.guests.get(s.guestId);
    if (!accept) {
      if (g) this._note(g, 'The host passed on your idea.');
    } else if (this.isClaude && this.claudeOn) {
      this.queue.push({ ...s, cid: '', approved: true });
      if (g) this._note(g, 'The host approved your idea.');
    } else {
      this._type(s.text.replace(/\s*\n\s*/g, ' ')); // typed in, for the host to check and run
    }
    this._changed();
    this._pump();
  }
  dropPrompt(id) {
    const q = this.queue.find((x) => x.id === id);
    if (!q || q === this.injecting) return;
    this.queue = this.queue.filter((x) => x !== q);
    const g = this.guests.get(q.guestId);
    if (g) this._note(g, 'The host removed your prompt from the line.');
    this._changed();
  }
  // For when Claude's "finished" message never arrived.
  nextTurn() { this._turnOver(); }

  // ---------- one prompt at a time, in the order they were sent ----------

  _pump() {
    clearTimeout(this.pumpTimer);
    const ready = () => this.queue.length && !this.injecting && !this.busy && !this.guestsPaused && this.claudeOn && !this.exited;
    if (!ready()) { this._setBlocked(false); return; }
    this._flush();
    this.mirror.write('', () => {
      if (!ready()) return;
      if (!this._inputEmpty()) {
        this._setBlocked(true);
        this.pumpTimer = wait(700, () => this._pump());
        return;
      }
      this._setBlocked(false);
      this._enter(this.queue[0]);
    });
  }
  _setBlocked(on) { if (this.blocked !== on) { this.blocked = on; this._changed(); } }

  // Claude's input box is on screen, empty and focused: rule, "❯ ", rule. Never
  // true while a menu or a permission question is open, so Enter can't answer one.
  _inputEmpty() {
    const b = this.mirror.buffer.active;
    const line = (dy) => b.getLine(b.baseY + b.cursorY + dy)?.translateToString(true) || '';
    return b.cursorX === 2 && /^[❯>]/.test(line(0)) && /^─{8}/.test(line(-1)) && /^─{8}/.test(line(1));
  }

  _enter(item) {
    this.injecting = item;
    this.typedAhead = '';
    this._changed();
    this._write(`\x1b[200~${item.text}\x1b[201~`);
    wait(250 + item.text.length / 10, () => {
      this._write('\r');
      wait(150, () => { const typed = this.typedAhead; this.typedAhead = null; if (typed) this._write(typed); });
    });
    this.enterTimer = wait(12_000, () => {
      if (this.injecting !== item) return;
      this.injecting = null;
      this.queue = this.queue.filter((q) => q !== item);
      const g = this.guests.get(item.guestId);
      if (g) this._note(g, "Claude didn't take that prompt. You can send it again.");
      this.emit('note', `Claude didn't take ${item.name}'s prompt. Check the input box.`);
      this._changed();
      this._pump();
    });
  }

  // Events from Claude Code itself (hooks.js).
  claudeEvent(e) {
    if (e.hook_event_name === 'UserPromptSubmit') {
      const item = this.injecting;
      this.injecting = null;
      clearTimeout(this.enterTimer);
      this.claudeOn = true;
      this.busy = true;
      if (item) {
        this.running = { name: item.name, guestId: item.guestId, text: item.text };
        this.queue = this.queue.filter((q) => q !== item);
        const g = this.guests.get(item.guestId);
        // One prompt means one: it is spent only once Claude has it.
        if (g?.role === 'once' && !item.approved) { g.role = 'view'; this._note(g, 'Prompt sent. You are back to watching.'); }
      } else {
        const g = this.guests.get(this.keyboard);
        this.running = { name: g ? g.name : 'Host', guestId: g?.id || null, text: g ? String(e.prompt || '').slice(0, 8000) : '' };
      }
      this.emit('prompt', { sessionId: e.session_id, text: e.prompt });
      this._changed();
    } else if (['Stop', 'StopFailure', 'Interrupt'].includes(e.hook_event_name)) {
      this._turnOver();
    } else if (e.hook_event_name === 'SessionEnd' && !['clear', 'resume'].includes(e.reason)) {
      this.claudeOn = false;
      this.injecting = null;
      for (const q of this.queue) { const g = this.guests.get(q.guestId); if (g) this._note(g, 'Claude was closed, so your prompt was not sent.'); }
      this.queue = [];
      this._turnOver();
    }
  }
  _turnOver() {
    this.busy = false;
    this.running = null;
    this._changed();
    clearTimeout(this.pumpTimer);
    this.pumpTimer = wait(600, () => this._pump());
  }

  // ---------- chat ----------

  _guestChats(g, text) {
    if (!this._allow(g, 'chat', 8, 5000)) return this._noteOnce(g, 'Slow down a little.');
    this._say(g.id, g.name, text);
  }
  hostChat(text) { this._say('host', this.hostName, text); }
  _say(from, name, raw) {
    const text = plain(raw, CHAT_MAX);
    if (!text) return;
    this._post({ id: newId(), from, name, text, at: Date.now() });
  }
  // A line from the room itself: who joined, who left.
  _system(text) { this._post({ id: newId(), sys: true, text, at: Date.now() }); }
  _post(msg) {
    this.chat = [...this.chat, msg].slice(-CHAT_KEEP);
    this._toAll({ t: 'chat', list: [msg] });
    this.emit('chat', [msg]);
  }
  // At most `max` of something per `ms`, for each guest.
  _allow(g, what, max, ms) {
    const now = Date.now();
    g.times ||= {};
    const times = g.times[what] = (g.times[what] || []).filter((t) => now - t < ms);
    if (times.length >= max) return false;
    times.push(now);
    return true;
  }

  // ---------- reactions, and pointing at a spot in the terminal ----------

  hostReact(e) { this._react(this.hostName, e); }
  _react(name, e) {
    if (!REACTIONS.includes(e)) return;
    const m = { t: 'react', e, name };
    this._toAll(m);
    this.emit('react', m);
  }
  hostPing(x, y) { this._point(this.hostName, x, y); }
  // x is the column; y is the row counted from the top of the live screen
  // (negative: further up in the history). The same for every viewer.
  _point(name, x, y) {
    x = Math.floor(Number(x));
    y = Math.floor(Number(y));
    if (!(x >= 0 && x < this.cols && y > -5000 && y < this.rows)) return;
    const m = { t: 'ping', x, y, name };
    this._toAll(m);
    this.emit('ping', m);
  }

  // ---------- the host's screen (video, on its own connection) ----------

  startScreen(cfg) {
    if (!this.screen) this._system(`${this.hostName} is sharing their screen`);
    this.screen = { codec: String(cfg.codec), w: Number(cfg.w), h: Number(cfg.h) };
    for (const g of this.guests.values()) if (g.screen) this._startViewer(g.screen);
    this._changed();
  }
  stopScreen() {
    if (!this.screen) return;
    this.screen = null;
    for (const g of this.guests.values()) if (g.screen) this._send(g.screen, { t: 'off' });
    this.emit('screen-off');
    this._changed();
  }
  _startViewer(ws) {
    ws.sent = ws.shown = 0;
    ws.needKey = true;
    this._send(ws, { t: 'cfg', ...this.screen });
    this.emit('need-key');
  }
  screenFrame(key, time, data) {
    if (!this.screen) return;
    let packet = null;
    for (const g of this.guests.values()) {
      const ws = g.screen;
      if (!ws || ws.readyState !== ws.OPEN) continue;
      if (ws.sent - ws.shown > SCREEN_AHEAD) ws.needKey = true; // too far behind: skip ahead
      if (ws.needKey) {
        if (!key || ws.sent - ws.shown > 2) continue;
        ws.needKey = false;
      }
      if (!packet) {
        packet = Buffer.alloc(9 + data.byteLength);
        packet[0] = key ? 1 : 0;
        packet.writeDoubleBE(time, 1);
        packet.set(data, 9);
      }
      ws.sent++;
      ws.send(packet, { binary: true, compress: false });
    }
  }
  _extraSocket(ws, m) {
    if (m.kind !== 'screen') return false;
    const g = [...this.guests.values()].find((x) => x.ws && x.resume === m.resume);
    if (!g) { ws.close(4001); return true; }
    g.screen?.close();
    g.screen = ws;
    ws.on('close', () => { if (g.screen === ws) g.screen = null; });
    ws.extra = (x) => {
      if (x.t !== 'ack') return;
      ws.shown = Math.min(ws.sent, Number(x.n) || 0);
      if (ws.needKey && ws.sent - ws.shown <= 2 && Date.now() - (this.keyAsked || 0) > 500) { this.keyAsked = Date.now(); this.emit('need-key'); }
    };
    if (this.screen) this._startViewer(ws);
    return true;
  }

  // ---------- telling everyone ----------

  _toAll(m) { for (const g of this.guests.values()) if (g.ws && g.role) this._send(g.ws, m); }
  _note(g, text) { if (g.ws) this._send(g.ws, { t: 'note', text }); }
  _noteOnce(g, text) {
    if (g.lastNote === text && Date.now() - g.lastNoteAt < 4000) return;
    g.lastNote = text;
    g.lastNoteAt = Date.now();
    this._note(g, text);
  }

  _status(g) {
    if (!g.ws) return 'Reconnecting';
    if (this.keyboard === g.id) return 'Has the keyboard';
    if (this.busy && this.running?.guestId === g.id) return 'Claude is on it';
    const n = this.queue.findIndex((q) => q.guestId === g.id);
    return n >= 0 ? `#${n + 1} in line` : '';
  }

  _common() {
    return {
      claude: { on: this.isClaude && this.claudeOn, room: this.isClaude, busy: this.busy, by: this.running?.name || '', blocked: this.blocked },
      paused: this.guestsPaused, screen: !!this.screen,
    };
  }

  state() {
    const common = this._common();
    return {
      ...super.state(), ...common, claude: { ...common.claude, text: this.running?.text || '' }, defaultRole: this.defaultRole, keyboard: this.keyboard, locked: this.locked,
      guests: [...this.guests.values()].map((g) => ({ id: g.id, name: g.name, role: g.role || this.defaultRole, asks: g.asks || null, connected: !!g.ws, status: this._status(g) })),
      queue: this.queue.map(({ id, name, text }) => ({ id, name, text, sending: this.injecting?.id === id })),
      suggestions: this.suggestions.map(({ id, name, text }) => ({ id, name, text })),
    };
  }

  _changed() {
    super._changed();
    if (this.tellTimer) return;
    this.tellTimer = setImmediate(() => { this.tellTimer = null; this._tellGuests(); });
  }
  _tellGuests() {
    const people = [{ name: this.hostName, host: true, status: this.busy && this.running?.name === 'Host' ? 'Claude is on it' : '' },
      ...[...this.guests.values()].filter((g) => g.role).map((g) => ({ name: g.name, role: g.role, status: this._status(g) }))];
    for (const g of this.guests.values()) {
      if (!g.ws || !g.role) continue;
      this._send(g.ws, {
        t: 'room', ...this._common(), people, invite: this.invite, keyboard: this.guests.get(this.keyboard)?.name || null,
        you: { id: g.id, name: g.name, role: g.role, keyboard: this.keyboard === g.id, held: !!g.held, asks: g.asks || null },
        queue: this.queue.map((q) => ({ id: q.id, name: q.name, mine: q.guestId === g.id, text: q.guestId === g.id ? q.text : undefined, sending: this.injecting === q })),
      });
    }
  }

  dispose() {
    for (const t of [this.pumpTimer, this.enterTimer, this.keyboardTimer]) clearTimeout(t);
    super.dispose();
  }
}

module.exports = { Room, ROLES, REACTIONS };
