'use strict';
/* global $, el, icon, button, avatar, toast, tabs, turnText, Chat, ROLE_INFO, HostTerm, ScreenShare, Home3D, reactions, chime, morph, isDark, setAppTheme, app */
let host = null; // the terminal
let view = null;
let running = false;
let fontSize = 15;
let state = null;
let prefs = {}; // the saved settings
let pot = null; // the 3D pot on the start screen

document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
document.querySelectorAll('dialog').forEach((d) => d.addEventListener('click', (e) => { if (e.target === d && d.id !== 'ended') d.close(); }));
$('ended').addEventListener('cancel', (e) => e.preventDefault());

// ---------- start screen ----------

const chosenMode = () => document.querySelector('input[name=mode]:checked')?.value || 'claude';
const atHome = () => !$('home').hidden;
let dragging = false;
function syncChoices() {
  $('bypass-row').hidden = chosenMode() === 'terminal';
  // More heat under the pot when Claude is let loose, and while a folder hovers.
  pot?.heat(dragging ? 1 : chosenMode() !== 'terminal' && $('bypass').checked ? 0.5 : 0);
}

function startPot(drops) {
  if (!pot && !document.body.classList.contains('no3d')) {
    try {
      pot = Home3D.create($('pot'), { calm: matchMedia('(prefers-reduced-motion: reduce)').matches });
      $('pot').addEventListener('lost3d', () => document.body.classList.add('no3d'));
    } catch { document.body.classList.add('no3d'); } // no 3D on this computer: the flat pot shows instead
  }
  if (drops) pot?.land(); // only when the screen opens, not when it just shows a message
  pot?.start();
}

function showHome(settings, error, help) {
  prefs = settings;
  const show = () => {
    $('home').hidden = false;
    $('session').hidden = true;
    $('new-window').hidden = true;
    document.body.classList.remove('focused', 'away');
    syncBar();
    $('away').hidden = true;
  };
  const arriving = $('home').hidden;
  if ($('session').hidden) show(); else morph(show);
  document.querySelector(`input[name=mode][value="${settings.mode}"]`).checked = true;
  $('folder').value = settings.cwd;
  $('bypass').checked = settings.bypass;
  $('my-name').value = settings.name;
  $('folders').replaceChildren(...[...new Set(settings.recents.filter((r) => !r.missing).map((r) => r.cwd))].map((value) => el('option', { value })));
  showRecents(settings.recents);
  showError(error, help);
  startPot(arriving);
  syncChoices();
}
function showError(text, help) {
  $('start-error-text').textContent = text || '';
  $('start-error').hidden = !text;
  $('start-help').hidden = !help;
  $('start-help').onclick = help ? () => app.openLink(help) : null;
}

function ago(t) {
  const m = Math.round((Date.now() - t) / 60_000);
  if (m < 1) return 'Just now';
  if (m < 60) return `${m} min ago`;
  if (m < 60 * 24) return `${Math.round(m / 60)} h ago`;
  return new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
}
const folderName = (p) => p.split(/[\\/]/).filter(Boolean).pop() || p;

function showRecents(list) {
  $('recents').replaceChildren(...(list.length ? list.map((r, i) => {
    const what = r.mode === 'terminal' ? 'Terminal' : r.sessionId ? 'Claude chat' : r.mode === 'claude-resume' ? 'Claude (resume)' : 'New Claude chat';
    const note = r.missing ? 'Folder not found' : r.open ? 'Open in another window' : `${what}${r.bypass ? ', bypass on' : ''} \u00b7 ${ago(r.at)}`;
    const row = el('div', { className: 'recent' },
      el('button', { type: 'button', className: 'recent-open', title: r.cwd, disabled: r.missing || r.open, onclick: () => startSession({ recent: r.id, mode: r.mode, name: folderName(r.cwd) }) },
        icon(r.mode === 'terminal' ? 'square-terminal' : 'sparkles'),
        el('span', {}, el('b', { textContent: r.title || folderName(r.cwd) }), el('small', { textContent: r.title ? `${folderName(r.cwd)} \u00b7 ${note}` : note }))),
      el('button', { type: 'button', className: 'forget', title: 'Remove from this list', ariaLabel: 'Remove from this list', onclick: async () => { app.forget(r.id); showRecents((await app.init()).settings.recents); } }, icon('x')));
    row.style.setProperty('--i', i);
    return row;
  }) : [el('p', { className: 'none', textContent: 'Sessions you start show up here, ready to reopen with one click.' })]));
}

