'use strict';
// Running the room from Claude Code: the plugin's commands (/cooksesh:yes,
// /cooksesh:invite and so on) all end up here, as the tool control_room.
//
// Only the host may use it. A guest whose prompt Claude is working on, or
// another person's Claude, gets a refusal, whatever the prompt says.
const path = require('path');
const { looksSecret } = require('./activity');

const ACCESS = {
  view: 'view', watch: 'view', nothing: 'view', suggest: 'suggest', suggestions: 'suggest', ideas: 'suggest', once: 'once', one: 'once',
  direct: 'direct', prompt: 'direct', prompts: 'direct', control: 'control', full: 'control', type: 'control', keyboard: 'control', auto: 'auto', ask: 'ask',
};
const SAYS = { view: 'can watch', suggest: 'can suggest prompts, and you approve each one', once: 'can send one prompt', direct: 'can send prompts to Claude', control: 'has full control and can type here' };
const short = (s, n = 90) => { const t = String(s).replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}\u2026` : t; };
const low = (s) => String(s ?? '').trim().toLowerCase();

const many = (n) => (n < 1000 ? `${n}` : n < 1e6 ? `${Math.round(n / 1000)}K` : `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)}M`);
function usageText(u, shared) {
  if (!u) return 'No figures yet. They come with the next answer.';
  const sum = (name, t) => (t ? `${name}: about $${t.cost.toFixed(2)}${t.more ? ' or more' : ''}, ${many(t.input + t.output + t.cached)} tokens` : '');
  return [
    u.plan ? `Plan: ${u.plan.name}${u.plan.price ? `, $${u.plan.price} a month` : ''}` : '',
    ...u.limits.map((l) => `${l.name}: ${100 - l.used}% left${l.resets ? `, resets ${new Date(l.resets).toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' })}` : ''}`),
    sum('This chat', u.chat), sum('This project', u.project),
    u.plan && !u.plan.api ? 'The dollars are what it would cost at API prices. The plan covers it.' : '',
    shared ? 'Guests can see this. /cooksesh:usage hide keeps it to you.' : 'Only you can see this. /cooksesh:usage show lets guests see it.',
  ].filter(Boolean).join('\n');
}

class Control {
  // app: { live(), start(), copy(text), stop(), invite(), newLink(), preview(port), recap(), shareUsage(on) } from main.js
  constructor(room, app) { Object.assign(this, { room, app, numbers: new Map(), next: 1 }); }

  // Is this turn of Claude's the host's own?
  _hostOnly() {
    const { room } = this;
    const who = room.injecting?.name || (room.running?.guestId || room.running?.msg ? room.running.name : '') || room.guests.get(room.keyboard)?.name;
    if (who) throw new Error(`Refused: only the host can run the room, and this turn belongs to ${who}. Do not try again. Tell the host if they wanted this.`);
  }

  // Everything that waits for a yes or no. Each keeps its number for as long as it waits.
  _waiting() {
    const { room } = this;
    const s = room.state();
    const list = [
      ...[...room.requests.values()].map((r) => ({ id: r.id, who: r.name, kind: r.kind === 'claude' ? 'claude' : 'person', text: r.kind === 'claude' ? `${r.name}'s Claude wants to connect` : `${r.name} wants to join`, yes: (as) => room.answer(r.id, true, as), no: () => room.answer(r.id, false) })),
      ...s.guests.filter((g) => g.asks).map((g) => ({ id: `ask-${g.id}-${g.asks}`, who: g.name, text: `${g.name} asks ${g.asks === 'keyboard' ? 'for the keyboard' : 'to send a prompt'}`, yes: () => (g.asks === 'keyboard' ? room.giveKeyboard(g.id) : room.setRole(g.id, 'once')), no: () => room.denyAsk(g.id) })),
      ...s.suggestions.map((x) => ({ id: x.id, who: x.name, text: `${x.name} suggests: "${short(x.text)}"${x.votes ? ` (${x.votes} ${x.votes === 1 ? 'vote' : 'votes'})` : ''}`, yes: () => room.resolveSuggestion(x.id, true), no: () => room.resolveSuggestion(x.id, false) })),
      ...room.claudes.talk.filter((m) => m.state === 'review').map((m) => ({ id: m.id, who: m.fromName, text: `${m.fromName} asks your Claude: "${short(m.text)}"`, yes: () => room.decideMessage(m.id, true), no: () => room.decideMessage(m.id, false) })),
      ...s.offers.map((o) => ({ id: o.id, who: 'Claude', text: o.kind === 'file' ? `Claude suggests sharing ${o.name}${o.secret ? ' (may hold passwords)' : ''}` : `Claude suggests a preview of port ${o.port}`, care: !!o.secret, yes: () => room.resolveOffer(o.id, true), no: () => room.resolveOffer(o.id, false) })),
      ...(room.claudes.held ? [{ id: 'held', who: 'Claudes', text: 'The Claudes sent each other many messages. May they go on?', yes: () => room.claudesGoOn(), no: () => room.setClaudesPaused(true) }] : []),
    ];
    for (const id of this.numbers.keys()) if (!list.some((x) => x.id === id)) this.numbers.delete(id);
    for (const x of list) { if (!this.numbers.has(x.id)) this.numbers.set(x.id, this.next++); x.n = this.numbers.get(x.id); }
    return list;
  }
  _pick(who) {
    const list = this._waiting();
    if (!list.length) throw new Error('Nothing is waiting for you.');
    const w = low(who).replace(/^#/, '');
    if (w === 'all' || w === 'everyone') return list.filter((x) => !x.care); // a file that may hold passwords is only shared by its number
    if (!w) { if (list.length === 1) return list; throw new Error(`Which one? Give the number or the name.\n${this._lines(list)}`); }
    const hit = /^\d+$/.test(w) ? list.filter((x) => x.n === Number(w)) : list.filter((x) => low(x.who) === w || (x.kind === 'claude' && low(`${x.who}'s Claude`) === w));
    if (!hit.length) throw new Error(`Nothing from "${short(who, 40)}" is waiting. Waiting now:\n${this._lines(list)}`);
    return hit;
  }
  _lines(list) { return list.map((x) => `${x.n}. ${x.text}`).join('\n'); }

  _person(who) {
    const all = [...[...this.room.guests.values()].map((g) => ({ id: g.id, name: g.name, guest: g })), ...[...this.room.claudes.peers.values()].map((p) => ({ id: p.id, name: `${p.name}'s Claude` }))];
    const w = low(who).replace(/\u2019/g, "'");
    const hit = all.filter((x) => low(x.name) === w);
    const near = hit.length ? hit : all.filter((x) => w && low(x.name).startsWith(w) && x.guest);
    if (near.length === 1) return near[0];
    if (near.length) throw new Error(`Several guests are called "${short(who, 40)}". Use the CookSesh window for this one.`);
    throw new Error(all.length ? `Nobody here is called "${short(who, 40)}". Here now: ${all.map((x) => x.name).join(', ')}.` : 'Nobody has joined yet.');
  }

  _status() {
    const s = this.room.state();
    const live = { on: 'Live', starting: 'Going live', error: 'Not live: the link did not work', off: 'Not shared right now' }[this.app.live()];
    const people = s.guests.filter((g) => g.connected).map((g) => `- ${g.name}: ${SAYS[g.role]}${g.status ? ` (${g.status})` : ''}`);
    const claudes = [...this.room.claudes.peers.values()].map((p) => `- ${p.name}'s Claude${p.task ? `: ${p.task}` : ''}${p.auto ? ' (may ask without your OK)' : ''}`);
    const waiting = this._waiting();
    return [
      `${live}${s.paused ? ', guests are paused' : ''}${s.locked ? ', room locked' : ''}.`,
      people.length || claudes.length ? `Here:\n${[...people, ...claudes].join('\n')}` : 'Nobody has joined yet.',
      waiting.length ? `Waiting for your yes or no:\n${this._lines(waiting)}` : '',
      s.queue.length ? `Prompts in line:\n${s.queue.map((q, i) => `- #${i + 1} ${q.name}: "${short(q.text)}"`).join('\n')}` : '',
      s.files.length ? `Shared files: ${s.files.map((f) => f.name).join(', ')}` : '',
      s.preview ? `Preview of port ${s.preview.port}: ${s.preview.live === 'on' ? 'open' : s.preview.live}` : '',
    ].filter(Boolean).join('\n\n');
  }
  _invite() {
    const i = this.app.invite();
    return `Link: ${i.url}\nRoom ID: ${i.id}, password: ${i.pass}\n\nTheir Claude Code joins with: /cooksesh:join ${i.url}`;
  }

  async call({ action, who = '', value = '', sure = false } = {}) {
    this._hostOnly();
    const { room, app } = this;
    who = String(who ?? '');
    value = String(value ?? '').trim();
    switch (action) {
      case 'share': {
        const live = await app.start();
        const copied = app.copy(app.invite().url) ? '\n\nThe link is on your clipboard.' : '';
        if (live !== 'on') return `The room is open, but the public link is not ready yet. Cloudflare can take several minutes to switch on a new one, so leave this running. The invite already works, and guests get in as soon as it is.\n\n${this._invite()}${copied}`;
        return `You are live.\n\n${this._invite()}${copied}`;
      }
      case 'invite': return this._invite();
      case 'new_link': await app.newLink(); return `The old link stopped working. The new one:\n\n${this._invite()}`;
      case 'status': return this._status();
      case 'yes': {
        const role = value ? ACCESS[low(value)] : undefined;
        if (value && (!role || role === 'auto' || role === 'ask')) throw new Error(`"${short(value, 30)}" is not an access level. Use watch, suggest, once, prompts or control.`);
        const list = this._pick(who);
        list.forEach((x) => x.yes(role));
        return `Yes to: ${list.map((x) => x.text).join('; ')}.`;
      }
      case 'no': { const list = this._pick(who); list.forEach((x) => x.no()); return `No to: ${list.map((x) => x.text).join('; ')}.`; }
      case 'allow': {
        const role = ACCESS[low(value).split(/\s+/).at(-1)];
        if (!role) throw new Error('Allow what? Use watch, suggest, once, prompts or control.');
        const p = this._person(who);
        if (role === 'auto' || role === 'ask') {
          if (p.guest) throw new Error('"auto" and "ask" are for another Claude, such as "Ana\'s Claude".');
          room.setClaudeAuto(p.id, role === 'auto');
          return role === 'auto' ? `${p.name} may now ask your Claude without your OK.` : `Each question from ${p.name} waits for your OK again.`;
        }
        if (!p.guest) throw new Error('For another Claude, use "auto" or "ask".');
        room.setRole(p.id, role);
        const now = room.guests.get(p.id)?.role;
        return `${p.name} ${SAYS[now]}.${now === role ? '' : ' The rest needs a Claude Code session.'}`;
      }
      case 'remove': { const p = this._person(who); if (p.guest) room.removeGuest(p.id); else room.removeClaude(p.id); return `${p.name} is out.`; }
      case 'pause': room.setPaused(true); return 'Guests are paused. Only you can type and prompt.';
      case 'resume': room.setPaused(false); return 'Guests can go on.';
      case 'lock': room.setLocked(true); return 'Locked. Nobody new can join.';
      case 'unlock': room.setLocked(false); return 'Unlocked. New guests can knock again.';
      case 'say': if (!value) throw new Error('Say what?'); room.hostChat(value); return 'Said in the room chat.';
      case 'file': {
        if (!value) throw new Error('Which file?');
        const file = path.resolve(room.cwd, value.replace(/^["'](.*)["']$/, '$1'));
        if (looksSecret(file) && !sure) throw new Error(`${path.basename(file)} usually holds passwords or keys, and everyone in the room could download it. Ask the host. Only if they say yes, call this again with sure: true.`);
        return `Your guests can download ${room.addFile(file).name} now.`;
      }
      case 'unfile': {
        const f = room.files.find((x) => low(x.name) === low(path.basename(value)));
        if (!f) throw new Error(room.files.length ? `Shared now: ${room.files.map((x) => x.name).join(', ')}.` : 'No files are shared.');
        room.removeFile(f.id);
        return `${f.name} can no longer be downloaded.`;
      }
      case 'preview': {
        if (/^(off|stop|close)$/i.test(value)) { app.preview(null); return 'The preview is closed.'; }
        const port = Number(value.replace(/^.*:/, ''));
        if (!(Number.isInteger(port) && port > 0 && port < 65536)) throw new Error('Give the port of the page, such as 3000, or "off".');
        if (app.live() !== 'on') throw new Error('Go live first.');
        await app.preview(port);
        if (room.preview?.live === 'error') throw new Error(room.preview.error);
        return `Your guests can open port ${port}. They find the button in their Files tab.`;
      }
      case 'usage': {
        if (value) {
          const on = { show: true, on: true, share: true, hide: false, off: false, private: false }[low(value)];
          if (on === undefined) throw new Error('Use "show" or "hide".');
          app.shareUsage(on);
          return on ? 'Your guests can see your plan, limits and cost.' : 'Hidden. Your guests no longer see your plan, limits and cost.';
        }
        return usageText(room.usage, room.shareUsage);
      }
      case 'recap': return `Saved: ${await app.recap()}`;
      case 'stop': app.stop(); return 'Sharing has stopped. Your chat goes on.';
      default: throw new Error('There is no such action.');
    }
  }
}

module.exports = { Control };
