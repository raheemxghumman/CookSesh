'use strict';
// The rules of a shared session, on top of the terminal sharing in session.js:
// what each guest may do, whose prompt goes next, who has the keyboard, chat and
// the host's screen. Everything is decided here; the pages only show the result.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Session } = require('./session');
const { Activity, looksSecret } = require('./activity');
const { Claudes } = require('./claudes');
const { Voice } = require('./voice');
const { verify } = require('./friends');

const ROLES = ['view', 'suggest', 'once', 'direct', 'control'];
const PROMPT_ROLES = ['once', 'direct', 'control'];
const KEYBOARD_IDLE_MS = 90_000;
const MAX_PROMPT = 8000;
const MAX_WAITING = 5; // prompts one guest may have in line
const CHAT_KEEP = 200;
const CHAT_MAX = 600;
const SCREEN_AHEAD = 24; // frames sent but not yet shown before a slow viewer skips
const LEFT_AFTER_MS = 8000; // a reload or a network blip is not "left"
const MAX_FILES = 40;
const MAX_FILE = 1024 ** 3; // 1 GB
const MAX_IMAGE = 8 * 1024 * 1024;
const DONE_AFTER_MS = 15_000; // only a longer task is worth a sound
const IMAGE_KINDS = [['png', '89504e47'], ['jpg', 'ffd8ff'], ['gif', '47494638'], ['webp', '52494646']];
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
    this.startedAt = Date.now();
    this.met = [];
    this.shareChanges = options.shareChanges ?? true;
    this.usage = null; // the host's plan, limits and cost (usage.js)
    this.shareUsage = options.shareUsage ?? true;
    this.friends = options.friends || []; // { key, name, role }
    this.where = null; // { id, url } of the room right now; what a friend's proof is about
    this.activity = new Activity(this.cwd, (news) => this._feed(news));
    this.claudes = new Claudes(this, options.claudes);
    this.voice = new Voice(this);
    this.files = []; // { id, path, name, size, by, at } guests may download
    this.offers = []; // things Claude suggests sharing: { id, kind, ... }
    this.preview = null; // { port, live, url, error }
    this.images = new Map(); // id -> { path, guestId }
  }

  // ---------- letting people in ----------

  _admit(name, ws, friend) {
    const g = super._admit(name, ws, friend);
    g.role = this.nextRole || (friend?.trusted && this._role(friend.role || this.defaultRole)) || this.defaultRole;
    if (g.role === 'control' && !this.keyboard) this._handKeyboard(g);
    this._send(ws, { t: 'chat', all: true, list: this.chat });
    this._feedAll(ws);
    this._system(`${g.name} joined`);
    if (this.met.length < 50) this.met.push(g.name);
    this._changed();
    return g;
  }

  answer(id, allow, role) {
    const r = this.requests.get(id);
    if (r?.kind === 'claude' && allow) {
      this.requests.delete(id);
      r.ws.requestId = null;
      this.claudes.admit(r.name, r.ws, r.friend?.key);
      return;
    }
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
    this._feedAll(ws);
    if (g.away) { g.away = false; this._system(`${g.name} is back`); }
  }

  setLocked(on) { this.locked = !!on; this._changed(); }
  _gate() { return this.locked ? 'locked' : super._gate(); }

  _guestGone(g) {
    this._dropWork(g);
    g.asks = null;
    g.screen?.close();
    this.voice.leave(g.id);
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
    this.claudes.dispose();
    this.voice.clear();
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
    if (g.friend?.trusted && role !== 'once') this.trust(id, true); // comes back with this role next time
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
    else if (m.t === 'vote') this._guestVotes(g, m.id);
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
    const images = [...new Set(Array.isArray(m.images) ? m.images : [])].map((id) => [id, this.images.get(id)]).filter(([, i]) => i?.guestId === g.id).slice(0, 4);
    const text = plain(m.text, MAX_PROMPT) || (images.length ? 'Have a look at this picture.' : '');
    // Claude opens a picture itself once it knows where it is.
    const pictures = { images: images.map(([id]) => id), send: images.length ? `${text}\n\n${images.map(([, i]) => `(${g.name} attached a picture. Open it with the Read tool: ${i.path} )`).join('\n')}` : text };
    const say = (ok, note) => g.ws && this._send(g.ws, { t: 'prompt', cid, ok, note });
    if (cid && g.lastCid === cid) return say(true); // the same click, sent twice
    if (this.guestsPaused) return say(false, 'The host paused guests for a moment.');
    if (!text) return say(false, 'Write something first.');
    if (this.isClaude && /^[!/]/.test(text)) return say(false, "Prompts can't start with ! or /.");
    if (g.role === 'suggest') {
      if (this.suggestions.filter((s) => s.guestId === g.id).length >= 3) return say(false, 'The host still has to look at your last ideas.');
      this.suggestions.push({ id: newId(), guestId: g.id, name: g.name, text, ...pictures, votes: new Set() });
      this.emit('note', `${g.name} suggested a prompt.`);
    } else if (PROMPT_ROLES.includes(g.role) && this.isClaude) {
      if (!this.claudeOn) return say(false, "Claude isn't running right now.");
      const mine = this.queue.filter((q) => q.guestId === g.id && !q.approved).length;
      if (mine >= (g.role === 'once' ? 1 : MAX_WAITING)) return say(false, g.role === 'once' ? 'Your prompt is already in line.' : 'You already have several prompts in line.');
      this.queue.push({ id: newId(), cid, guestId: g.id, name: g.name, text, ...pictures, approved: false });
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
      this._type(s.send.replace(/\s*\n\s*/g, ' ')); // typed in, for the host to check and run
    }
    this._changed();
    this._pump();
  }
  dropPrompt(id) {
    const q = this.queue.find((x) => x.id === id);
    if (!q || q === this.injecting) return;
    this.queue = this.queue.filter((x) => x !== q);
    if (q.msg) this.claudes.refused(q.msg);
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
    const text = item.send || item.text;
    this._write(`\x1b[200~${text}\x1b[201~`);
    wait(250 + text.length / 10, () => {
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
    if (e.hook_event_name === 'PostToolUse') {
      const news = this.activity.tool(e.tool_name, e.tool_input, e.tool_response, e.at);
      if (news.length) { this.claudes.hostChanged(news.map((c) => c.file)); this._changed(); }
    } else if (e.past) { // from before a running chat was shared: only for catching up
      if (e.hook_event_name === 'UserPromptSubmit') { this.busy = true; this.running = { name: 'Host', guestId: null, text: '' }; this.activity.prompt(this.hostName, e.prompt, e.at); } else { this.busy = false; this.running = null; this.activity.reply(e.last_assistant_message, e.at); }
      this._changed();
    } else if (e.hook_event_name === 'UserPromptSubmit') {
      const item = this.injecting;
      this.injecting = null;
      clearTimeout(this.enterTimer);
      this.claudeOn = true;
      this.busy = true;
      if (item) {
        this.running = { name: item.name, guestId: item.guestId, text: item.text, msg: item.msg };
        if (item.msg) this.claudes.delivered(item.msg);
        this.queue = this.queue.filter((q) => q !== item);
        const g = this.guests.get(item.guestId);
        // One prompt means one: it is spent only once Claude has it.
        if (g?.role === 'once' && !item.approved) { g.role = 'view'; this._note(g, 'Prompt sent. You are back to watching.'); }
      } else {
        const g = this.guests.get(this.keyboard);
        this.running = { name: g ? g.name : 'Host', guestId: g?.id || null, text: g ? String(e.prompt || '').slice(0, 8000) : '' };
      }
      if (!this.running.msg) this.claudes.human();
      const by = this.running.name === 'Host' ? this.hostName : this.running.name;
      // The host's own commands to CookSesh are not part of the conversation.
      const command = !item && /^\/cooksesh:/.test(e.prompt || '');
      if (!command) this.activity.prompt(by, item ? item.text : e.prompt, e.at);
      if (!command) this.emit('prompt', { sessionId: e.session_id, text: item ? item.text : e.prompt });
      this._changed();
    } else if (['Stop', 'StopFailure', 'Interrupt'].includes(e.hook_event_name)) {
      const { msg } = this.running || {};
      const turn = this.activity.reply(e.last_assistant_message, e.at);
      if (msg) { try { this.claudes.hostAnswered(msg, e.last_assistant_message || 'I was stopped before I could answer that.'); } catch { /* it left */ } }
      if (turn && e.hook_event_name === 'Stop' && turn.end - turn.at >= DONE_AFTER_MS) {
        const done = { t: 'done', by: turn.by, secs: Math.round((turn.end - turn.at) / 1000), text: plain(turn.reply, 160).replace(/\s+/g, ' ') };
        this._toAll(done);
        this.emit('done', done);
      }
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

  // ---------- prompts from other Claudes (claudes.js) ----------

  claudePrompt(m, text) {
    this.queue.push({ id: newId(), cid: '', guestId: null, name: m.fromName, text: m.text, send: text, msg: m.id, approved: true });
    this._changed();
    this._pump();
  }
  dropClaudePrompts(ids) { this.queue = this.queue.filter((q) => !ids.includes(q.msg) || q === this.injecting); this._changed(); }

  async _claudeKnocks(ws, m) {
    const known = this.claudes.byResume(m.resume);
    if (known) { this.claudes.connect(known, ws); return; }
    const friend = m.friend ? await this._friend(m.friend) : null;
    if (ws.readyState !== ws.OPEN) return;
    const gate = this.locked ? 'locked' : this.claudes.full ? 'busy' : null;
    if (gate) { this._send(ws, { t: 'end', reason: gate }); ws.close(4008); return; }
    const name = plain(m.name, 40).replace(/\s+/g, ' ') || 'Guest';
    if (!this.askFirst || friend?.trusted) { this.claudes.admit(name, ws, friend?.key); return; }
    const id = newId();
    ws.requestId = id;
    this.requests.set(id, { id, name, ws, friend, kind: 'claude' });
    this._send(ws, { t: 'wait', host: this.hostName });
    this.emit('request', `${name}'s Claude`);
    this._changed();
  }
  decideMessage(id, yes) { this.claudes.decide(id, !!yes); }
  setClaudeAuto(id, on) { this.claudes.setAuto(id, on); }
  setClaudesPaused(on) { this.claudes.setPaused(on); }
  claudesGoOn() { this.claudes.goOn(); }
  removeClaude(id) { this.claudes.remove(id); }
  hostNote(text) { try { this.claudes.note(this.hostName, text); } catch { /* empty */ } }
  dropNote(id) { this.claudes.dropNote(id); }

  // ---------- catching up: prompts, replies, changes, talk between Claudes ----------

  _feed(news) {
    this.emit('feed', news);
    const { changes, ...rest } = news;
    const m = { t: 'feed', ...rest, ...(changes && this.shareChanges ? { changes } : {}) };
    if (Object.keys(m).length > 1) this._toAll(m);
  }
  feed() { return { all: true, turns: this.activity.turns, changes: this.activity.changes, talk: this.claudes.talk.map((m) => this.claudes._view(m)) }; }
  _feedAll(ws) { const f = this.feed(); this._send(ws, { t: 'feed', ...f, turns: f.turns.slice(-12), changes: this.shareChanges ? f.changes.slice(-40) : [] }); }
  setShareChanges(on) {
    this.shareChanges = !!on;
    for (const g of this.guests.values()) if (g.ws && g.role) this._feedAll(g.ws);
    this._changed();
  }

  setUsage(u) { this.usage = u; this._changed(); }
  setShareUsage(on) { this.shareUsage = !!on; this._changed(); }

  // ---------- voting on suggestions ----------

  _ranked() { return [...this.suggestions].sort((a, b) => b.votes.size - a.votes.size); }
  _guestVotes(g, id) {
    const s = this.suggestions.find((x) => x.id === id);
    if (!s || s.guestId === g.id) return; // everyone is for their own idea
    if (!s.votes.delete(g.id)) s.votes.add(g.id);
    this._changed();
  }

  // ---------- trusted friends (friends.js) ----------

  async _friend(proof) {
    const key = await verify(proof, this.where);
    const known = key && this.friends.find((f) => f.key === key);
    return key ? { key, trusted: !!known, role: known?.role || '' } : null;
  }
  trust(id, on) {
    const g = this.guests.get(id);
    if (!g?.friend) return;
    g.friend.trusted = !!on;
    this.emit('friend', { key: g.friend.key, name: g.name, role: g.role }, !!on);
    this._changed();
  }

  // ---------- files the host shares, and things Claude suggests sharing ----------

  addFile(file, by = this.hostName) {
    let stat;
    try { stat = fs.statSync(file); } catch { throw new Error('That file is not there any more.'); }
    if (!stat.isFile()) throw new Error('Only single files can be shared, not folders.');
    if (stat.size > MAX_FILE) throw new Error('Files can be up to 1 GB.');
    const full = path.resolve(file);
    const old = this.files.find((f) => f.path === full);
    if (!old && this.files.length >= MAX_FILES) throw new Error(`Up to ${MAX_FILES} files can be shared at a time.`);
    const f = { id: old?.id || newId() + newId(), path: full, name: path.basename(full), size: stat.size, by, at: Date.now() };
    this.files = [f, ...this.files.filter((x) => x !== old)];
    this.offers = this.offers.filter((o) => o.path !== full);
    if (!old) this._system(`${this.hostName} shared ${f.name}`);
    this._changed();
    return f;
  }
  removeFile(id) { this.files = this.files.filter((f) => f.id !== id); this._changed(); }
  offerFile(file, why) {
    const full = path.isAbsolute(file) ? path.resolve(file) : path.resolve(this.cwd, file);
    let stat;
    try { stat = fs.statSync(full); } catch { throw new Error('There is no such file.'); }
    if (!stat.isFile()) throw new Error('That is a folder. Offer a single file, such as a zip of it.');
    if (this.files.some((f) => f.path === full)) { this.addFile(full); return 'The guests already have this file. They now get the new version.'; }
    this._offer({ kind: 'file', path: full, name: path.basename(full), size: stat.size, why, secret: looksSecret(full) }, (o) => o.path === full);
    this.emit('note', `Claude suggests sharing ${path.basename(full)} with your guests.`);
    return 'Offered. The host decides whether the guests get it.';
  }
  offerPreview(port) {
    if (!(Number.isInteger(port) && port > 0 && port < 65536)) throw new Error('That is not a port number.');
    if (this.preview?.port === port) return 'The guests can already open it.';
    this._offer({ kind: 'preview', port }, (o) => o.port === port);
    this.emit('note', `Claude suggests letting your guests open port ${port}.`);
    return 'Suggested. The host decides whether the guests can open it.';
  }
  _offer(o, same) { this.offers = [...this.offers.filter((x) => !same(x)), { id: newId(), ...o }].slice(-6); this._changed(); }
  // Yes to a file shares it here; yes to a preview is up to the app, which opens the way in.
  resolveOffer(id, yes) {
    const o = this.offers.find((x) => x.id === id);
    if (!o) return;
    this.offers = this.offers.filter((x) => x !== o);
    if (yes && o.kind === 'file') { try { this.addFile(o.path, 'Claude'); } catch (e) { this.emit('note', e.message); } }
    if (yes && o.kind === 'preview') this.emit('preview', o.port);
    this._changed();
  }
  hostVoice(on) { if (on) this.voice.joinHost(); else this.voice.leave('host'); }
  hostMute(on) { this.voice.mute('host', on); }
  dropVoice(id) { this.voice.leave(id); }
  // Everyone who took part, for the recap.
  everyone() { return [...new Set([this.hostName, ...this.met])]; }

  setPreview(p) { this.preview = p; this._changed(); }

  _http(req, res, name) {
    const isFile = name.startsWith('/file/');
    if (!isFile && name !== '/upload') return false;
    const token = (req.headers.authorization || '').replace(/^Bearer /, '');
    const g = token && [...this.guests.values()].find((x) => x.ws && x.role && x.resume === token);
    const say = (status, body) => res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(body));
    if (!g) { say(403, { error: 'Join the room first.' }); return true; }
    if (isFile) {
      const f = req.method === 'GET' && this.files.find((x) => x.id === name.slice(6));
      if (!f) { say(404, { error: 'The host took this file away.' }); return true; }
      const body = fs.createReadStream(f.path);
      body.on('open', (fd) => {
        let size = f.size;
        try { size = fs.fstatSync(fd).size; } catch { /* as noted */ }
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': size, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        if (!size) { res.end(); return; }
        fs.createReadStream(f.path, { end: size - 1 }).on('error', () => res.destroy()).pipe(res); // never more than announced
        body.destroy();
      });
      body.on('error', () => { if (!res.headersSent) say(404, { error: 'That file is not there any more.' }); });
      return true;
    }
    this._upload(g, req, say);
    return true;
  }
  _upload(g, req, say) {
    const may = g.role === 'suggest' || PROMPT_ROLES.includes(g.role);
    if (req.method !== 'POST' || !this.dropDir || !may) { say(403, { error: 'You need permission to send prompts.' }); req.resume(); return; }
    if (this.guestsPaused || !this._allow(g, 'image', 8, 60_000)) { say(429, { error: 'Too many pictures at once. Try again in a minute.' }); req.resume(); return; }
    const parts = [];
    let size = 0;
    req.on('data', (d) => { size += d.length; if (size <= MAX_IMAGE) parts.push(d); });
    req.on('end', async () => {
      const body = Buffer.concat(parts);
      const kind = IMAGE_KINDS.find(([, magic]) => body.subarray(0, 4).toString('hex').startsWith(magic))?.[0];
      if (size > MAX_IMAGE) { say(413, { error: 'Pictures can be up to 8 MB.' }); return; }
      if (!kind) { say(415, { error: 'That is not a picture CookSesh knows. Use PNG, JPG, GIF or WebP.' }); return; }
      const id = newId();
      const file = path.join(this.dropDir, `${id}.${kind}`);
      try { await fs.promises.mkdir(this.dropDir, { recursive: true }); await fs.promises.writeFile(file, body); } catch { say(500, { error: 'The host could not save it.' }); return; }
      this.images.set(id, { path: file, guestId: g.id });
      say(200, { id });
    });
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
    if (m.kind === 'claude') { this._claudeKnocks(ws, m); return true; }
    if (m.kind === 'voice') {
      const g = [...this.guests.values()].find((x) => x.ws && x.resume === m.resume);
      if (g) this.voice.join(g.id, g.name, ws); else ws.close(4001);
      return true;
    }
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
      paused: this.guestsPaused, screen: !!this.screen, attached: !!this.source,
      files: this.files.map(({ id, name, size, by, at }) => ({ id, name, size, by, at })), shareChanges: this.shareChanges, shareUsage: this.shareUsage,
      claudes: this.claudes.state(), notes: this.claudes.notes, voice: this.voice.state(),
    };
  }

  state() {
    const common = this._common();
    return {
      ...super.state(), ...common, claude: { ...common.claude, text: this.running?.text || '' }, usage: this.usage, defaultRole: this.defaultRole, keyboard: this.keyboard, locked: this.locked,
      guests: [...this.guests.values()].map((g) => ({ id: g.id, name: g.name, role: g.role || this.defaultRole, asks: g.asks || null, connected: !!g.ws, status: this._status(g), friend: g.friend ? (g.friend.trusted ? 'yes' : 'can') : '' })),
      queue: this.queue.map(({ id, name, text, images = [], msg }) => ({ id, name, text, images, claude: !!msg, sending: this.injecting?.id === id })),
      suggestions: this._ranked().map(({ id, name, text, images, votes }) => ({ id, name, text, images, votes: votes.size })),
      offers: this.offers.map(({ path: _p, ...o }) => o), preview: this.preview,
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
        t: 'room', ...this._common(), usage: this.shareUsage ? this.usage : null, people, preview: this.preview?.live === 'on' ? { port: this.preview.port, url: this.preview.url } : null,
        suggestions: this._ranked().map((s) => ({ id: s.id, name: s.name, text: s.text, votes: s.votes.size, voted: s.votes.has(g.id), mine: s.guestId === g.id })), invite: this.invite, keyboard: this.guests.get(this.keyboard)?.name || null,
        you: { id: g.id, name: g.name, role: g.role, keyboard: this.keyboard === g.id, held: !!g.held, asks: g.asks || null },
        queue: this.queue.map((q) => ({ id: q.id, name: q.name, mine: q.guestId === g.id, text: q.guestId === g.id ? q.text : undefined, sending: this.injecting === q })),
      });
    }
  }

  dispose() {
    for (const t of [this.pumpTimer, this.enterTimer, this.keyboardTimer]) clearTimeout(t);
    this.claudes.dispose();
    for (const i of this.images.values()) fs.rm(i.path, { force: true }, () => {});
    super.dispose();
  }
}

module.exports = { Room, ROLES, REACTIONS };