function setFolder(dir) {
  $('folder').value = dir;
  showError('');
  pot?.toss(folderName(dir));
}
document.querySelectorAll('input[name=mode]').forEach((r) => r.addEventListener('change', syncChoices));
$('bypass').addEventListener('change', syncChoices);
$('browse').addEventListener('click', async () => {
  const dir = await app.pickFolder($('folder').value);
  if (dir) setFolder(dir);
});
$('start-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const cwd = $('folder').value.trim();
  if (!cwd) { showError('Choose a project folder first.'); $('folder').focus(); return; }
  startSession({ mode: chosenMode(), cwd, bypass: chosenMode() !== 'terminal' && $('bypass').checked });
});
$('new-window').addEventListener('click', () => app.newWindow());

// A folder dropped anywhere on the start screen goes into the pot; a file
// dropped on a running terminal types its path, as a command prompt does.
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
let dragCount = 0;
function dragOver(on) {
  dragging = on && atHome();
  if (!on) dragCount = 0;
  document.body.classList.toggle('dropping', dragging);
  syncChoices();
}
addEventListener('dragenter', (e) => { if (hasFiles(e)) { e.preventDefault(); dragCount++; dragOver(true); } });
addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = atHome() || (running && host.live) ? 'copy' : 'none'; } });
addEventListener('dragleave', () => { if (--dragCount <= 0) dragOver(false); });
addEventListener('drop', async (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragOver(false);
  const files = [...e.dataTransfer.files];
  if (atHome()) {
    const dir = files[0] && await app.droppedFolder(files[0]);
    if (dir) setFolder(dir); else showError("That didn't look like a folder. Drop a folder, or a file inside one.");
  } else if (running && host.live && !document.querySelector('dialog[open]')) {
    const paths = files.map((f) => app.droppedPath(f)).filter(Boolean);
    if (paths.length) { app.input(`${paths.map((p) => (/\s/.test(p) ? `"${p}"` : p)).join(' ')} `); host.focus(); }
  }
});

// ---------- settings ----------

$('settings-open').addEventListener('click', async () => {
  const { settings, version } = await app.init();
  prefs = settings;
  $('my-name').value = settings.name;
  document.querySelector(`input[name=theme][value=${settings.theme}]`).checked = true;
  for (const k of ['sounds', 'notify', 'updates']) $(`opt-${k}`).checked = settings[k];
  $('about').textContent = `CookSesh ${version}`;
  $('settings').showModal();
});
document.querySelectorAll('input[name=theme]').forEach((r) => r.addEventListener('change', () => app.save({ theme: r.value })));
for (const k of ['sounds', 'notify', 'updates']) $(`opt-${k}`).addEventListener('change', (e) => { prefs[k] = e.target.checked; app.save({ [k]: e.target.checked }); });
$('theme').addEventListener('click', () => app.save({ theme: isDark() ? 'light' : 'dark' }));
$('settings-form').addEventListener('submit', () => app.save({ name: $('my-name').value }));

function showUpdate(u) {
  $('update').hidden = !u;
  if (!u) return;
  $('update').title = `CookSesh ${u.version} is out. Click to see what's new.`;
  $('update').onclick = () => app.openLink(u.url);
}
app.onUpdate(showUpdate);

// ---------- session ----------

