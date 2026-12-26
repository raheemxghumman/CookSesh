import box from '../../shared/box.js';

const $ = (id) => document.getElementById(id);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The page works without the 3D scene; it is loaded on the side.
let scene = null;
import('./scene.js').then(({ createScene }) => { scene = createScene($('stage'), { calm }); scene.heat(level); })
  .catch((e) => { document.body.classList.add('no3d'); console.warn('No 3D here, carrying on without it.', e); });
if (!calm) document.documentElement.classList.add('motion');

// ---------- the form ----------

const room = $('room');
const pass = $('pass');
const name = $('name');
let waiting = 0; // changes whenever a wait is cancelled

function say(text, bad = false) { $('say').textContent = text; $('say').className = bad ? 'bad' : ''; }
function format(input, length) {
  const caretAtEnd = input.selectionEnd === input.value.length;
  const code = box.clean(input.value).slice(0, length);
  const next = box.pretty(code);
  if (input.value !== next) { input.value = next; if (!caretAtEnd) input.setSelectionRange(next.length, next.length); }
  return code;
}
// A whole invite pasted into any box fills everything in.
function fromInvite(text) {
  const link = text.match(/\/([2-9A-Z]{6})#([2-9A-Z]{8})/i);
  const pair = link || text.match(/room id:?\s*([2-9A-Z]{3}-?[2-9A-Z]{3})[\s\S]*?password:?\s*([2-9A-Z]{4}-?[2-9A-Z]{4})/i);
  if (!pair) return false;
  room.value = box.pretty(pair[1]);
  pass.value = box.pretty(pair[2]);
  (name.value ? $('go') : name).focus();
  say('');
  return true;
}
for (const input of [room, pass]) {
  input.addEventListener('paste', (e) => { if (fromInvite(e.clipboardData.getData('text'))) e.preventDefault(); });
}
let before = '';
room.addEventListener('input', () => {
  const code = format(room, 6);
  if (code.length > before.length) for (const c of code.slice(before.length)) scene?.toss(c);
  before = code;
  say('');
  if (code.length === 6 && document.activeElement === room) pass.focus();
});
pass.addEventListener('input', () => { format(pass, 8); say(''); });

function refuse(text, field) {
  say(text, true);
  field?.focus();
  field?.select();
  scene?.shake();
  if (!calm) { $('ticket').classList.remove('shake'); void $('ticket').offsetWidth; $('ticket').classList.add('shake'); }
}
function busy(on, label = 'Let me in') { $('go').disabled = on; $('go').firstChild.textContent = label; }

async function look(id) {
  const res = await fetch(`/api/room/${id}`, { cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(String(res.status));
  return (await res.json()).box;
}
async function isUp(url) {
  try {
    const r = await fetch(`${url}/hello`, { cache: 'no-store', signal: AbortSignal.timeout(6000) });
    return (await r.json()).app === 'cooksesh';
  } catch { return false; }
}

$('ticket').addEventListener('submit', async (e) => {
  e.preventDefault();
  if ($('ticket').classList.contains('waiting')) { stopWaiting(); return; }
  const id = box.clean(room.value);
  const code = box.clean(pass.value);
  if (id.length !== 6) return refuse('A room ID has 6 letters and numbers.', room);
  if (code.length !== 8) return refuse('A password has 8 letters and numbers.', pass);
  try { localStorage.setItem('name', name.value.trim()); } catch { /* private mode */ }
  busy(true, 'Checking');
  const turn = ++waiting;
  for (let tries = 0; turn === waiting; tries++) {
    let locked;
    try { locked = await look(id); } catch {
      if (tries < 2 || $('ticket').classList.contains('waiting')) { await sleep(3000); continue; }
      busy(false);
      return refuse("Couldn't reach the kitchen. Check your internet and try again.");
    }
    if (turn !== waiting) return;
    if (!locked) { stopWaiting(); return refuse('No room with that ID. Check it, or ask the host for a new invite.', room); }
    const found = await box.unlock(id, code, locked);
    if (!found) { stopWaiting(); return refuse("That password doesn't open this room.", pass); }
    // Only ever go to a tunnel address, whatever the box says.
    if (/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(found.url || '') && await isUp(found.url)) {
      if (turn === waiting) enter(`${found.url}/#${code}.${encodeURIComponent(name.value.trim() || 'Guest')}${found.v >= 2 ? await proof(id, found.url) : ''}`);
      return;
    }
    if (turn !== waiting) return;
    $('ticket').classList.add('waiting');
    say("Right room, but the host isn't live yet. Keep this open and you'll go in as soon as they start.");
    busy(false, 'Stop waiting');
    await sleep(tries < 30 ? 4000 : 15_000);
  }
});
// A key made and kept in this browser. A host who marked you as a trusted friend
// recognises you by it, and you skip the knock. The proof fits only this room at
// this address, so nobody can use it to get in somewhere else in your name.
async function proof(id, url) {
  try {
    const { subtle } = crypto;
    const curve = { name: 'ECDSA', namedCurve: 'P-256' };
    const db = await new Promise((ok, no) => { const r = indexedDB.open('cooksesh', 1); r.onupgradeneeded = () => r.result.createObjectStore('keys'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    const ask = (mode, fn) => new Promise((ok, no) => { const r = fn(db.transaction('keys', mode).objectStore('keys')); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    let pair = await ask('readonly', (s) => s.get('me'));
    if (!pair) { pair = await subtle.generateKey(curve, false, ['sign', 'verify']); await ask('readwrite', (s) => s.put(pair, 'me')); }
    const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, new TextEncoder().encode(`cooksesh-friend:${id}:${url}`));
    const text = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return `.${text(await subtle.exportKey('raw', pair.publicKey))}.${text(sig)}`;
  } catch { return ''; } // private mode, or an old browser: you knock like everyone else
}
function stopWaiting() {
  waiting++;
  $('ticket').classList.remove('waiting');
  say('');
  busy(false);
}

async function enter(url) {
  busy(true, "You're in");
  $('ticket').classList.remove('waiting');
  say('');
  document.activeElement?.blur();
  if (scene && !calm) {
    scrollTo({ top: 0 });
    scene.dive();
    await sleep(1150);
    $('dive').classList.add('on');
    await sleep(420);
  }
  location.href = url;
}
addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); }); // came back with the Back button

try { name.value = localStorage.getItem('name') || ''; } catch { /* private mode */ }
const linkRoom = box.clean(location.pathname);
if (/^[2-9A-Z]{6}$/.test(linkRoom)) {
  room.value = before = box.pretty(linkRoom);
  pass.value = box.pretty(location.hash.slice(1));
  history.replaceState(null, '', '/'); // keeps the password out of the address bar
  if (box.clean(pass.value).length === 8) { (name.value ? $('go') : name).focus({ preventScroll: true }); say("You're invited. Tell us your name and hop in."); } else { pass.value = ''; pass.focus({ preventScroll: true }); }
}

// ---------- the stove knob ----------

const HEAT = [
  ['View only', 'Watches live. Everyone starts here.'],
  ['Suggest prompts', 'Pitches a prompt. The host sends it or skips it.'],
  ['One prompt', 'Sends one prompt, then goes back to watching.'],
  ['Direct prompts', 'Sends prompts to Claude whenever, in turn.'],
  ['Full control', 'Types straight into the terminal.'],
];
let level = 0;
function setHeat(n) {
  level = Math.max(0, Math.min(4, n));
  $('heat-name').textContent = HEAT[level][0];
  $('heat-text').textContent = HEAT[level][1];
  $('knob').style.setProperty('--turn', `${-120 + level * 60}deg`);
  $('knob').setAttribute('aria-valuenow', level + 1);
  $('knob').setAttribute('aria-valuetext', HEAT[level][0]);
  scene?.heat(level);
}
setHeat(0);
let dragged = false;
$('knob').addEventListener('pointerdown', (e) => {
  const r = $('knob').getBoundingClientRect();
  const angle = (ev) => Math.atan2(ev.clientX - r.left - r.width / 2, r.top + r.height / 2 - ev.clientY) * 180 / Math.PI;
  const [from, start] = [angle(e), level];
  dragged = false;
  const move = (ev) => {
    const d = ((angle(ev) - from + 540) % 360) - 180;
    if (Math.abs(d) > 12) dragged = true;
    if (dragged) setHeat(start + Math.round(d / 60));
  };
  $('knob').setPointerCapture(e.pointerId);
  $('knob').addEventListener('pointermove', move);
  $('knob').addEventListener('lostpointercapture', () => $('knob').removeEventListener('pointermove', move), { once: true });
});
$('knob').addEventListener('click', () => { if (!dragged) setHeat((level + 1) % 5); dragged = false; });
$('knob').addEventListener('keydown', (e) => {
  const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
  if (step) { e.preventDefault(); setHeat(level + step); }
});

// ---------- prompts on the ticket rail ----------

const ORDERS = [['Maya', 'Make the button bounce when it lands'], ['Theo', 'Add a dark mode, but a warm one'], ['Priya', 'Why is this test failing on my phone?'], ['Sam', 'Name this function something funnier'], ['Noor', 'Write the readme like a menu']];
const orders = ORDERS.map(([who, what]) => { const n = document.createElement('div'); n.className = 'order'; n.append(Object.assign(document.createElement('b'), { textContent: who }), what); $('rail').append(n); return n; });
function layRail() {
  const gap = innerWidth < 900 ? 182 : 250;
  orders.forEach((n, i) => {
    const gone = i === orders.length - 1;
    n.style.transform = gone ? `translateX(${-gap * 2.6}px)` : `translateX(${-gap * 1.1 + i * gap}px) rotateY(${(i - 1) * -9}deg)`;
    n.style.opacity = gone ? 0 : 1;
  });
}
layRail();
addEventListener('resize', layRail);

// ---------- what moves as the page scrolls ----------

const sections = [...document.querySelectorAll('section')];
for (const sec of sections) sec.querySelectorAll('.rise').forEach((n, i) => n.style.setProperty('--i', i));
const arrive = new IntersectionObserver((list) => { for (const e of list) if (e.isIntersecting) e.target.classList.add('in'); }, { rootMargin: '0px 0px -22% 0px' });
sections.forEach((s) => arrive.observe(s));

let current = 'join';
let queued = false;
function onScroll() {
  queued = false;
  const max = document.documentElement.scrollHeight - innerHeight;
  document.documentElement.style.setProperty('--read', max > 0 ? (scrollY / max).toFixed(4) : 0);
  const under = (y) => sections.find((s) => { const r = s.getBoundingClientRect(); return r.top <= y && r.bottom > y; })?.id;
  document.body.classList.toggle('night', under(40) === 'talk'); // the header reads on whatever is behind it
  current = under(innerHeight / 2) || current;
  $('chatter').classList.toggle('on', current === 'talk');
}
addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(onScroll); } }, { passive: true });
addEventListener('resize', onScroll);
onScroll();
if (!calm) setInterval(() => { if (current === 'line' && !document.hidden) { orders.push(orders.shift()); layRail(); } }, 2600);

// Cards lean toward the pointer.
if (!calm && matchMedia('(hover: hover)').matches) {
  for (const card of document.querySelectorAll('.tilt')) {
    card.addEventListener('pointermove', (e) => {
      const r = card.getBoundingClientRect();
      card.style.setProperty('--ry', `${((e.clientX - r.left) / r.width - 0.5) * 16}deg`);
      card.style.setProperty('--rx', `${(0.5 - (e.clientY - r.top) / r.height) * 14}deg`);
    });
    card.addEventListener('pointerleave', () => { card.style.setProperty('--rx', '0deg'); card.style.setProperty('--ry', '0deg'); });
  }
}
// One answer open at a time.
document.querySelectorAll('details').forEach((d) => d.addEventListener('toggle', () => { if (d.open) document.querySelectorAll('details[open]').forEach((o) => { if (o !== d) o.open = false; }); }));

[['Maya', 'ok wait, that actually works?'], ['Theo', 'ship it before it breaks'], [null, 'sharing my screen, look at this'], ['Maya', 'NO WAY'], ['Theo', 'we cooked']].forEach(([who, text], i) => {
  const b = document.createElement('div');
  b.className = `bubble${who ? '' : ' me'}`;
  b.style.setProperty('--n', i);
  if (who) b.append(Object.assign(document.createElement('b'), { textContent: who }));
  b.append(text);
  $('chatter').append(b);
});
