'use strict';
/* global $, el, icon, button, avatar, toast, chime, tabs, turnText, copyables, Chat, Panels, VoiceBar, VoiceChat, ROLE_INFO, TermView, ScreenView, findBar, reactions, floatUp, isDark, setGuestTheme */
// The address ends in #PASSWORD.Name; the part after # never leaves the browser.
// The join page may add a proof of who you are, for hosts who trust you: .KEY.SIGNATURE
const [rawKey, ...rawName] = location.hash.slice(1).split('.');
const friend = rawName.length > 2 && rawName.at(-2).length === 87 && rawName.at(-1).length === 86 ? { sig: rawName.pop(), key: rawName.pop() } : null;
const key = rawKey.toUpperCase().replace(/[^A-Z0-9]/g, '');
const nameFromLink = (() => { try { return decodeURIComponent(rawName.join('.')); } catch { return ''; } })();
const store = {
  get: (s, k) => { try { return s.getItem(k); } catch { return null; } },
  set: (s, k, v) => { try { s.setItem(k, v); } catch { /* private mode */ } },
  drop: (s, k) => { try { s.removeItem(k); } catch { /* private mode */ } },
};
const RESUME = `resume:${key}`; // reloading the page keeps your place

let ws = null;
let view = null;
let host = '';
let me = null; // { role, keyboard, held, asks }
let room = null;
let invite = '';
let finished = false;
let retry = 0;
let screenView = null;

const ENDINGS = {
  closed: ['Session ended', 'The host closed the terminal.'],
  stopped: ['Sharing stopped', 'Your link still works. It will let you back in when the host starts again.', 'Wait for the host'],
  removed: ['You were removed', 'The host ended your access.'],
  declined: ['Not this time', "The host didn't let you in. You can ask again.", 'Ask again'],
  busy: ['This sesh is full', 'Up to 10 people can join. Try again in a bit.', 'Try again'],
  locked: ['The room is locked', "The host isn't letting anyone new in right now. Try again in a bit.", 'Try again'],
  left: ['You left the sesh', 'You can come back for as long as it is on.', 'Join again'],
  badlink: ['This link does not work', 'It may be old or incomplete. Ask the host for a new one.'],
};

let onGo = null;
function card({ title, text, name = false, go = '', then = null }) {
  $('overlay').hidden = false;
  $('room').inert = true;
  $('title').textContent = title;
  $('text').textContent = text;
  $('name-row').hidden = !name;
  $('go').hidden = !go;
  $('go').querySelector('span').textContent = go;
  $('overlay').classList.toggle('busy', !go);
  onGo = then;
}
function setStatus(kind, text, iconName = 'radio') {
  $('status').className = `pill ${kind}`;
  $('status').replaceChildren(icon(iconName), text);
}
function send(m) { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); }
const wsUrl = () => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;

// ---------- terminal ----------

async function makeView() {
  view = new TermView($('term-box'), {
    onInput: (d) => { if (me?.role === 'control') send({ t: 'i', d }); },
    openLink,
    onPoint: (x, y) => send({ t: 'ping', x, y }),
    onSnapshot: () => { $('overlay').hidden = true; $('room').inert = false; if (me?.role === 'control') view.term.focus(); },
  });
  view.term.options.disableStdin = true;
  view.onGrid = () => view.fitText();
  view.onPointing = (on) => $('point').classList.toggle('on', on);
  const find = findBar($('term-box').parentElement, view);
  $('find').addEventListener('click', find);
  await view.open();
  let timer;
  new ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(() => view.fitText(), 60); }).observe($('term-box'));
}
function zoom(z) {
  view.zoom = Math.max(1, Math.min(4, z));
  $('term-box').classList.toggle('zoomed', view.zoom > 1);
  $('reset-size').textContent = view.zoom > 1 ? `${Math.round(view.zoom * 100)}%` : 'Fit';
  view.fitText();
}
const openLink = (u) => window.open(u, '_blank', 'noopener,noreferrer');
const floats = el('div', { className: 'floats' }); // reactions drift up over whatever is showing
$('stage').append(floats);
reactions($('react'), (e) => send({ t: 'react', e }));
$('point').addEventListener('click', () => { view.setPointing(!view.pointing); if (view.pointing) toast('Tap the spot you mean. Everyone will see it.'); });
$('theme').addEventListener('click', () => setGuestTheme(isDark() ? 'light' : 'dark'));
$('smaller').addEventListener('click', () => zoom((view.zoom || 1) - 0.25));
$('bigger').addEventListener('click', () => zoom((view.zoom || 1) + 0.25));
$('reset-size').addEventListener('click', () => zoom(1));
const goFull = (node) => { if (document.fullscreenElement) document.exitFullscreen(); else (node.requestFullscreen || node.webkitRequestFullscreen)?.call(node); };
$('fullscreen').addEventListener('click', () => goFull(document.documentElement));
$('screen-full').addEventListener('click', () => goFull($('screen-panel')));