async function startSession(options) {
  if (running || $('start').disabled) return;
  $('start').disabled = true;
  const failed = async (r) => {
    $('start').disabled = false;
    const { settings } = await app.init();
    showHome(options.recent ? settings : { ...settings, ...options }, r.error, r.help);
  };
  const ready = await app.check(options);
  if (ready.error) { failed(ready); return; }
  showError('');
  $('title').textContent = options.name || folderName(options.cwd || '');
  $('kind').textContent = options.mode === 'terminal' ? 'Terminal' : 'Claude Code';
  chat.clear();
  pickTab('people');
  await morph(() => { $('home').hidden = true; $('session').hidden = false; $('new-window').hidden = false; });
  pot?.stop();
  host?.dispose();
  host = new HostTerm($('term-box'), { claude: options.mode !== 'terminal', fontSize, onFont: (n) => { fontSize = n; $('reset-size').textContent = `${Math.round(n / 15 * 100)}%`; } });
  view = host.view;
  view.onPointing = (on) => $('point').classList.toggle('on', on);
  const grid = await host.open();
  const r = await app.start({ ...options, ...grid });
  if (r.error) { failed(r); return; }
  $('start').disabled = false;
  running = true;
  host.live = true;
  host.focus();
  host.refit(); // the window may have changed size while starting
}

app.onTerm((m) => host?.handle(m));
app.onPing((m) => host?.point(m));
app.onReact((m) => host?.react(m));
for (const [id, change] of [['smaller', (n) => n - 1], ['bigger', (n) => n + 1], ['reset-size', () => 15]]) {
  $(id).addEventListener('click', () => { host.setFont(change(fontSize)); host.focus(); });
}
$('find').addEventListener('click', () => host.find());
$('point').addEventListener('click', () => { view.setPointing(!view.pointing); if (view.pointing) toast('Click the spot you mean. Everyone will see it.'); });
reactions($('react'), (e) => { app.room('hostReact', e); host.focus(); });
$('save-text').addEventListener('click', async () => {
  const r = await app.saveTranscript();
  if (r?.error) toast(`Could not save: ${r.error}`);
  else if (r?.file) toast('Saved.', { label: 'Show the file', run: () => app.showFile(r.file) });
});

// ---------- the terminal in a window of its own ----------

$('detach').addEventListener('click', () => app.detach());
$('show-detached').addEventListener('click', () => app.detach());
$('dock').addEventListener('click', () => app.dock());
app.onDetached(async (away) => {
  document.body.classList.toggle('away', away);
  $('away').hidden = !away;
  host.live = !away;
  if (away) return;
  await app.attach(host.grid());
  host.refit();
  host.focus();
});

$('focus').addEventListener('click', () => {
  const on = document.body.classList.toggle('focused');
  syncBar();
  $('focus').replaceChildren(icon(on ? 'minimize' : 'maximize'));
  view.term.focus();
});

// ---------- people ----------

const pickTab = tabs($('side'), (name) => { if (name === 'chat') chat.shown(); });
const chat = new Chat({
  list: $('chat-list'), form: $('chat-form'), badge: $('unread'), isMine: (m) => m.from === 'host', openLink: (u) => app.openLink(u),
  send: (text) => app.room('hostChat', text), visible: () => $('side').dataset.current === 'chat' && !document.body.classList.contains('focused'),
});
app.onChat((list) => { if (chat.add(list) && prefs.sounds && !document.hasFocus()) chime('chat'); });
app.onNote((text) => { toast(text); if (prefs.sounds) chime('ask'); });

const rolesHere = () => Object.keys(ROLE_INFO).filter((r) => state?.claude.room || (r !== 'once' && r !== 'direct'));
function roleSelect(current, onchange, label) {
  const s = el('select', { ariaLabel: label, onchange: (e) => onchange(e.target.value) },
    ...rolesHere().map((r) => el('option', { value: r, textContent: ROLE_INFO[r].name })));
  s.value = current;
  return s;
}

