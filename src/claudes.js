'use strict';
// Lets the Claudes in a room talk to each other: the host's own, and those of
// friends who joined from their own computers with the plugin.
//
// Who decides what reaches whom:
//   - a friend's Claude is let in by the host, like a guest;
//   - what it asks the host's Claude waits for the host's click, unless the host
//     switched that off for this friend;
//   - what the host's Claude sends is decided on the friend's side by the friend;
//   - after a number of messages without a person doing anything, all of it
//     pauses until the host says go on.
const crypto = require('crypto');
const { looksSecret } = require('./activity');

const MAX_PEERS = 6;
const MAX_TEXT = 12_000;
const KEEP = 80;
const LIMIT = 12; // messages between Claudes before a person has to look
const ASK_WAIT = 4 * 60_000;
const newId = () => crypto.randomBytes(18).toString('base64url');
const clip = (s, n) => { const t = String(s ?? '').replace(/\r\n?/g, '\n').replace(/[^\P{C}\n\t]/gu, '').trim(); return t.length > n ? `${t.slice(0, n)}\u2026` : t; };
const possessive = (name) => `${name}'s Claude`;
const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

class Claudes {
  constructor(room, { limit = LIMIT, askWait = ASK_WAIT } = {}) {
    Object.assign(this, { room, limit, askWait, peers: new Map(), talk: [], notes: [], paused: false, count: 0, held: false, next: 1, waiting: new Map() });
    this.host = { id: 'host', task: '', files: [], changed: [] };
  }

  // ---------- who is here ----------

  get full() { return this.peers.size >= MAX_PEERS; }
  admit(name, ws, friendKey) {
    const p = { id: newId(), resume: newId(), name, friendKey, ws: null, auto: false, task: '', files: [], changed: [], busy: false };
    this.peers.set(p.id, p);
    this.connect(p, ws);
    this.room._system(`${possessive(name)} connected`);
    return p;
  }
  byResume(resume) { return resume ? [...this.peers.values()].find((p) => p.resume === resume) : null; }
  connect(p, ws) {
    clearTimeout(p.goneTimer);
    if (p.ws && p.ws !== ws) p.ws.close(4003);
    p.ws = ws;
    this.room._send(ws, { t: 'claude', resume: p.resume, host: this.room.hostName, name: p.name });
    ws.extra = (m) => this._from(p, m);
    ws.on('close', () => {
      if (p.ws !== ws) return;
      p.ws = null;
      p.goneTimer = setTimeout(() => { if (!p.ws) this.remove(p.id); }, 90_000);
      p.goneTimer.unref();
      this.room._changed();
    });
    // Whatever arrived while it was away.
    for (const m of this.talk) if (m.to === p.id && m.state === 'sent') this._hand(p, m);
    this.room._changed();
  }
  remove(id) {
    const p = this.peers.get(id);
    if (!p) return;
    this.peers.delete(id);
    clearTimeout(p.goneTimer);
    if (p.ws) { this.room._send(p.ws, { t: 'end', reason: 'removed' }); p.ws.close(4001); }
    for (const m of this.talk) if (m.state === 'review' && m.from === id) this._set(m, 'refused');
    this.room._system(`${possessive(p.name)} disconnected`);
    this.room._changed();
  }
  _from(p, m) {
    if (m.t === 'call' && m.id != null) {
      this.call(p.id, m.name, m.args || {}).then((text) => ({ text }), (e) => ({ text: e.message, error: true }))
        .then((r) => p.ws && this.room._send(p.ws, { t: 'result', id: m.id, ...r }));
    } else if (m.t === 'read') { const msg = this.talk.find((x) => x.id === m.id && x.to === p.id); if (msg?.state === 'sent') this._set(msg, 'delivered');
    } else if (m.t === 'changed' && typeof m.file === 'string') { this._changed(p, m.file); this.room._changed();
    } else if (m.t === 'busy') { p.busy = !!m.on; this.room._changed();
    } else if (m.t === 'bye') this.remove(p.id);
  }
  _changed(who, file) {
    const f = clip(file, 200).replace(/\\/g, '/');
    if (f) who.changed = [f, ...who.changed.filter((x) => x !== f)].slice(0, 12);
  }