// ---------- connection ----------

async function connect() {
  if (!view) await makeView();
  const sock = ws = new WebSocket(wsUrl());
  sock.onopen = () => send({ t: 'hello', key, name: store.get(localStorage, 'name') || 'Guest', resume: store.get(sessionStorage, RESUME), friend });
  sock.onmessage = (e) => { if (sock === ws) receive(JSON.parse(e.data)); };
  sock.onclose = (e) => {
    if (sock !== ws || finished) return;
    if (e.code === 4003) {
      finished = true;
      setStatus('off', 'Open elsewhere', 'app-window');
      card({ title: 'Open in another tab', text: 'This sesh is now open somewhere else.', go: 'Use it here', then: rejoin });
      return;
    }
    retry += 1;
    setStatus('starting', 'Reconnecting');
    if (retry > 2) card({ title: 'Reconnecting', text: 'The connection dropped. This page keeps trying.', go: retry > 6 && invite ? 'Join again' : '', then: backToInvite });
    setTimeout(connect, Math.min(8000, 500 * 2 ** (retry - 1)));
  };
}
function rejoin() { finished = false; retry = 0; card({ title: 'Connecting', text: 'One moment.' }); connect(); }
// The short link always knows where the room is now, even after a restart.
function backToInvite() { location.href = invite || location.href; }

function receive(m) {
  if (m.t === 'wait') {
    retry = 0;
    host = m.host;
    setStatus('starting', 'Waiting');
    card({ title: 'Knock knock', text: `${host || 'The host'} has to let you in. Hang tight.` });
  } else if (m.t === 'welcome') {
    retry = 0;
    host = m.host;
    view.claude = m.claude;
    $('copy-reply').hidden = !m.claude;
    $('room-name').textContent = host ? `${host}'s sesh` : 'CookSesh';
    showTitle();
    store.set(sessionStorage, RESUME, m.resume);
  } else if (m.t === 'room') {
    showRoom(m);
  } else if (m.t === 'chat') {
    chat.add(m.list, m.all);
  } else if (m.t === 'feed') {
    panels.feed(m);
  } else if (m.t === 'done') {
    claudeDone(m);
  } else if (m.t === 'note') {
    toast(m.text);
  } else if (m.t === 'react') {
    floatUp(floats, m);
  } else if (m.t === 'ping') {
    view.point(m);
    if ($('stage').dataset.view === 'screen') toast(`${m.name} is pointing at something in the terminal.`);
  } else if (m.t === 'prompt') {
    promptAnswer(m);
  } else if (m.t === 'end') {
    finished = true;
    closeScreen();
    voice.stop();
    const [title, text, go = ''] = ENDINGS[m.reason] || ENDINGS.closed;
    setStatus('off', title, 'lock-keyhole');
    const waits = m.reason === 'stopped' && invite;
    card({ title, text, go: m.reason === 'stopped' && !invite ? '' : go, then: waits ? backToInvite : rejoin });
  } else {
    view.handle(m);
  }
}

// ---------- the room ----------