const picked = new Map(); // role chosen on a join request, before letting them in
function requestCard(r) {
  const role = picked.get(r.id) || state.defaultRole;
  const hint = el('small', { textContent: ROLE_INFO[role].text });
  return el('div', { className: 'ask-card' },
    el('div', { className: 'who' }, avatar(r.name), el('span', {}, el('b', { textContent: r.name }), el('small', { textContent: 'Wants to join' }))),
    roleSelect(role, (v) => { picked.set(r.id, v); hint.textContent = ROLE_INFO[v].text; }, `Access for ${r.name}`), hint,
    el('div', { className: 'row' },
      button('Let in', 'check', () => { app.room('answer', r.id, true, picked.get(r.id) || state.defaultRole); picked.delete(r.id); }, 'primary'),
      button('Decline', null, () => { app.room('answer', r.id, false); picked.delete(r.id); }, 'line')));
}
function suggestionCard(s) {
  return el('div', { className: 'ask-card' },
    el('b', { textContent: `${s.name} suggests` }), el('blockquote', { textContent: s.text }),
    el('div', { className: 'row' },
      button(state.claude.on ? 'Send to Claude' : 'Type it in', 'check', () => app.room('resolveSuggestion', s.id, true), 'primary'),
      button('Skip', null, () => app.room('resolveSuggestion', s.id, false), 'line')));
}
// What guests asked Claude: the one it is on now, then everyone waiting, in order.
function promptCard(name, status, text, onRemove) {
  return el('div', { className: `prompt-card${onRemove ? '' : ' now'}` },
    el('div', { className: 'who' }, avatar(name), el('span', {}, el('b', { textContent: name }), el('small', { textContent: status })),
      onRemove ? el('button', { type: 'button', className: 'remove', title: `Remove ${name}'s prompt`, ariaLabel: `Remove ${name}'s prompt`, onclick: onRemove }, icon('x')) : null),
    el('blockquote', { textContent: text, tabIndex: 0 }));
}
function promptCards({ claude, queue }) {
  const cards = [
    ...(claude.busy && claude.text ? [promptCard(claude.by, 'Claude is on it now', claude.text)] : []),
    ...queue.map((q, i) => promptCard(q.name, q.sending ? 'Going to Claude now' : `#${i + 1} in line`, q.text, q.sending ? null : () => app.room('dropPrompt', q.id))),
  ];
  return cards.length ? [el('h3', { className: 'label', textContent: 'Prompts from guests' }), ...cards] : [];
}
function personRow(g) {
  const actions = [];
  if (g.asks === 'prompt') {
    actions.push(button('Give 1 prompt', 'ticket', () => app.room('setRole', g.id, 'once'), 'soft'), button('Not now', null, () => app.room('denyAsk', g.id), 'line'));
  } else if (g.asks === 'keyboard') {
    actions.push(button('Give keyboard', 'keyboard', () => app.room('giveKeyboard', g.id), 'soft'), button('Not now', null, () => app.room('denyAsk', g.id), 'line'));
  } else if (state.keyboard === g.id) {
    actions.push(button('Take keyboard back', 'keyboard', () => app.room('takeKeyboard'), 'soft'));
  } else if (g.role === 'control' && state.keyboard) {
    actions.push(button('Give keyboard', 'keyboard', () => app.room('giveKeyboard', g.id), 'line'));
  }
  const status = g.asks === 'prompt' ? 'Asks to send a prompt' : g.asks === 'keyboard' ? 'Asks for the keyboard' : g.status || ROLE_INFO[g.role].text.split('.')[0];
  return el('div', { className: `person${g.asks ? ' asking' : ''}${g.connected ? '' : ' away'}`, dataset: { name: g.name } },
    el('div', { className: 'who' }, avatar(g.name), el('span', {}, el('b', { textContent: g.name }), el('small', { textContent: status })),
      el('button', { type: 'button', className: 'remove', title: `Remove ${g.name}`, ariaLabel: `Remove ${g.name}`, onclick: () => app.room('removeGuest', g.id) }, icon('log-out'))),
    roleSelect(g.role, (v) => app.room('setRole', g.id, v), `Access for ${g.name}`),
    actions.length ? el('div', { className: 'row' }, ...actions) : null);
}