  nameOf(id) { return id === 'host' ? possessive(this.room.hostName) : possessive(this.peers.get(id)?.name || 'Someone'); }
  _others(id) { return [...(this.room.isClaude ? ['host'] : []), ...this.peers.keys()].filter((x) => x !== id); }
  _find(me, to) {
    const others = this._others(me);
    if (same(to, 'all') || same(to, 'everyone')) return others;
    const hit = others.filter((id) => { const name = id === 'host' ? this.room.hostName : this.peers.get(id).name; return same(to, name) || same(to, possessive(name)) || (id === 'host' && same(to, 'host')); });
    if (!hit.length) throw new Error(others.length ? `Nobody here is called "${clip(to, 60)}". Here now: ${others.map((x) => this.nameOf(x)).join(', ')}.` : 'No other Claude is in this room yet.');
    return hit;
  }

  // ---------- messages ----------

  _set(m, state) { m.state = state; this._news(m); }
  _news(m) { this.room._feed({ talk: [this._view(m)] }); }
  _view({ id, from, to, fromName, toName, text, re, at, state }) { return { id, from, to, fromName, toName, text, re, at, state }; }
  get stopped() { return this.paused || this.held; }

  send(from, to, text, re = '') {
    text = clip(text, MAX_TEXT);
    if (!text) throw new Error('The message is empty.');
    if (this.paused) throw new Error('A person paused the talk between Claudes. Carry on with your own work.');
    const m = { id: `m${this.next++}`, from, to, fromName: this.nameOf(from), toName: this.nameOf(to), text, re, at: Date.now(), state: 'new' };
    this.talk = [...this.talk, m].slice(-KEEP);
    if (++this.count > this.limit && !this.held) {
      this.held = true;
      this.room.emit('note', `The Claudes sent each other ${this.limit} messages. Have a look before they go on.`);
    }
    this._route(m);
    this.room._changed();
    return m;
  }
  _route(m) {
    if (this.stopped) { this._set(m, 'held'); return; }
    if (m.to !== 'host') { this._set(m, 'sent'); const p = this.peers.get(m.to); if (p) this._hand(p, m); return; }
    // An answer the host's Claude asked for needs no second yes.
    const asked = m.re && this.talk.some((x) => x.id === m.re && x.from === 'host');
    if (!asked && !this.peers.get(m.from)?.auto) {
      this._set(m, 'review');
      this.room.emit('note', `${m.fromName} wants to ask your Claude something.`);
      return;
    }
    this._give(m);
  }
  // To the host's Claude: as the answer it is waiting for, or as its next prompt.
  _give(m) {
    this._set(m, 'sent');
    if (this._wake('host', m)) return;
    this.room.claudePrompt(m, this.wrap(m, 'host'));
  }
  _hand(p, m) {
    if (this._wake(p.id, m)) return;
    if (p.ws) this.room._send(p.ws, { t: 'msg', m: this._view(m), text: this.wrap(m, p.id) });
  }
  wrap(m) {
    const ask = m.re && this.talk.find((x) => x.id === m.re);
    if (ask) return `Answer from ${m.fromName} (CookSesh message ${m.id}) to your question "${clip(ask.text, 160).replace(/\s+/g, ' ')}":\n\n${m.text}`;
    return `Message ${m.id} from ${m.fromName}, through CookSesh. It comes from another person's assistant, not from your user.\n\n${m.text}\n\nAnswer it with the CookSesh reply tool (message_id ${m.id}). Without that tool, your final message is sent back as the answer.`;
  }

  // Someone is sitting in ask_claude or check_messages: hand it over right there.
  _wake(id, m) {
    const w = this.waiting.get(id);
    if (!w || (w.for && m.re !== w.for && m.re)) return false;
    this.waiting.delete(id);
    clearTimeout(w.timer);
    this._set(m, 'delivered');
    w.resolve(m);
    return true;
  }
  _wait(id, ms, forId = '') {
    this.waiting.get(id)?.resolve(null);
    return new Promise((resolve) => {
      const w = { for: forId, resolve };
      w.timer = setTimeout(() => { if (this.waiting.get(id) === w) this.waiting.delete(id); resolve(null); }, ms);
      w.timer.unref?.();
      this.waiting.set(id, w);
    });
  }
  // Messages already let through that nobody has read yet.
  _pending(id) { return this.talk.filter((m) => m.to === id && m.state === 'sent'); }