const pickTab = tabs($('side'), (name) => { if (name === 'chat') chat.shown(); if (name === 'files') $('files-new').hidden = true; });
// New messages show in the tab's title too, for when the page is in the background.
function showTitle(unread = chat.unread) {
  const name = $('room-name').textContent;
  document.title = `${unread ? `(${unread}) ` : ''}${name === 'CookSesh' ? name : `${name} | CookSesh`}`;
}
const chat = new Chat({
  list: $('chat-list'), form: $('chat-form'), badge: $('unread'), isMine: (m) => m.from === me?.id, openLink, onUnread: (n) => showTitle(n),
  send: (text) => send({ t: 'chat', text }), visible: () => !$('side').hidden && $('side').dataset.current === 'chat' && !document.hidden,
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('side').hidden && $('side').dataset.current === 'chat') chat.shown(); });
$('leave').addEventListener('click', () => {
  if (!room || finished) return;
  send({ t: 'bye' });
  finished = true;
  store.drop(sessionStorage, RESUME); // coming back means knocking again
  closeScreen();
  voice.stop();
  const [title, text, go] = ENDINGS.left;
  setStatus('off', 'You left', 'door-open');
  card({ title, text, go, then: rejoin });
});
function showSide(on) { $('side').hidden = !on; $('side-toggle').classList.toggle('on', on); if (on) pickTab($('side').dataset.current); }
pickTab('chat');
showSide(innerWidth > 1100);
$('side-toggle').addEventListener('click', () => showSide($('side').hidden));