// Rebuilding a list would close an open dropdown, so only touch what changed.
const drawn = new Map();
// Windows draws minimize, maximize and close over the right end of the top
// bar. They get the bar's own colours, whatever is showing there right now.
function syncBar() {
  const mix = (a, b, t) => `#${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('')}`;
  let [color, symbol] = document.body.classList.contains('focused') ? ['#212226', '#e7e7e9'] : isDark() ? ['#1f2024', '#f1f0ec'] : ['#ffffff', '#22231f'];
  if (document.querySelector('dialog[open]')) [color, symbol] = [mix(color, '#0c0c0e', 0.6), mix(symbol, '#0c0c0e', 0.6)]; // the shade behind a dialog covers the bar too
  app.bar({ color, symbol });
}
app.onTheme((theme) => setAppTheme(theme));
addEventListener('themechange', syncBar);
document.querySelectorAll('dialog').forEach((d) => new MutationObserver(syncBar).observe(d, { attributes: true, attributeFilter: ['open'] }));
syncBar();

let countdown = null;
function redraw(id, data, build) {
  const key = JSON.stringify(data);
  if (drawn.get(id) === key) return;
  drawn.set(id, key);
  $(id).replaceChildren(...build());
}

app.onState((s) => {
  const before = state;
  state = s;
  // While the link service makes us wait, the pill counts down to the next try.
  clearInterval(countdown);
  const pill = () => {
    const secs = s.wait ? Math.max(1, Math.ceil((s.wait.until - Date.now()) / 1000)) : 0;
    const label = s.wait ? ['hourglass', `Next try in ${secs > 90 ? `${Math.ceil(secs / 60)} min` : `${secs} s`}`]
      : { off: ['lock-keyhole', 'Private'], starting: ['radio', 'Going live'], on: ['radio', 'Live'], error: ['triangle-alert', 'Not live'] }[s.live];
    redraw('live', label, () => [icon(label[0]), label[1]]);
  };
  pill();
  if (s.wait) countdown = setInterval(pill, 1000);
  $('live').className = `pill ${s.live}`;
  redraw('share-toggle', s.live, () => ({
    off: [icon('play'), el('span', { textContent: 'Start sharing' })], error: [icon('refresh-cw'), el('span', { textContent: 'Try again' })],
    starting: [icon('x'), el('span', { textContent: 'Cancel' })], on: [icon('square'), el('span', { textContent: 'Stop sharing' })],
  }[s.live]));
  if (s.live === 'error' && before?.live !== 'error') toast(s.error);
  if (s.live === 'on' && before?.live === 'starting') toast("You're live. Your link works now.");
  if (s.wait && !before?.wait && !s.tries) toast(`${s.wait.text} CookSesh keeps trying.`);

  redraw('screen-toggle', s.screen, () => (s.screen ? [icon('monitor-x'), el('span', { textContent: 'Stop screen' })] : [icon('monitor-up'), el('span', { textContent: 'Share screen' })]));
  $('screen-toggle').classList.toggle('on', s.screen);

  const roles = s.claude.room;
  redraw('waiting', [s.requests, s.suggestions, s.claude.on, s.defaultRole], () => [...s.requests.map(requestCard), ...s.suggestions.map(suggestionCard)]);
  redraw('prompts', [s.queue, s.claude.busy, s.claude.by, s.claude.text], () => promptCards(s));
  redraw('people', [s.guests, s.keyboard, roles], () => s.guests.map(personRow));
  $('nobody').hidden = s.guests.length + s.requests.length > 0;
  $('nobody-text').textContent = s.locked ? 'The room is locked. Unlock it to let people in.'
    : s.wait ? `${s.wait.text} CookSesh keeps trying, and your invite stays the same.`
      : { on: "Send your invite and they'll show up here.", starting: 'Going live. You can already send your invite.', off: 'Sharing is off. Start sharing, then send your invite.', error: "You aren't live yet. Click Try again." }[s.live];
  $('count').textContent = 1 + s.guests.filter((g) => g.connected).length;
  redraw('default-role', [roles], () => rolesHere().map((r) => el('option', { value: r, textContent: ROLE_INFO[r].name })));
  $('default-role').value = s.defaultRole;
  $('ask-first').checked = s.askFirst;
  $('locked').checked = s.locked;
  $('lock-pill').hidden = !s.locked;
  if (s.requests.length > (before?.requests.length || 0)) {
    pickTab('people');
    if (prefs.sounds) chime('knock');
    if (document.body.classList.contains('focused') || document.body.classList.contains('away')) toast(`${s.requests.at(-1).name} wants to join.`);
  }

  const [main, sub] = turnText(s);
  $('turns').hidden = !s.guests.length && !s.queue.length;
  $('turn-main').textContent = main;
  const holder = s.guests.find((g) => g.id === s.keyboard);
  const next = !s.paused && s.queue[0] && !s.queue[0].sending ? s.queue[0] : null;
  const nextText = next && `Up next${s.queue.length > 1 ? ` (1 of ${s.queue.length})` : ''}, ${next.name}: ${next.text.replace(/\s+/g, ' ')}`;
  $('turn-sub').title = next ? next.text : '';
  $('turn-sub').textContent = nextText || sub || (holder ? `${holder.name} has the keyboard. You can always type.` : '');
  redraw('turn-buttons', [s.paused, s.queue.map((q) => [q.id, q.name, q.sending]), s.claude.busy], () => [
    ...(s.queue.length && !s.queue[0].sending ? [button(`Drop ${s.queue[0].name}'s prompt`, 'x', () => app.room('dropPrompt', s.queue[0].id))] : []),
    ...(s.queue.length && s.claude.busy ? [button('Send next now', 'arrow-right', () => app.room('nextTurn'))] : []),
    button(s.paused ? 'Resume guests' : 'Pause guests', s.paused ? 'play' : 'pause', () => app.room('setPaused', !s.paused)),
  ]);

  if (s.invite) {
    $('link').value = s.invite.url;
    $('room-id').textContent = s.invite.id;
    $('room-pass').textContent = s.invite.pass;
    $('site').textContent = siteName();
    if ($('qr').src !== s.invite.qr) $('qr').src = s.invite.qr || '';
    $('invite-note').hidden = s.live === 'on' && !s.invite.backup && !s.locked;
    $('invite-note').textContent = s.invite.backup ? "The short link isn't reachable right now, so this is a longer backup link. Room ID and password won't work until it's back."
      : s.locked && s.live === 'on' ? 'The room is locked, so nobody new can join with this until you unlock it.'
        : { off: "You aren't sharing right now. Anyone who opens this waits until you start.", starting: s.wait ? 'You can send this now. Anyone who opens it waits until you go live.' : 'You can send this now. Anyone who opens it waits until you go live, usually under 30 seconds.', error: "You aren't live yet. Click Try again first." }[s.live] || '';
  }
});
$('default-role').addEventListener('change', (e) => app.save({ defaultRole: e.target.value }));
$('ask-first').addEventListener('change', (e) => app.save({ askFirst: e.target.checked }));
$('locked').addEventListener('change', (e) => app.room('setLocked', e.target.checked));