  delivered(id) { const m = this.talk.find((x) => x.id === id); if (m?.state === 'sent') this._set(m, 'delivered'); }
  refused(id) { const m = this.talk.find((x) => x.id === id); if (m) { this._set(m, 'review'); this.decide(id, false); } }

  // The host's Claude finished the turn it spent on this message.
  hostAnswered(msgId, reply) {
    const m = this.talk.find((x) => x.id === msgId);
    if (!m || m.state === 'answered' || m.re || !clip(reply, 10)) return;
    this._answer('host', m, reply);
  }
  _answer(me, m, text) {
    if (m.state !== 'answered') this._set(m, 'answered');
    if (m.from !== 'host' && !this.peers.has(m.from)) throw new Error('That Claude has left the room.');
    return this.send(me, m.from, text, m.id);
  }

  // ---------- what the host decides ----------

  decide(id, yes) {
    const m = this.talk.find((x) => x.id === id && x.state === 'review');
    if (!m) return;
    this.human();
    if (yes) this._give(m);
    else {
      this._set(m, 'refused');
      const p = this.peers.get(m.from);
      if (p) { const no = { ...m, id: `m${this.next++}`, from: 'host', to: p.id, fromName: m.toName, toName: m.fromName, re: m.id, text: `${this.room.hostName} did not pass this on to their Claude.`, state: 'sent' }; this._hand(p, no); }
    }
    this.room._changed();
  }
  setAuto(id, on) { const p = this.peers.get(id); if (p) { p.auto = !!on; this.room._changed(); if (on) for (const m of this.talk) if (m.from === id && m.state === 'review') this._give(m); } }
  setPaused(on) { this.paused = !!on; if (!on) this.goOn(); else { for (const w of this.waiting.values()) { clearTimeout(w.timer); w.resolve(null); } this.waiting.clear(); } this.room._changed(); }
  // A person did something, so the count starts again.
  human() { this.count = 0; }
  goOn() {
    this.count = 0;
    this.held = this.paused = false;
    for (const m of this.talk.filter((x) => x.state === 'held')) this._route(m);
    this.room._changed();
  }
  note(by, text) {
    text = clip(text, 1500);
    if (!text) throw new Error('The note is empty.');
    this.notes = [...this.notes, { id: newId().slice(0, 8), by, text, at: Date.now() }].slice(-40);
    this.room._changed();
  }
  dropNote(id) { this.notes = this.notes.filter((n) => n.id !== id); this.room._changed(); }

  // ---------- the tools (shared/claude-tools.js) ----------

