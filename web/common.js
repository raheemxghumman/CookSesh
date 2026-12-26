'use strict';
// Small pieces the host window, the detached terminal and the guest page all use.
/* global ICONS */
const $ = (id) => document.getElementById(id);

function el(tag, props = {}, ...children) {
  const { dataset, ...rest } = props;
  const n = Object.assign(document.createElement(tag), rest);
  if (dataset) Object.assign(n.dataset, dataset);
  n.append(...children.filter((c) => c != null));
  return n;
}
function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('class', 'icon');
  s.innerHTML = ICONS[name]; // fixed, bundled drawings
  return s;
}
const button = (label, iconName, onclick, className = '') => el('button', { type: 'button', className, onclick }, iconName && icon(iconName), label && el('span', { textContent: label }));
// <button data-icon="copy"> in the page gets its drawing here.
document.querySelectorAll('[data-icon]').forEach((n) => n.prepend(icon(n.dataset.icon)));

const ROLE_INFO = {
  view: { name: 'View only', icon: 'eye', text: 'Watches live. Cannot type.' },
  suggest: { name: 'Suggest prompts', icon: 'lightbulb', text: 'You approve each prompt first.' },
  once: { name: 'One prompt', icon: 'ticket', text: 'Sends one prompt, then back to watching.' },
  direct: { name: 'Direct prompts', icon: 'messages-square', text: 'Sends prompts to Claude, in turn.' },
  control: { name: 'Full control', icon: 'keyboard', text: 'Types in the terminal, like you.' },
};
const REACTIONS = ['\u{1F525}', '\u{1F44F}', '\u{1F440}', '\u{1F602}', '\u2705', '\u2764\uFE0F']; // the room accepts only these

const hues = [18, 48, 95, 160, 200, 235, 275, 330];
const hueOf = (name) => hues[[...name].reduce((h, c) => (h * 31 + c.codePointAt(0)) >>> 0, 7) % hues.length];
function avatar(name, host) {
  const a = el('span', { className: 'avatar', textContent: ([...name][0] || '?').toUpperCase() });
  a.style.setProperty('--hue', host ? 18 : hueOf(name));
  a.ariaHidden = 'true';
  return a;
}

// A short message at the top. It may carry one thing to click.
let toastTimer;
function toast(text, action) {
  if (!text) return;
  $('toast').replaceChildren(text, ...(action ? [button(action.label, null, () => { $('toast').classList.remove('show'); action.run(); })] : []));
  $('toast').classList.toggle('acts', !!action);
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), action ? 7000 : Math.max(2600, text.length * 60));
}

// The page changes with a short morph where the browser can do one.
function morph(change) {
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) { change(); return Promise.resolve(); }
  return document.startViewTransition(change).updateCallbackDone.catch(() => {});
}

// A short, soft sound made on the spot: no audio files.
let audio = null;
function chime(kind) {
  const notes = { knock: [[587.3, 0], [784, 0.13]], ask: [[659.3, 0]], chat: [[880, 0]], leave: [[659.3, 0], [493.9, 0.14]], done: [[523.3, 0], [659.3, 0.11], [784, 0.22]] }[kind];
  try {
    audio ||= new AudioContext();
    const t = audio.currentTime + 0.01;
    for (const [pitch, at] of notes) {
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      tone.type = 'sine';
      tone.frequency.value = pitch;
      volume.gain.setValueAtTime(0.0001, t + at);
      volume.gain.exponentialRampToValueAtTime(kind === 'chat' ? 0.05 : 0.12, t + at + 0.02);
      volume.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.5);
      tone.connect(volume).connect(audio.destination);
      tone.start(t + at);
      tone.stop(t + at + 0.55);
    }
  } catch { /* no sound on this device */ }
}

// Text with its web addresses turned into links.
function withLinks(text, open) {
  const parts = text.split(/(https?:\/\/[^\s<>"']+)/g);
  return parts.map((part, i) => {
    if (i % 2 === 0) return part;
    const url = part.replace(/[.,;:!?)\]]+$/, ''); // a full stop after an address is not part of it
    return [el('a', { href: url, textContent: url, rel: 'noopener noreferrer', target: '_blank', onclick: (e) => { e.preventDefault(); open(url); } }), part.slice(url.length)];
  }).flat();
}
const ONLY_EMOJI = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\u200d|\ufe0f|\s){1,12}$/u;

// Chat: a list, a box, and an unread count on the tab when it is not in view.
class Chat {
  constructor({ list, form, badge, isMine, send, visible, openLink, onUnread }) {
    Object.assign(this, { list, badge, isMine, visible, openLink, onUnread, unread: 0 });
    this.clear();
    const input = form.querySelector('textarea');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (text) send(text);
      input.value = '';
      input.focus();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
    });
  }
  clear() {
    this.seen = new Set();
    this.last = null;
    this.list.replaceChildren(el('p', { className: 'empty-chat', textContent: 'Say hi. Everyone in the sesh can read this.' }));
    this.setUnread(0);
  }
  // Returns how many of them are new and from someone else.
  add(messages, quiet = false) {
    const atEnd = this.list.scrollHeight - this.list.scrollTop - this.list.clientHeight < 60;
    let fresh = 0;
    for (const m of messages) {
      if (this.seen.has(m.id)) continue;
      if (!this.seen.size) this.list.replaceChildren();
      this.seen.add(m.id);
      if (m.sys) { // the room itself: who came and went
        this.list.append(el('p', { className: 'sys', textContent: m.text }));
        this.last = null;
        continue;
      }
      const mine = this.isMine(m);
      const joined = this.last && this.last.from === m.from && m.at - this.last.at < 120_000;
      this.list.append(el('div', { className: `msg${mine ? ' mine' : ''}${joined ? ' joined' : ''}${ONLY_EMOJI.test(m.text) ? ' big' : ''}` },
        joined ? null : el('small', { textContent: `${mine ? 'You' : m.name} \u00b7 ${new Date(m.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` }),
        el('p', {}, ...withLinks(m.text, this.openLink))));
      this.last = m;
      if (!mine) fresh++;
    }
    if (atEnd || quiet) this.list.scrollTop = this.list.scrollHeight;
    if (fresh && !quiet && !this.visible()) this.setUnread(this.unread + fresh);
    return quiet ? 0 : fresh;
  }
  setUnread(n) {
    this.unread = n;
    this.badge.textContent = n > 9 ? '9+' : n;
    this.badge.hidden = !n;
    this.onUnread?.(n);
  }
  shown() { this.setUnread(0); this.list.scrollTop = this.list.scrollHeight; }
}

