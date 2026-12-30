'use strict';
/* global $, el, icon, button, avatar, toast, tabs, turnText, copyables, Chat, Panels, VoiceBar, VoiceChat, clock, size_, ROLE_INFO, HostTerm, ScreenShare, Home3D, reactions, chime, morph, isDark, setAppTheme, app */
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
let lookTimer = null;
// Claude Code chats that are open in other windows. Sharing one only mirrors it.
async function showRunning() {
  if (!atHome()) { clearInterval(lookTimer); return; }
  const list = await app.running();
  const chosen = document.querySelector('input[name=running]:checked')?.value;
  redraw('running', list, () => (list.length ? [...list.map((c, i) => el('label', {}, el('input', { type: 'radio', name: 'running', value: c.pid, checked: chosen ? chosen === String(c.pid) : i === 0 }), icon('sparkles'),
    el('span', {}, el('b', { textContent: c.name || folderName(c.cwd) }), el('small', { textContent: `${folderName(c.cwd)} \u00b7 ${c.busy ? 'working right now' : 'waiting for a prompt'}` })))),
  el('small', { textContent: 'The chat goes on in its own window. CookSesh shows it to your guests, and closing CookSesh only stops the sharing.' })]
    : [el('p', { className: 'none', textContent: 'No Claude Code chat is open in another window right now. Start one, and it shows up here.' })]));
}
function syncChoices() {
  const attach = chosenMode() === 'attach';
  $('bypass-row').hidden = attach || chosenMode() === 'terminal';
  $('folder-row').hidden = $('folder-label').hidden = attach;
  $('running').hidden = !attach;
  $('start').querySelector('span').textContent = attach ? 'Share this chat' : 'Start the sesh';
  clearInterval(lookTimer);
  if (attach) { showRunning(); lookTimer = setInterval(showRunning, 3000); }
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
  if (chosenMode() === 'attach') {
    const pick = document.querySelector('input[name=running]:checked');
    if (!pick) { showError('Open a Claude Code chat in another window first.'); return; }
    startSession({ attach: Number(pick.value), mode: 'claude', name: pick.parentElement.querySelector('b').textContent });
    return;
  }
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
  } else if (running && $('side').contains(e.target) && !document.querySelector('dialog[open]')) {
    shareFiles(files.map((f) => app.droppedPath(f)).filter(Boolean));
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
  for (const k of ['sounds', 'notify', 'done', 'updates']) $(`opt-${k}`).checked = settings[k];
  const list = settings.friends || [];
  $('friends').replaceChildren(...(list.length ? [el('b', { className: 'label small', textContent: 'Trusted friends' }), el('small', { textContent: 'They join without asking, with the access they had last time.' }), ...list.map((f) => el('div', { className: 'file' }, avatar(f.name), el('span', { className: 'path' }, el('b', { textContent: f.name }), el('small', { textContent: ROLE_INFO[f.role]?.name || '' })),
    button('Remove', null, (e) => { app.save({ forget: f.key }); e.currentTarget.parentElement.remove(); }, 'line')))] : []));
  $('about').textContent = `CookSesh ${version}`;
  $('settings').showModal();
});
document.querySelectorAll('input[name=theme]').forEach((r) => r.addEventListener('change', () => app.save({ theme: r.value })));
for (const k of ['sounds', 'notify', 'done', 'updates']) $(`opt-${k}`).addEventListener('change', (e) => { prefs[k] = e.target.checked; app.save({ [k]: e.target.checked }); });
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
    showHome(options.recent ? settings : { ...settings, ...options, cwd: options.cwd || settings.cwd, mode: options.attach ? 'attach' : options.mode }, r.error, r.help);
  };
  const ready = await app.check(options);
  if (ready.error) { failed(ready); return; }
  showError('');
  $('title').textContent = options.name || folderName(options.cwd || '');
  $('kind').textContent = options.mode === 'terminal' ? 'Terminal' : 'Claude Code';
  chat.clear();
  panels.clear();
  drawn.clear();
  clearInterval(lookTimer);
  const attached = !!options.attach;
  document.body.classList.toggle('attached', attached);
  document.body.classList.toggle('no-claude', options.mode === 'terminal');
  pickTab('people');
  await morph(() => { $('home').hidden = true; $('session').hidden = false; $('new-window').hidden = false; });
  pot?.stop();
  host?.dispose();
  host = new HostTerm($('term-box'), { claude: options.mode !== 'terminal', attached, fontSize, onFont: (n) => { fontSize = n; $('reset-size').textContent = `${Math.round(n / 15 * 100)}%`; } });
  view = host.view;
  view.onPointing = (on) => $('point').classList.toggle('on', on);
  const grid = await host.open();
  const r = await app.start({ ...options, ...grid });
  if (r.admin && !options.admin) {
    $('start').disabled = false;
    if (await sure('Ask Windows for permission?', r.error, 'Continue')) return startSession({ ...options, admin: true });
    failed({ error: 'That chat was not shared.' });
    return;
  }
  if (r.error) { failed(r); return; }
  $('title').textContent = r.name;
  $('start').disabled = false;
  running = true;
  host.live = true;
  host.focus();
  host.refit(); // the window may have changed size while starting
  panels.feed(await app.feed());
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