// ---------- inviting ----------

let site = 'https://cooksesh.netlify.app';
const siteName = () => new URL(site).host;
const flash = (b, text) => { const s = b.querySelector('span'); const old = s.dataset.old ||= s.textContent; s.textContent = text; clearTimeout(b.timer); b.timer = setTimeout(() => { s.textContent = old; }, 1800); };
const codes = () => `Room ID: ${state.invite.id}\nPassword: ${state.invite.pass}`;
$('invite-open').addEventListener('click', () => $('invite').showModal());
$('copy-link').addEventListener('click', () => { app.copy($('link').value); flash($('copy-link'), 'Copied'); });
$('copy-invite').addEventListener('click', () => { if (state?.invite) { app.copy(state.invite.url); flash($('copy-invite'), 'Copied'); } });
$('copy-codes').addEventListener('click', () => { app.copy(`Join my CookSesh at ${siteName()}\n${codes()}`); flash($('copy-codes'), 'Copied'); });
$('copy-all').addEventListener('click', () => {
  app.copy(state.invite.backup ? `Join my CookSesh: ${state.invite.url}` : `Join my CookSesh: ${state.invite.url}\n\nOr go to ${siteName()} and enter\n${codes()}`);
  flash($('copy-all'), 'Copied');
});
$('link').addEventListener('focus', () => $('link').select());
$('new-link').addEventListener('click', async () => {
  $('new-link').disabled = true;
  await app.newLink();
  $('new-link').disabled = false;
  $('new-link-note').textContent = 'New link ready. The old one no longer works.';
});
$('share-toggle').addEventListener('click', () => app.share(['off', 'error'].includes(state?.live)));
// The pass leans toward the pointer, like a card held in the hand.
const pass = $('pass');
pass.parentElement.addEventListener('pointermove', (e) => {
  const r = pass.getBoundingClientRect();
  const [x, y] = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  pass.style.setProperty('--ry', `${(x - 0.5) * 14}deg`);
  pass.style.setProperty('--rx', `${(0.5 - y) * 12}deg`);
  pass.style.setProperty('--shine', `${x * 100}%`);
});
pass.parentElement.addEventListener('pointerleave', () => { for (const k of ['--rx', '--ry']) pass.style.setProperty(k, '0deg'); });

