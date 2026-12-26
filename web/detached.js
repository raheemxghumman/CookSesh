'use strict';
// The terminal on its own. Everything else stays in the app window, except
// people knocking, so nobody is left waiting while you work here.
/* global $, el, button, toast, HostTerm, app, setAppTheme */
let term = null;
$('win-title').textContent = new URLSearchParams(location.search).get('title') || 'Terminal';
$('dock').addEventListener('click', () => app.dock());
$('pin').addEventListener('click', () => {
  const on = $('pin').classList.toggle('on');
  $('pin').setAttribute('aria-pressed', on);
  app.pin(on);
  term?.focus();
});
app.onTheme((theme) => setAppTheme(theme));
app.bar({ color: '#212226', symbol: '#e7e7e9' }); // the terminal's bar is dark in both looks
app.onTerm((m) => term?.handle(m));
app.onNote((text) => toast(text));
app.onDone((m) => toast(`Claude is done with ${m.by}'s prompt.`));
app.onPing((m) => term?.point(m));
app.onReact((m) => term?.react(m));
// The chat stays in the app window; a new message still shows up here for a moment.
app.onChat((list) => { const m = list.filter((x) => !x.sys && x.from !== 'host').at(-1); if (m) toast(`${m.name}: ${m.text.length > 120 ? `${m.text.slice(0, 120)}\u2026` : m.text}`); });
let shown = '';
app.onState((s) => {
  const key = JSON.stringify(s.requests);
  if (key === shown) return;
  shown = key;
  $('asks').replaceChildren(...s.requests.map((r) => el('div', { className: 'knock' }, el('span', {}, el('b', { textContent: r.name }), ' wants to join'),
    button('Let in', 'check', () => { app.room('answer', r.id, true); term.focus(); }, 'primary'), button('Decline', null, () => { app.room('answer', r.id, false); term.focus(); }, 'line'))));
});
document.body.classList.toggle('mac', app.mac);
(async () => {
  const { settings, claude, attached } = await app.init();
  term = new HostTerm($('term-box'), { claude, attached, fontSize: settings.fontSize });
  await app.attach(await term.open());
  term.live = true;
  term.focus();
  term.refit();
})();