// Tabs: buttons with data-tab, panes with data-pane.
function tabs(root, onChange) {
  const pick = (name) => {
    root.querySelectorAll('[data-tab]').forEach((b) => { b.classList.toggle('on', b.dataset.tab === name); b.setAttribute('aria-selected', b.dataset.tab === name); });
    root.querySelectorAll('[data-pane]').forEach((p) => { p.hidden = p.dataset.pane !== name; });
    root.dataset.current = name;
    onChange?.(name);
  };
  root.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => pick(b.dataset.tab)));
  return pick;
}

// The reactions button: opens a row to pick from.
function reactions(wrap, send) {
  const menu = el('div', { className: 'react-menu', hidden: true }, ...REACTIONS.map((e) => el('button', {
    type: 'button', textContent: e, ariaLabel: `React with ${e}`, onclick: () => { send(e); menu.hidden = true; },
  })));
  const open = button('', 'smile', () => { menu.hidden = !menu.hidden; });
  open.title = 'React';
  open.ariaLabel = 'React';
  wrap.append(open, menu);
  document.addEventListener('pointerdown', (e) => { if (!wrap.contains(e.target)) menu.hidden = true; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') menu.hidden = true; });
}
// A reaction drifts up over the terminal, with the name of who sent it.
function floatUp(layer, { e, name }) {
  const n = el('div', { className: 'float' }, el('span', { textContent: e }), el('small', { textContent: name }));
  n.style.setProperty('--x', `${6 + Math.random() * 26}%`);
  n.style.setProperty('--tilt', `${(Math.random() - 0.5) * 36}deg`);
  layer.append(n);
  n.addEventListener('animationend', () => n.remove());
  setTimeout(() => n.remove(), 4000); // where animations are off
  while (layer.children.length > 16) layer.firstChild.remove();
}

// Lines of a command that copy themselves when clicked.
function copyables(copy) {
  document.querySelectorAll('.copyable').forEach((b) => b.addEventListener('click', () => { copy(b.dataset.copy); toast('Copied.'); }));
}
// The voice button, the mute button next to it, and who is talking right now.
class VoiceBar {
  constructor({ voice, mine, ready }) {
    Object.assign(this, { voice, mine, until: new Map() });
    $('voice-toggle').addEventListener('click', async () => {
      if (voice.on) { voice.stop(); return; }
      if (!ready()) return;
      if (!await voice.constructor.supported()) { toast('This browser is too old for voice chat. Update it to talk.'); return; }
      try { await voice.start(); mine.joined(); this.draw(); toast('You can talk now. Everyone in voice hears you.'); } catch (e) { if (e.message !== 'left') toast(e.message); }
    });
    $('voice-mute').addEventListener('click', () => { voice.mute(!voice.muted); mine.muted(voice.muted); this.draw(); });
    setInterval(() => this._talkers(), 200);
  }
  talking(n) { this.until.set(n, Date.now() + 350); }
  _talkers() { document.querySelectorAll('[data-voice]').forEach((d) => d.classList.toggle('talks', (this.until.get(Number(d.dataset.voice)) || 0) > Date.now() || (d.dataset.me === 'yes' && !this.voice.muted && (this.until.get(-1) || 0) > Date.now()))); }
  draw(list = this.list || []) {
    this.list = list;
    const { on, muted } = this.voice;
    $('voice-toggle').replaceChildren(icon(on ? 'phone-off' : 'mic'), el('span', { textContent: on ? 'Leave voice' : list.length ? `Voice (${list.length})` : 'Voice' }));
    $('voice-toggle').classList.toggle('on', on || !!list.length);
    $('voice-mute').hidden = !on;
    $('voice-mute').replaceChildren(icon(muted ? 'mic-off' : 'mic'));
    $('voice-mute').classList.toggle('on', muted);
    $('voice-mute').title = muted ? 'Unmute yourself' : 'Mute yourself';
    $('voice-mute').ariaLabel = $('voice-mute').title;
  }
}

function turnText(s) {
  if (s.paused) return ['Guests are paused', 'Only the host can type right now.'];
  const line = s.queue.length ? `Up next: ${s.queue.slice(0, 4).map((q) => q.name).join(', ')}${s.queue.length > 4 ? ` and ${s.queue.length - 4} more` : ''}` : '';
  if (s.queue[0]?.sending) return [`Sending ${s.queue[0].name}'s prompt`, ''];
  if (s.claude.busy) return [`Claude is working on ${s.claude.by === 'Host' ? "the host's" : `${s.claude.by}'s`} prompt`, line];
  if (s.claude.blocked) return ["Waiting for Claude's input box to be free", line];
  if (s.claude.room && !s.claude.on) return ['Claude is closed', 'Prompts are off until it runs again.'];
  if (s.claude.on) return ['Claude is ready for a prompt', line];
  return ['', ''];
}