// ---------- Claude: replies, changes, files, other Claudes ----------

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); } catch { // older browsers
    const t = el('textarea', { value: text });
    document.body.append(t);
    t.select();
    document.execCommand('copy');
    t.remove();
  }
}
const withPass = () => ({ authorization: `Bearer ${store.get(sessionStorage, RESUME)}` });
async function download(f) {
  toast(`Getting ${f.name}`);
  try {
    const res = await fetch(`file/${f.id}`, { headers: withPass() });
    if (!res.ok) throw new Error((await res.json()).error);
    const url = URL.createObjectURL(await res.blob());
    const a = el('a', { href: url, download: f.name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) { toast(e.message || 'The download did not work. Try again.'); }
}
const panels = new Panels({ host: false, openLink, copy: copyText, download, badge: () => { $('files-new').hidden = !$('side').hidden && $('side').dataset.current === 'files'; } });
copyables(copyText);
$('copy-reply').addEventListener('click', () => panels.copyLast());
$('usage-chip').addEventListener('click', () => { showSide(true); pickTab('work'); panels.show('usage'); });

// A sound when a long task is done, and a notification if this page is in the background.
let bell = store.get(localStorage, 'bell') !== 'off';
function showBell() { $('bell').replaceChildren(icon(bell ? 'bell' : 'bell-off')); $('bell').title = bell ? 'Sound when Claude is done: on' : 'Sound when Claude is done: off'; $('bell').setAttribute('aria-pressed', bell); }
showBell();
$('bell').addEventListener('click', () => {
  bell = !bell;
  store.set(localStorage, 'bell', bell ? 'on' : 'off');
  showBell();
  toast(bell ? 'You hear a sound when Claude finishes a longer task.' : 'No sound when Claude is done.');
  if (bell) { chime('done'); if (window.Notification?.permission === 'default') Notification.requestPermission(); }
});
function claudeDone(m) {
  toast(`Claude is done with ${m.by === me?.name ? 'your' : `${m.by}'s`} prompt.`, { label: 'Copy the reply', run: () => panels.copyLast() });
  if (!bell) return;
  chime('done');
  if (document.hidden && window.Notification?.permission === 'granted') { try { new Notification('Claude is done', { body: m.text }); } catch { /* phones */ } }
}

// ---------- voice ----------

let voiceSocket = null;
const voice = new VoiceChat({
  send: (d) => { if (voiceSocket?.readyState === WebSocket.OPEN && voiceSocket.bufferedAmount < 40_000) voiceSocket.send(d); },
  onTalk: (n) => voiceBar.talking(n), onEnd: () => { voiceSocket?.close(); voiceSocket = null; voiceBar.draw(); },
});
const voiceBar = new VoiceBar({
  voice, ready: () => !!room && !finished,
  mine: {
    joined: () => {
      const s = voiceSocket = new WebSocket(wsUrl());
      s.binaryType = 'arraybuffer';
      s.onopen = () => s.send(JSON.stringify({ t: 'hello', kind: 'voice', key, resume: store.get(sessionStorage, RESUME) }));
      s.onmessage = (e) => { if (typeof e.data !== 'string') voice.hear(e.data); };
      s.onclose = () => { if (s === voiceSocket) { voice.stop(); toast('You left voice.'); } };
    },
    muted: (on) => voiceSocket?.send(JSON.stringify({ t: 'mute', on })),
  },
});

let shownRole = '';
let knownIdeas = 0;
function showRoom(m) {
  const before = room;
  room = m;
  me = m.you;
  invite = m.invite;
  const info = ROLE_INFO[me.role];
  setStatus('on', info.name, info.icon);
  view.term.options.disableStdin = me.role !== 'control';
  if (before && shownRole !== me.role) toast({ view: "You're watching now.", suggest: 'You can suggest prompts now.', once: 'You can send one prompt.', direct: 'You can send prompts to Claude.', control: 'You have full control. Click the terminal and type.' }[me.role]);
  if (shownRole !== me.role && me.role === 'control') view.term.focus();
  shownRole = me.role;

  panels.update(m);
  voiceBar.draw(m.voice);
  $('ideas').replaceChildren(...(m.suggestions.length ? [el('h3', { className: 'label', textContent: 'Ideas for Claude' }), ...m.suggestions.map((s) => el('div', { className: 'idea' }, el('span', {}, el('small', { textContent: s.mine ? 'Your idea' : s.name }), el('p', { textContent: s.text })),
    el('button', { type: 'button', className: `line vote${s.voted ? ' on' : ''}`, disabled: s.mine, ariaPressed: s.voted, ariaLabel: `Vote for ${s.name}'s idea`, title: s.mine ? 'Others can vote for your idea' : 'Vote for this idea', onclick: () => send({ t: 'vote', id: s.id }) }, icon('thumbs-up'), el('span', { textContent: s.votes }))))] : []));
  if (m.suggestions.filter((s) => !s.mine).length > knownIdeas && $('side').dataset.current !== 'people') toast('There is a new idea for Claude. Vote on it under People.', { label: 'Look', run: () => { showSide(true); pickTab('people'); } });
  knownIdeas = m.suggestions.filter((s) => !s.mine).length;
  $('join-command').dataset.copy = $('join-command').textContent = `/cooksesh:join ${invite || 'the invite link'}`;
  const inVoice = new Map(m.voice.map((v) => [v.id === 'host' ? 'host' : v.name, v]));
  $('people').replaceChildren(...m.people.map((p) => el('div', { className: 'person' }, el('div', { className: 'who' }, avatar(p.name, p.host),
    el('span', {}, el('b', { textContent: p.name === me.name && !p.host ? `${p.name} (you)` : p.name }), el('small', { textContent: p.status || (p.host ? 'Host' : ROLE_INFO[p.role].name) })),
    ((v) => v && el('span', { className: 'voice small', title: v.muted ? 'In voice, muted' : 'In voice', dataset: { voice: v.n, me: p.name === me.name && !p.host ? 'yes' : '' } }, icon(v.muted ? 'mic-off' : 'mic')))(inVoice.get(p.host ? 'host' : p.name)) || null))));
  $('count').textContent = m.people.length;
  showDock();
  showScreen(m.screen, before);
}

const touch = matchMedia('(pointer: coarse)').matches;
function showDock() {
  const [main, sub] = turnText(room);
  $('turn-main').textContent = main || (room.keyboard ? '' : `Watching ${host || 'the host'}`);
  $('turn-sub').textContent = sub;
  $('mine').replaceChildren(...room.queue.map((q, i) => [q, i]).filter(([q]) => q.mine).map(([q, i]) => el('div', { className: 'queued' },
    el('b', { textContent: q.sending ? 'Sending' : `#${i + 1} in line` }), el('span', { textContent: q.text }), q.sending ? null : button('Cancel', 'x', () => send({ t: 'unqueue', id: q.id })))));

  const writes = me.role === 'suggest' || (room.claude.room && (me.role === 'once' || me.role === 'direct'));
  const spent = me.role === 'once' && room.queue.some((q) => q.mine);
  $('prompt-form').hidden = !writes || spent;
  $('attach').hidden = !room.claude.room;
  $('prompt').placeholder = me.role === 'suggest' ? 'Suggest a prompt. The host decides.' : me.role === 'once' ? 'Your one prompt for Claude. Make it count.' : 'Write a prompt for Claude';
  $('prompt-go').textContent = me.role === 'suggest' ? 'Suggest' : 'Send';
  $('keys').hidden = !(touch && me.role === 'control');

  const ask = (what, label, name) => (me.asks === what ? button('Asked. Cancel', 'x', () => send({ t: 'ask', for: null }), 'line') : button(label, name, () => send({ t: 'ask', for: what }), 'line'));
  const b = [];
  if (me.role === 'control') {
    if (me.keyboard) b.push(el('small', { className: 'good', textContent: 'You have the keyboard' }), button('Let go', 'hand', () => send({ t: 'yield' }), 'line'));
    else if (room.keyboard || me.held) b.push(ask('keyboard', 'Ask for the keyboard', 'keyboard'));
    else b.push(el('small', { className: 'good', textContent: 'Click the terminal and type' }));
  } else {
    if (room.claude.room && (me.role === 'view' || me.role === 'suggest')) b.push(ask('prompt', 'Ask to prompt', 'ticket'));
    b.push(ask('keyboard', 'Ask for the keyboard', 'keyboard'));
  }
  $('dock-buttons').replaceChildren(...b);
}

// ---------- prompts ----------

let sending = null;
$('prompt-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('prompt').value.trim();
  if (!text && !shots.length) { toast('Write something first.'); return; }
  if (sending) return;
  if (shots.some((s) => !s.id)) { toast('One moment, the picture is still on its way.'); return; }
  sending = { cid: Math.random().toString(36).slice(2) + Date.now().toString(36), text, images: shots.map((s) => s.id) };
  send({ t: 'prompt', ...sending });
  setTimeout(() => { sending = null; }, 4000);
});
function promptAnswer(m) {
  if (m.ok && sending?.cid === m.cid && $('prompt').value.trim() === sending.text) {
    $('prompt').value = '';
    shots = [];
    showShots();
    grow();
    toast(me.role === 'suggest' ? 'Sent to the host.' : 'Your prompt is in.');
  }
  if (!m.ok) toast(m.note); // the text stays in the box
  sending = null;
}
// Pictures for the prompt: picked, pasted or dropped. They are made smaller first.
let shots = [];
function showShots() {
  $('pictures').hidden = !shots.length;
  $('pictures').replaceChildren(...shots.map((s) => el('span', { className: s.id ? '' : 'sending' }, el('img', { src: s.url, alt: 'Attached picture' }), el('button', { type: 'button', className: 'remove', title: 'Remove this picture', ariaLabel: 'Remove this picture', onclick: () => { shots = shots.filter((x) => x !== s); showShots(); } }, icon('x')))));
}
async function smaller(file) {
  const pic = await createImageBitmap(file);
  const scale = Math.min(1, 2000 / Math.max(pic.width, pic.height));
  if (scale === 1 && file.size < 1.5e6 && /^image\/(png|jpeg|gif|webp)$/.test(file.type)) return file;
  const c = el('canvas', { width: Math.round(pic.width * scale), height: Math.round(pic.height * scale) });
  c.getContext('2d').drawImage(pic, 0, 0, c.width, c.height);
  const png = await new Promise((r) => { c.toBlob(r, 'image/png'); });
  return png.size < 3e6 ? png : new Promise((r) => { c.toBlob(r, 'image/jpeg', 0.88); });
}
async function addShots(files) {
  for (const file of [...files].filter((f) => f.type.startsWith('image/'))) {
    if (shots.length >= 4) { toast('Up to 4 pictures fit in one prompt.'); return; }
    const s = { url: URL.createObjectURL(file) };
    shots.push(s);
    showShots();
    try {
      const res = await fetch('upload', { method: 'POST', headers: withPass(), body: await smaller(file).catch(() => { throw new Error('This browser can not read that picture.'); }) });
      const r = await res.json();
      if (!res.ok) throw new Error(r.error);
      s.id = r.id;
    } catch (e) { shots = shots.filter((x) => x !== s); toast(e.message || 'The picture did not go through. Try again.'); }
    showShots();
  }
}
$('attach').addEventListener('click', () => $('picture-file').click());
$('picture-file').addEventListener('change', (e) => { addShots(e.target.files); e.target.value = ''; });
$('prompt').addEventListener('paste', (e) => { if (e.clipboardData.files.length && !$('attach').hidden) { e.preventDefault(); addShots(e.clipboardData.files); } });
$('dock').addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
$('dock').addEventListener('drop', (e) => { e.preventDefault(); if (!$('prompt-form').hidden && !$('attach').hidden) addShots(e.dataTransfer.files); });

const grow = () => { $('prompt').style.height = 'auto'; $('prompt').style.height = `${Math.min(140, $('prompt').scrollHeight + 2)}px`; };
$('prompt').addEventListener('input', grow);
$('prompt').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !touch) { e.preventDefault(); $('prompt-form').requestSubmit(); } });