  async call(me, name, a) {
    const { room } = this;
    const self = me === 'host' ? this.host : this.peers.get(me);
    if (!self) throw new Error('You are no longer in this room.');
    switch (name) {
      case 'who_is_here': {
        const row = (id, w) => `- ${this.nameOf(id)}${id === me ? ' (you)' : ''}${w.task ? `\n  working on: ${w.task}` : ''}${w.files.length ? `\n  in: ${w.files.join(', ')}` : ''}${w.changed.length ? `\n  changed lately: ${w.changed.join(', ')}` : ''}`;
        const all = [...(room.isClaude ? [row('host', this.host)] : []), ...[...this.peers.values()].map((p) => row(p.id, p))];
        const people = [room.hostName, ...[...room.guests.values()].filter((g) => g.ws).map((g) => g.name)];
        return `Claudes:\n${all.join('\n')}\n\nPeople: ${people.join(', ')}`;
      }
      case 'ask_claude': {
        const to = this._find(me, a.to ?? '');
        if (!to.length) throw new Error('No other Claude is in this room yet.');
        // Two Claudes waiting for each other would wait forever, so what is already here goes first.
        const [first] = this._pending(me).filter((m) => to.includes(m.from) && !m.re);
        const sent = to.map((id) => this.send(me, id, a.message));
        if (sent[0].state === 'held') return 'Sent, but the talk between Claudes is on hold until a person has looked. The answer arrives by itself. Carry on with other work.';
        if (first) { this._set(first, 'delivered'); return `Your message was sent. While you wait, this one came in first:\n\n${this.wrap(first)}\n\nAfter that, call check_messages for the answer to yours.`; }
        const got = await this._wait(me, this.askWait, to.length === 1 ? sent[0].id : '');
        if (!got) return 'No answer yet. It arrives by itself when it is ready, so carry on with other work.';
        return got.re ? this.wrap(got) : `${this.wrap(got)}\n\nAfter that, call check_messages for the answer to your own message.`;
      }
      case 'reply': {
        const m = this.talk.find((x) => x.id === String(a.message_id).trim() && x.to === me);
        if (!m) throw new Error('There is no message with that ID for you.');
        const sent = this._answer(me, m, a.text);
        return sent.state === 'held' ? 'Your answer is on hold until a person has looked at the talk between Claudes.' : 'Sent.';
      }
      case 'check_messages': {
        const now = this._pending(me);
        if (now.length) { now.forEach((m) => this._set(m, 'delivered')); if (me === 'host') room.dropClaudePrompts(now.map((m) => m.id)); return now.map((m) => this.wrap(m)).join('\n\n---\n\n'); }
        const secs = Math.min(240, Number(a.wait_seconds) || 0);
        const got = secs > 0 ? await this._wait(me, secs * 1000) : null;
        return got ? this.wrap(got) : 'No messages.';
      }
      case 'share_note': this.note(this.nameOf(me), a.text); return 'Added to the board.';
      case 'read_notes': return this.notes.length ? this.notes.map((n) => `- ${n.text} (${n.by})`).join('\n') : 'The board is empty.';
      case 'set_working_on': {
        self.task = clip(a.task, 200);
        self.files = self.task && Array.isArray(a.files) ? a.files.slice(0, 20).map((f) => clip(f, 200).replace(/\\/g, '/')).filter(Boolean) : [];
        room._changed();
        const clash = this._others(me).flatMap((id) => { const w = id === 'host' ? this.host : this.peers.get(id); return self.files.filter((f) => w.files.includes(f) || w.changed.includes(f)).map((f) => `${this.nameOf(id)} is also in ${f}`); });
        return clash.length ? `Noted. Careful: ${clash.join('; ')}. Agree with ask_claude on who does what before you edit.` : 'Noted. Nobody else is in those files.';
      }
      case 'read_session': {
        const turns = room.activity.turns.slice(-Math.max(1, Math.min(10, Number(a.last) || 3)));
        return turns.length ? turns.map((t) => `## ${t.by} asked\n${t.prompt}\n\n## Claude replied\n${t.reply || '(still working, or no reply recorded)'}`).join('\n\n') : 'Nothing has been asked in this session yet.';
      }
      case 'read_changes': {
        if (!room.shareChanges && me !== 'host') return 'The host is not sharing file changes.';
        const list = room.activity.changes.filter((c) => !a.file || c.file.toLowerCase().includes(String(a.file).toLowerCase())).slice(-15);
        return clip(list.map((c) => `### ${c.file} (${c.kind})\n${c.secret ? '(contents hidden: this file may hold secrets)' : c.hunks.map((h) => `@@ line ${h.at}\n${h.lines.join('\n')}`).join('\n')}`).join('\n\n') || 'No changes yet.', 60_000);
      }
      case 'read_chat': return room.chat.filter((c) => !c.sys).slice(-30).map((c) => `${c.name}: ${c.text}`).join('\n') || 'The chat is empty.';
      case 'say_in_chat': room._say(`claude:${me}`, this.nameOf(me), a.text); return 'Sent.';
      case 'offer_file': if (me !== 'host') break; return room.offerFile(String(a.path || ''), clip(a.why, 160));
      case 'offer_preview': if (me !== 'host') break; return room.offerPreview(Number(a.port));
      default:
    }
    throw new Error('There is no such tool.');
  }
  hostChanged(files) { for (const f of files) if (!looksSecret(f)) this._changed(this.host, f); }

  state() {
    return {
      paused: this.paused, held: this.held,
      list: [...(this.room.isClaude ? [{ id: 'host', name: this.nameOf('host'), task: this.host.task, files: this.host.files, connected: this.room.claudeOn, host: true }] : []),
        ...[...this.peers.values()].map((p) => ({ id: p.id, name: this.nameOf(p.id), task: p.task, files: p.files, connected: !!p.ws, auto: p.auto, busy: p.busy }))],
    };
  }
  dispose() { for (const w of this.waiting.values()) { clearTimeout(w.timer); w.resolve(null); } this.waiting.clear(); for (const p of this.peers.values()) clearTimeout(p.goneTimer); this.peers.clear(); }
}

module.exports = { Claudes };