const pickTab = tabs($('side'), (name) => { if (name === 'chat') chat.shown(); if (name === 'files') showMade(); });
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
  if (r.kind === 'claude') {
    return el('div', { className: 'ask-card' },
      el('div', { className: 'who' }, el('span', { className: 'avatar bot' }, icon('bot')), el('span', {}, el('b', { textContent: `${r.name}'s Claude` }), el('small', { textContent: 'Wants to connect to this room' }))),
      el('small', { textContent: "It can read this session's prompts, replies, changes and notes. What it asks your Claude waits for your OK." }),
      el('div', { className: 'row' }, button('Connect', 'check', () => { app.room('answer', r.id, true); pickTab('claudes'); }, 'primary'), button('Decline', null, () => app.room('answer', r.id, false), 'line')));
  }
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
    el('b', { textContent: `${s.name} suggests` }), el('blockquote', { textContent: s.text }), pictures(s.images),
    s.votes ? el('small', { className: 'votes' }, icon('thumbs-up'), `${s.votes} ${s.votes === 1 ? 'vote' : 'votes'}`) : null,
    el('div', { className: 'row' },
      button(state.claude.on ? 'Send to Claude' : 'Type it in', 'check', () => app.room('resolveSuggestion', s.id, true), 'primary'),
      button('Skip', null, () => app.room('resolveSuggestion', s.id, false), 'line')));
}
// What guests asked Claude: the one it is on now, then everyone waiting, in order.
// Pictures a guest attached, small. A click opens one in full.
function pictures(ids = []) {
  if (!ids.length) return null;
  return el('div', { className: 'pictures' }, ...ids.map((id) => {
    const img = el('img', { alt: 'Attached picture', tabIndex: 0, onclick: () => img.classList.toggle('full') });
    app.picture(id).then((src) => { if (src) img.src = src; });
    return img;
  }));
}
function promptCard(name, status, text, onRemove, images) {
  return el('div', { className: `prompt-card${onRemove ? '' : ' now'}` },
    el('div', { className: 'who' }, avatar(name), el('span', {}, el('b', { textContent: name }), el('small', { textContent: status })),
      onRemove ? el('button', { type: 'button', className: 'remove', title: `Remove ${name}'s prompt`, ariaLabel: `Remove ${name}'s prompt`, onclick: onRemove }, icon('x')) : null),
    el('blockquote', { textContent: text, tabIndex: 0 }), pictures(images));
}
function promptCards({ claude, queue }) {
  const cards = [
    ...(claude.busy && claude.text ? [promptCard(claude.by, 'Claude is on it now', claude.text)] : []),
    ...queue.map((q, i) => promptCard(q.name, q.sending ? 'Going to Claude now' : `#${i + 1} in line`, q.text, q.sending ? null : () => app.room('dropPrompt', q.id), q.images)),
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
  const trust = g.friend && el('button', { type: 'button', className: `remove star${g.friend === 'yes' ? ' on' : ''}`, title: g.friend === 'yes' ? `${g.name} joins without asking. Click to stop that.` : `Trust ${g.name}: next time they join without asking`, ariaPressed: g.friend === 'yes', ariaLabel: `Trust ${g.name}`,
    onclick: () => { app.room('trust', g.id, g.friend !== 'yes'); toast(g.friend === 'yes' ? `${g.name} has to knock again next time.` : `${g.name} joins without asking from now on.`); } }, icon('star'));
  return el('div', { className: `person${g.asks ? ' asking' : ''}${g.connected ? '' : ' away'}`, dataset: { name: g.name } },
    el('div', { className: 'who' }, avatar(g.name), el('span', {}, el('b', { textContent: g.name }), el('small', { textContent: status })), trust || null,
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
  if (s.slow && !before?.slow) toast(`${SLOW} Your invite stays the same.`);
  if (s.wait && !before?.wait && !s.tries) toast(`${s.wait.text} CookSesh keeps trying.`);

  redraw('screen-toggle', s.screen, () => (s.screen ? [icon('monitor-x'), el('span', { textContent: 'Stop screen' })] : [icon('monitor-up'), el('span', { textContent: 'Share screen' })]));
  $('screen-toggle').classList.toggle('on', s.screen);

  const roles = s.claude.room;
  panels.update(s);
  voiceBar.draw(s.voice);
  if (voice.on && !s.voice.some((v) => v.id === 'host')) voice.stop();
  redraw('voices', s.voice.map((v) => [v.n, v.name, v.muted]), () => (s.voice.length ? [el('h3', { className: 'label', textContent: 'In voice' }), el('div', { className: 'voices' }, ...s.voice.map((v) => el('span', { className: 'voice', dataset: { voice: v.n, me: v.id === 'host' ? 'yes' : '' } }, avatar(v.name, v.id === 'host'), el('span', { textContent: v.name }), v.muted ? icon('mic-off') : null,
    v.id === 'host' ? null : el('button', { type: 'button', className: 'remove', title: `Take ${v.name} out of voice`, ariaLabel: `Take ${v.name} out of voice`, onclick: () => app.room('dropVoice', v.id) }, icon('x')))))] : []));
  redraw('offers', s.offers, () => s.offers.map(offerCard));
  $('offers-count').textContent = s.offers.length;
  $('offers-count').hidden = !s.offers.length;
  redraw('preview', [s.preview, s.live], () => previewBox(s.preview, s.live));
  if (JSON.stringify(s.files) !== JSON.stringify(before?.files)) showMade();
  $('share-changes').checked = s.shareChanges;
  $('share-usage').checked = s.shareUsage;
  if (s.invite) { $('join-command').dataset.copy = $('join-command').textContent = `/cooksesh:join ${s.invite.id} ${s.invite.pass}`; }
  redraw('waiting', [s.requests, s.suggestions, s.claude.on, s.defaultRole], () => [...s.requests.map(requestCard), ...s.suggestions.map(suggestionCard)]);
  redraw('prompts', [s.queue, s.claude.busy, s.claude.by, s.claude.text], () => promptCards(s));
  redraw('people', [s.guests, s.keyboard, roles], () => s.guests.map(personRow));
  $('nobody').hidden = s.guests.length + s.requests.length > 0;
  $('nobody-text').textContent = s.locked ? 'The room is locked. Unlock it to let people in.'
    : s.wait ? `${s.wait.text} CookSesh keeps trying, and your invite stays the same.`
      : { on: "Send your invite and they'll show up here.", starting: s.slow ? `${SLOW} Leave CookSesh open. You can already send your invite.` : 'Going live. You can already send your invite.', off: 'Sharing is off. Start sharing, then send your invite.', error: "You aren't live yet. Click Try again." }[s.live];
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
        : { off: "You aren't sharing right now. Anyone who opens this waits until you start.", starting: s.slow ? `You can send this now. ${SLOW} Whoever opens it gets in as soon as it is ready.` : s.wait ? 'You can send this now. Anyone who opens it waits until you go live.' : 'You can send this now. Anyone who opens it waits until you go live, usually under 30 seconds.', error: "You aren't live yet. Click Try again first." }[s.live] || '';
  }
});
$('default-role').addEventListener('change', (e) => app.save({ defaultRole: e.target.value }));
$('ask-first').addEventListener('change', (e) => app.save({ askFirst: e.target.checked }));
$('locked').addEventListener('change', (e) => app.room('setLocked', e.target.checked));

// ---------- Claude: replies, changes, files, other Claudes ----------

const SLOW = 'Cloudflare is slow to switch on new links right now. It can take several minutes.';
const panels = new Panels({
  host: true, openLink: (u) => app.openLink(u), copy: (t) => app.copy(t), room: (...a) => app.room(...a), removeFile: (id) => app.room('removeFile', id),
  review: (n) => { const more = n > Number($('review-count').textContent || 0); $('review-count').textContent = n; $('review-count').hidden = !n; if (more && $('side').dataset.current !== 'claudes' && !document.body.classList.contains('focused')) pickTab('claudes'); },
});
copyables((t) => app.copy(t));
app.onFeed((m) => { panels.feed(m); if (m.changes && $('side').dataset.current === 'files') showMade(); });
app.onDone((m) => { if (prefs.sounds) chime('done'); if (!document.hasFocus() || m.by !== prefs.name) toast(`Claude is done with ${m.by}'s prompt.`, { label: 'Copy the reply', run: () => panels.copyLast() }); });
$('copy-reply').addEventListener('click', () => { panels.copyLast(); host.focus(); });
$('share-changes').addEventListener('change', (e) => app.save({ shareChanges: e.target.checked }));
$('share-usage').addEventListener('change', (e) => app.save({ shareUsage: e.target.checked }));
$('usage-chip').addEventListener('click', () => { pickTab('work'); panels.show('usage'); });
$('note-form').addEventListener('submit', (e) => { e.preventDefault(); const box = e.target.querySelector('input'); if (box.value.trim()) app.room('hostNote', box.value); box.value = ''; });

// A question in the app's own style. Resolves to true or false.
function sure(title, text, yes) {
  $('confirm-title').textContent = title;
  $('confirm-text').textContent = text;
  $('confirm-yes').querySelector('span').textContent = yes;
  return new Promise((resolve) => {
    let ok = false;
    $('confirm-yes').onclick = () => { ok = true; $('confirm').close(); };
    $('confirm').addEventListener('close', () => resolve(ok), { once: true });
    $('confirm').showModal();
  });
}
async function shareFiles(paths) {
  if (paths) {
    const risky = await app.secretOnes(paths);
    if (risky.length && !await sure('This may hold passwords', `${risky.join(', ')} usually contains passwords or keys. Everyone in the room could download it.`, 'Share it anyway')) return;
  }
  const r = await app.shareFiles(paths);
  if (r?.error) toast(r.error); else if (r?.added) toast(r.added === 1 ? 'Your guests can download it now.' : `Your guests can download these ${r.added} files now.`);
}
$('add-files').addEventListener('click', () => shareFiles());
async function showMade() {
  const list = await app.made() || [];
  redraw('made', list, () => (list.length ? [el('h3', { className: 'label', textContent: 'Claude made or changed these' }), ...list.map((f) => el('div', { className: 'file' }, icon(f.secret ? 'triangle-alert' : 'file'), el('span', { className: 'path', title: f.path }, el('b', { textContent: f.name.split('/').at(-1) }), el('small', { textContent: f.name.includes('/') ? f.name.split('/').slice(0, -1).join('/') : clock(f.at) })),
    button('Add', 'plus', () => shareFiles([f.path]), 'line')))] : []));
}
function offerCard(o) {
  const file = o.kind === 'file';
  return el('div', { className: 'ask-card' }, el('b', { textContent: file ? `Claude suggests sharing ${o.name}` : `Claude suggests a live preview of port ${o.port}` }),
    el('small', { textContent: file ? [o.why, size_(o.size)].filter(Boolean).join(' \u00b7 ') : 'Your guests could open that page in their browser.' }),
    o.secret ? el('small', { className: 'bad', textContent: 'Careful: a file like this usually holds passwords or keys.' }) : null,
    el('div', { className: 'row' }, button(file ? 'Share it' : 'Start it', 'check', () => app.room('resolveOffer', o.id, true), 'primary'), button('No', null, () => app.room('resolveOffer', o.id, false), 'line')));
}
function previewBox(p, live) {
  const title = el('h3', { className: 'label', textContent: 'Live preview' });
  if (p) {
    return [title, el('small', { className: p.live === 'error' ? 'bad' : '', textContent: { starting: `Opening port ${p.port} for your guests`, on: `Your guests can open port ${p.port}. They find the button in their Files tab.`, error: p.error }[p.live] }),
      el('div', { className: 'row' }, p.live === 'on' ? button('See it as a guest', 'external-link', () => app.openLink(p.url), 'line') : null, p.live === 'error' ? button('Try again', 'refresh-cw', () => app.preview(p.port), 'line') : null, button('Stop', 'square', () => app.preview(null), 'line'))];
  }
  const port = el('input', { type: 'text', inputMode: 'numeric', maxLength: 5, placeholder: '3000', ariaLabel: 'Port of the page', onfocus: () => app.ports().then((list) => { ports.replaceChildren(...(list || []).map((n) => button(String(n), null, () => { port.value = n; }, 'line'))); }) });
  const ports = el('div', { className: 'row ports' });
  const go = () => { const n = Number(port.value.replace(/\D/g, '')); if (!n) { port.focus(); return; } if (live !== 'on') { toast('Start sharing first, then open a preview.'); return; } app.preview(n); };
  port.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  return [title, el('small', { textContent: 'Let guests open a page that runs on this computer, such as the site you are building. Only that one port, and only for them.' }), el('div', { className: 'row' }, port, button('Start', 'play', go, 'line')), ports];
}
async function saveRecap(forGuests) {
  const r = await app.saveRecap(forGuests);
  if (r?.error) toast(`Could not save: ${r.error}`);
  else if (r?.file) toast(forGuests ? 'Your guests can download the recap now.' : 'Recap saved.', { label: 'Show the file', run: () => app.showFile(r.file) });
}
$('recap').addEventListener('click', () => saveRecap(false));
$('recap-share').addEventListener('click', () => saveRecap(true));
$('ended-recap').addEventListener('click', () => saveRecap(false));

// ---------- voice ----------

const voice = new VoiceChat({ send: (d) => app.voicePiece(d), onTalk: (n) => voiceBar.talking(n), onEnd: () => { app.room('hostVoice', false); voiceBar.draw(); } });
const voiceBar = new VoiceBar({
  voice, mine: { joined: () => app.room('hostVoice', true), muted: (on) => app.room('hostMute', on) },
  ready: () => { if (state?.live !== 'on') { toast('Start sharing first, then join voice.'); return false; } app.mic(); return true; },
});
app.onVoice((packet) => voice.hear(packet));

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
  if (state?.attached) {
    $('leave-title').textContent = 'Stop sharing this chat?';
    $('leave-text').textContent = `The chat goes on in its own window.${inside ? ` Your ${inside === 1 ? 'guest' : `${inside} guests`} will be disconnected.` : ''} In the tray, the sharing keeps running.`;
    $('leave').showModal();
    return;
  }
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
  voice.stop();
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
  document.body.classList.toggle('mac', app.mac);
  $('attach-choice').hidden = !app.windows;
  if (info.autoStart) startSession(info.autoStart.attach ? { mode: 'claude', name: 'Claude Code', ...info.autoStart } : info.autoStart);
  else showHome(info.settings);
})();