for (const [label, seq] of [['Enter', '\r'], ['Esc', '\x1b'], ['Tab', '\t'], ['Shift+Tab', '\x1b[Z'], ['\u2191', '\x1b[A'], ['\u2193', '\x1b[B'], ['\u2190', '\x1b[D'], ['\u2192', '\x1b[C'], ['Ctrl+C', '\x03']]) {
  $('keys').append(button(label, null, () => send({ t: 'i', d: seq })));
}

// ---------- the host's screen ----------

function setStage(name) {
  $('stage').dataset.view = name;
  document.querySelectorAll('[data-view][type=button]').forEach((b) => b.classList.toggle('on', b.dataset.view === name));
}
document.querySelectorAll('[data-view][type=button]').forEach((b) => b.addEventListener('click', () => setStage(b.dataset.view)));

function showScreen(on, before) {
  $('views').hidden = !on;
  if (!on) { closeScreen(); return; }
  if (screenView) return;
  $('screen-name').textContent = host ? `${host}'s screen` : 'Screen';
  if (!ScreenView.supported) { toast('This browser is too old to show the shared screen. Update it to watch.'); $('views').hidden = true; return; }
  screenView = new ScreenView($('screen'), wsUrl(), () => ({ key, resume: store.get(sessionStorage, RESUME) }));
  setStage(innerWidth > 1000 ? 'both' : 'screen');
  if (before) toast(`${host || 'The host'} is sharing their screen.`);
}
function closeScreen() {
  screenView?.close();
  screenView = null;
  $('views').hidden = true;
  setStage('terminal');
}

// ---------- start ----------

$('join').addEventListener('submit', (e) => {
  e.preventDefault();
  if (onGo) { onGo(); return; }
  store.set(localStorage, 'name', $('name').value.trim() || 'Guest');
  rejoin();
});
window.addEventListener('hashchange', () => location.reload());

$('name').value = nameFromLink || store.get(localStorage, 'name') || '';
if (!key) {
  const [title, text] = ENDINGS.badlink;
  card({ title, text });
} else if (nameFromLink || store.get(sessionStorage, RESUME)) {
  if (nameFromLink) store.set(localStorage, 'name', nameFromLink.trim().slice(0, 40));
  rejoin();
} else {
  card({ title: 'Join the sesh', text: "You'll see the terminal live.", name: true, go: 'Join' });
  $('name').focus();
}