// ---------- sharing the screen ----------

const screen_ = new ScreenShare(() => {});
app.onScreenKey(() => screen_.key());
app.onScreenOff(() => screen_.stop());
$('screen-toggle').addEventListener('click', async () => {
  if (state?.screen) { screen_.stop(); return; }
  if (state?.live !== 'on') { toast('Start sharing first, then share your screen.'); return; }
  $('sources').replaceChildren(el('p', { textContent: 'Looking for screens and windows' }));
  $('picker').showModal();
  const list = await app.screens();
  $('sources').replaceChildren(...list.map((s) => el('button', { type: 'button', className: 'source', onclick: async () => {
    $('picker').close();
    try { await screen_.start(s.id); } catch (e) { toast(e.message || 'Could not share that. Pick another one.'); }
  } }, el('img', { src: s.image, alt: '' }), el('span', {}, icon(s.screen ? 'monitor' : 'app-window'), el('span', { textContent: s.name })))));
});

// ---------- closing the window while a session runs ----------

app.onClosing(() => {
  if (prefs.sounds) chime('leave');
  if ($('leave').open) return;
  const inside = state?.guests?.filter((g) => g.connected).length || 0;
  $('leave-title').textContent = `Close ${$('title').textContent}?`;
  $('leave-text').textContent = `Closing stops the terminal${inside ? ` and disconnects ${inside === 1 ? 'your guest' : `your ${inside} guests`}` : ''}. In the tray, everything keeps running${state?.live === 'on' ? ' and your invite keeps working' : ''}.`;
  $('leave').showModal();
});
$('leave-tray').addEventListener('click', () => { $('leave').close(); app.leave('tray'); });
$('leave-close').addEventListener('click', () => app.leave('close'));

// ---------- the end ----------

app.onExited(() => {
  running = false;
  host.live = false;
  screen_.stop();
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  $('ended').showModal();
});
$('again').addEventListener('click', async () => {
  $('ended').close();
  await app.newSession();
  state = null;
  drawn.clear();
  showHome((await app.init()).settings);
});

(async () => {
  const info = await app.init();
  prefs = info.settings;
  fontSize = info.settings.fontSize;
  site = info.site || site;
  $('join-site').textContent = siteName();
  $('join-site').addEventListener('click', () => app.openLink(site));
  $('version').textContent = ` \u00b7 Version ${info.version}`;
  showUpdate(info.update);
  if (info.autoStart) startSession(info.autoStart);
  else showHome(info.settings);
})();
