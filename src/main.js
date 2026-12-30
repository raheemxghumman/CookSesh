'use strict';
const {
  app, BrowserWindow, Menu, systemPreferences, Notification, Tray, clipboard, desktopCapturer, dialog, ipcMain, nativeImage, nativeTheme, powerSaveBlocker, screen, shell,
  session: electronSession,
} = require('electron');
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const QRCode = require('qrcode');
const { Room } = require('./room');
const { Tunnel, LocalTunnel } = require('./tunnel');
const { startHooks } = require('./hooks');
const { newRoom, linkFor, publish, retire } = require('./registry');
const { remember, newEntry, titleFrom } = require('./recents');
const { pretty } = require('../shared/box');
const { APP_ID, CLAUDE_HELP, SITE } = require('./config');
const { findUpdate } = require('./update');
const { runningChats, openConsole, ChatLog, CAN_ATTACH } = require('./attach');
const { startPreview, answers } = require('./preview');
const { setFriend } = require('./friends');
const { looksSecret } = require('./activity');
const { recap } = require('./recap');
const { Control } = require('./control');
const { Usage, hasStatusLine } = require('./usage');

const TESTING = !!process.env.COOKSESH_DATA; // a separate profile, and no questions asked through system dialogs

const MAC = process.platform === 'darwin';
const ICON = path.join(__dirname, '..', 'web', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
const THEMES = ['light', 'dark', 'system'];
const MODES = ['claude', 'claude-resume', 'terminal'];
const windows = new Map(); // webContents id -> ctx: the window and its session
const detached = new Map(); // the same, for terminals in a window of their own

// ---------- command line: --mode=claude-resume --bypass "--cwd=C:\folder\." ----------

function parseArgs(argv, workingDir) {
  const value = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const attach = Number(value('attach')); // share a chat that is open in another window
  // --quiet: asked for from Claude Code itself, so the window stays in the tray.
  if (Number.isInteger(attach) && attach > 0) return { attach, quiet: argv.includes('--quiet') };
  const mode = value('mode');
  if (!MODES.includes(mode)) return null;
  return { mode, bypass: argv.includes('--bypass'), cwd: path.resolve(workingDir, value('cwd') || '.') };
}

const isFolder = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

// ---------- settings ----------

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function loadSettings() {
  const defaults = {
    cwd: os.homedir(), mode: 'claude', bypass: false, askFirst: true, defaultRole: 'view', theme: 'light',
    name: os.userInfo().username, fontSize: 15, sounds: true, notify: true, done: true, updates: true, shareChanges: true, shareUsage: true, friends: [], recents: [], window: null,
  };
  try { return { ...defaults, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) }; } catch { return defaults; }
}
function saveSettings(patch) {
  try { fs.writeFileSync(settingsFile(), JSON.stringify({ ...loadSettings(), ...patch }, null, 2)); } catch { /* not essential */ }
}
// The window never needs the room secrets kept with each recent session.
const forWindow = ({ window: _w, ...s }) => ({ ...s, recents: s.recents.map(({ room, ...e }) => ({ ...e, open: !!findOpen(e.id), missing: !isFolder(e.cwd) })) });
const findOpen = (entryId) => [...windows.values()].find((c) => c.entry?.id === entryId && c.session && !c.session.exited);

// ---------- windows ----------

// The pages draw their own top bar, in the app's colours. Windows only adds
// minimize, maximize and close at its right end, in the colours the page asks
// for, so they stay readable in every look and with any Windows colour setting.
const BAR_HEIGHT = { 'host.html': 48, 'detached.html': 40 };
const look = () => (nativeTheme.shouldUseDarkColors ? 'dark' : 'light');
const isColor = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);

function makeWindow(size, page, query = {}) {
  const dark = nativeTheme.shouldUseDarkColors;
  const terminal = page === 'detached.html'; // dark in both looks
  const win = new BrowserWindow({
    ...size, show: false, backgroundColor: terminal ? '#191a1e' : dark ? '#141518' : '#f6f6f3',
    title: 'CookSesh', icon: ICON,
    titleBarStyle: MAC ? 'hiddenInset' : 'hidden', // on a Mac the three buttons sit at the left
    ...(MAC ? { trafficLightPosition: { x: 16, y: BAR_HEIGHT[page] / 2 - 7 } } : {}),
    titleBarOverlay: MAC ? false : { height: BAR_HEIGHT[page], ...(terminal ? { color: '#212226', symbolColor: '#e7e7e9' } : dark ? { color: '#1f2024', symbolColor: '#f1f0ec' } : { color: '#ffffff', symbolColor: '#22231f' }) },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, '..', 'web', page), { query: { ...query, theme: look() } });
  return win;
}
ipcMain.on('bar', (e, colors) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (!win || e.senderFrame !== e.sender.mainFrame || !(windows.has(e.sender.id) || detached.has(e.sender.id))) return;
  if (MAC || !isColor(colors?.color) || !isColor(colors?.symbol)) return;
  const page = detached.has(e.sender.id) ? 'detached.html' : 'host.html';
  try { win.setTitleBarOverlay({ color: colors.color, symbolColor: colors.symbol, height: BAR_HEIGHT[page] }); } catch { /* not on this system */ }
});
// Light or dark is decided here and told to every window, so the pages don't depend on anything else.
nativeTheme.on('updated', () => { for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('theme', look()); });

// Opens where it was last time, if that place is still on a screen.
function lastBounds() {
  const b = loadSettings().window;
  if (!(b?.width >= 940 && b?.height >= 600)) return { width: 1360, height: 860 };
  const size = { width: Math.round(b.width), height: Math.round(b.height) };
  if (windows.size || !Number.isFinite(b.x) || !Number.isFinite(b.y)) return size; // a second window: let Windows place it
  const area = screen.getDisplayMatching({ x: b.x, y: b.y, ...size }).workArea;
  const onScreen = b.x + size.width > area.x + 120 && b.x < area.x + area.width - 120 && b.y > area.y - 20 && b.y < area.y + area.height - 120;
  return onScreen ? { x: Math.round(b.x), y: Math.round(b.y), ...size } : size;
}

function openWindow(options) {
  const win = makeWindow({ ...lastBounds(), minWidth: 940, minHeight: 600 }, 'host.html');
  const ctx = { win, options, session: null, tunnel: null, live: 'off', error: '', entry: null, room: null, hooks: null, term: win, away: null, log: null, preview: null };
  const id = win.webContents.id;
  windows.set(id, ctx);
  if (options?.quiet) { ctx.inTray = true; syncTray(); }

  win.once('ready-to-show', () => {
    if (options?.quiet) return;
    if (options || loadSettings().window?.maximized) win.maximize(); win.show(); });
  win.on('focus', () => win.flashFrame(false));
  win.on('show', () => { ctx.inTray = false; syncTray(); });
  // A page that no longer answers can't ask, and must not keep its window open.
  win.on('unresponsive', () => { ctx.stuck = true; });
  win.on('responsive', () => { ctx.stuck = false; });
  win.webContents.on('render-process-gone', () => { ctx.stuck = true; });
  win.on('close', (e) => {
    if (ctx.session && !ctx.session.exited && !ctx.leaving && !quitting && !ctx.stuck) {
      e.preventDefault();
      if (!win.isVisible() || win.isMinimized()) showWindow(win);
      send(ctx, 'closing'); // the page asks, in the app's own style, and answers with "leave"
      return;
    }
    saveSettings({ window: { ...win.getNormalBounds(), maximized: win.isMaximized() } });
  });
  win.on('closed', () => { windows.delete(id); endSession(ctx); syncTray(); quitIfDone(); });
}
function showWindow(win) {
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// ---------- the tray: where a session keeps running with its window put away ----------

let quitting = false;
let tray = null;
const putAway = () => [...windows.values()].filter((c) => c.inTray);
const showPutAway = () => putAway().forEach((c) => showWindow(c.win));
function syncTray() {
  const away = putAway();
  if (!away.length) { tray?.destroy(); tray = null; return; }
  if (!tray) {
    tray = new Tray(MAC ? nativeImage.createFromPath(ICON).resize({ width: 18, height: 18 }) : ICON);
    tray.on('click', showPutAway);
  }
  const nameOf = (c) => c.win.getTitle().replace(/ - CookSesh$/, '');
  tray.setToolTip(away.length === 1 ? `CookSesh: ${nameOf(away[0]).slice(0, 60)}` : `CookSesh: ${away.length} sessions`);
  tray.setContextMenu(Menu.buildFromTemplate([
    ...away.map((c) => ({ label: `Open ${nameOf(c).replace(/&/g, '&&')}`, click: () => showWindow(c.win) })),
    { type: 'separator' },
    { label: 'Exit CookSesh', click: () => { for (const c of [...windows.values()]) { c.leaving = true; c.win.close(); } } },
  ]));
}

function send(ctx, channel, data, win = ctx.win) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, data);
}
// To the app window and, if the terminal is out on its own, to that window too.
function sendBoth(ctx, channel, data) {
  send(ctx, channel, data);
  send(ctx, channel, data, ctx.away);
}

// ---------- getting the host's attention when they are in another app ----------

const toasts = new Set(); // kept until they close, or a click would go nowhere
function nudge(ctx, title, body) {
  if (BrowserWindow.getFocusedWindow()) return;
  for (const w of [ctx.win, ctx.away]) if (w && !w.isDestroyed()) w.flashFrame(true);
  if (!loadSettings().notify || !Notification.isSupported()) return;
  const n = new Notification({ title, body, silent: true, icon: ICON });
  toasts.add(n);
  const done = () => toasts.delete(n);
  n.on('click', () => {
    done();
    const w = ctx.away && !ctx.away.isDestroyed() ? ctx.away : ctx.win;
    if (w && !w.isDestroyed()) showWindow(w);
  });
  n.on('close', done);
  n.on('failed', done);
  setTimeout(done, 60_000).unref();
  n.show();
}

// A laptop that falls asleep drops everyone, so it stays awake while guests are in.
let awake = null;
function keepAwake() {
  const needed = [...windows.values()].some((c) => c.live === 'on' && c.session && [...c.session.guests.values()].some((g) => g.ws));
  if (needed && awake === null) awake = powerSaveBlocker.start('prevent-app-suspension');
  else if (!needed && awake !== null) { powerSaveBlocker.stop(awake); awake = null; }
}

// ---------- the terminal in a window of its own ----------
// Same terminal, same session: only the place where the host sees it changes.

function detach(ctx) {
  if (ctx.away) { ctx.away.show(); ctx.away.focus(); return; }
  if (!ctx.session || ctx.session.exited) return;
  const win = ctx.away = makeWindow({ width: 1080, height: 680, minWidth: 460, minHeight: 240 }, 'detached.html', { title: ctx.win.getTitle().replace(/ - CookSesh$/, '') });
  win.setTitle(ctx.win.getTitle());
  const id = win.webContents.id;
  detached.set(id, ctx);
  win.on('page-title-updated', (e) => e.preventDefault());
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => {
    detached.delete(id);
    ctx.away = null;
    if (ctx.term === win) ctx.term = null; // until the app window is ready to draw again
    if (ctx.session && !ctx.session.exited) { send(ctx, 'detached', false); if (!ctx.win.isDestroyed()) ctx.win.show(); }
  });
  send(ctx, 'detached', true);
}
function attach(ctx, grid, win) {
  if (!ctx.session || (ctx.away && win !== ctx.away)) return;
  ctx.term = win;
  if (grid) ctx.session.resize(grid.cols, grid.rows);
  ctx.session.attachHost();
  if (win === ctx.away) pushState(ctx);
}

function pushState(ctx) {
  if (!ctx.session) return;
  const { room } = ctx;
  const state = {
    ...ctx.session.state(), live: ctx.live, error: ctx.error, tries: ctx.tries || 0, slow: ctx.live === 'starting' && !!ctx.slow, wait: ctx.live === 'starting' ? ctx.wait || null : null,
    invite: room && { url: ctx.direct || linkFor(room), id: pretty(room.id), pass: pretty(room.pass), qr: ctx.qr, backup: !!ctx.direct },
  };
  sendBoth(ctx, 'state', state);
  keepAwake();
}

function endSession(ctx) {
  stopPreview(ctx);
  closeTunnel(ctx);
  ctx.log?.close();
  ctx.log = null;
  ctx.usage?.close();
  ctx.usage = null;
  ctx.session?.dispose();
  ctx.hooks?.close();
  if (ctx.doorFile) fs.rmSync(ctx.doorFile, { force: true });
  ctx.doorFile = null;
  ctx.session = ctx.hooks = ctx.entry = ctx.room = null;
  ctx.term = ctx.win;
  ctx.away?.destroy();
  keepAwake();
}

// ---------- the room: a short link that outlives stopping and starting ----------

async function useRoom(ctx, room) {
  ctx.room = room;
  ctx.direct = null;
  ctx.session.fixedKey = room.pass;
  if (ctx.session.key) ctx.session.key = room.pass;
  ctx.session.where = ctx.live === 'on' ? { id: room.id, url: ctx.url } : null;
  ctx.session.invite = linkFor(room);
  saveEntry(ctx, { room });
  ctx.qr = await QRCode.toDataURL(linkFor(room), { margin: 1, width: 360, color: { dark: '#22231f', light: '#ffffff' } });
  pushState(ctx);
}

// Tells the join page where the room is now. Requests go out one after another,
// so an old address can never overwrite a newer one.
function announce(ctx, url) {
  const { room } = ctx;
  ctx.announcing = (ctx.announcing || Promise.resolve()).catch(() => {}).then(() => publish(room, url));
  return ctx.announcing;
}

// A bad moment on the network should not need a click: going live is tried a
// few times, further apart each time, before the window says it didn't work.
// Pauses before each further try. A link service that is busy or unreachable
// gets longer ones: asking again at once only keeps it busy.
const WAITS = TESTING ? { quick: [300], slow: Array(2).fill(Number((process.env.COOKSESH_TUNNEL || '').split(':')[2]) || 2500) } : { quick: [3000, 8000, 20_000], slow: [15_000, 30_000, 60_000, 120_000] };
const newTunnel = () => (TESTING && process.env.COOKSESH_TUNNEL ? new LocalTunnel(process.env.COOKSESH_TUNNEL) : new Tunnel());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function startSharing(ctx, tries = 0) {
  const { session } = ctx;
  if (!session || session.exited || ctx.tunnel) return;
  const tunnel = ctx.tunnel = newTunnel();
  const current = () => ctx.tunnel === tunnel;
  ctx.live = 'starting';
  ctx.error = '';
  ctx.direct = null;
  ctx.tries = tries;
  ctx.wait = null;
  ctx.slow = false;
  tunnel.on('slow', () => { if (current()) { ctx.slow = true; pushState(ctx); } });
  pushState(ctx);
  if (!tries) announce(ctx, null).catch(() => {}); // the link already works, as "not started yet"
  try {
    const port = await session.startSharing();
    const url = ctx.url = await tunnel.open(port);
    if (!current()) return;
    tunnel.on('lost', () => {
      if (!current()) return;
      ctx.tunnel = null;
      startSharing(ctx); // a new address behind the same link
    });
    session.where = { id: ctx.room.id, url };
    await announceLive(ctx, url);
    if (!current()) return;
    ctx.live = 'on';
    ctx.tries = 0;
  } catch (e) {
    if (!current()) return;
    tunnel.close();
    const waits = e.kind ? WAITS.slow : WAITS.quick;
    if (!e.fatal && tries < waits.length) {
      const pause = e.waitMs || waits[tries]; // the service may say itself how long
      ctx.wait = { text: e.message, until: Date.now() + pause }; // shown with a countdown
      pushState(ctx);
      await sleep(pause);
      if (!current()) return; // cancelled while waiting
      ctx.tunnel = null;
      return startSharing(ctx, tries + 1);
    }
    ctx.tunnel = null;
    ctx.live = 'error';
    ctx.error = e.message;
    ctx.tries = 0;
    ctx.wait = null;
  }
  pushState(ctx);
}

async function announceLive(ctx, url) {
  const { room } = ctx;
  try { await announce(ctx, url); ctx.direct = null; } catch {
    // The join page is unreachable: fall back to the long, direct link.
    if (ctx.room === room) ctx.direct = `${url}/#${room.pass}`;
  }
}

const closing = new Set(); // goodbyes still on their way out
function finish(promise) {
  closing.add(promise);
  promise.catch(() => {}).then(() => { closing.delete(promise); quitIfDone(); });
}
function quitIfDone() {
  if (windows.size === 0 && closing.size === 0) app.quit();
}

function closeTunnel(ctx) {
  const { tunnel } = ctx;
  ctx.tunnel = null;
  ctx.live = 'off';
  ctx.direct = null;
  ctx.wait = null;
  if (!tunnel) return;
  tunnels.add(tunnel);
  finish(tunnel.closeSoon().then(() => tunnels.delete(tunnel)));
  finish(announce(ctx, null));
}
const tunnels = new Set();

function stopSharing(ctx) {
  stopPreview(ctx);
  closeTunnel(ctx);
  ctx.session?.stopSharing('stopped');
  pushState(ctx);
}

// People already inside stay; the old link, room ID and password stop working.
async function newLink(ctx) {
  if (!ctx.session) return;
  const old = ctx.room;
  const wasLive = ctx.live === 'on';
  await useRoom(ctx, newRoom());
  retire(old).catch(() => {});
  if (wasLive) await announceLive(ctx, ctx.url); else await announce(ctx, null).catch(() => {});
  pushState(ctx);
}

// ---------- live preview: a local web page of the host, for the guests ----------

async function openPreview(ctx, port) {
  port = Number(port);
  if (!ctx.session || !(Number.isInteger(port) && port > 0 && port < 65536)) return;
  stopPreview(ctx);
  const p = ctx.preview = { tunnel: newTunnel(), proxy: null };
  const show = (live, more = {}) => { if (ctx.preview === p) ctx.session?.setPreview({ port, live, url: '', error: '', ...more }); };
  show('starting');
  try {
    p.proxy = await startPreview(port, { secure: !TESTING });
    if (ctx.preview !== p) { p.proxy.close(); return; }
    const url = await p.tunnel.open(p.proxy.port);
    if (ctx.preview !== p) return;
    p.tunnel.on('lost', () => { if (ctx.preview === p) openPreview(ctx, port); });
    show('on', { url: p.proxy.entry(url) });
  } catch (e) {
    p.tunnel.close();
    p.proxy?.close();
    show('error', { error: e.message });
  }
}
function stopPreview(ctx) {
  const p = ctx.preview;
  if (!p) return;
  ctx.preview = null;
  p.proxy?.close();
  tunnels.add(p.tunnel);
  finish(p.tunnel.closeSoon().then(() => tunnels.delete(p.tunnel)));
  ctx.session?.setPreview(null);
}
listen('preview', (ctx, port) => (port ? openPreview(ctx, port) : stopPreview(ctx)));
// Pages this computer is serving: the ones the terminal mentioned first, then the usual ports.
handle('ports', async (ctx) => {
  if (!ctx.session) return [];
  const seen = [...ctx.session.transcript().matchAll(/(?:localhost|127\.0\.0\.1|\[::1?\]|0\.0\.0\.0):(\d{2,5})/g)].map((m) => Number(m[1])).reverse();
  const mine = new Set([ctx.session.port, ctx.hooks && Number(new URL(ctx.hooks.url).port), ctx.preview?.proxy?.port]);
  const list = [...new Set([...seen, 3000, 5173, 8080, 8000, 4200, 4321, 5000, 3001])].filter((p) => p > 0 && p < 65536 && !mine.has(p)).slice(0, 16);
  const up = await Promise.all(list.map(answers));
  return list.filter((_, i) => up[i]);
});

// ---------- recent sessions ----------

function saveEntry(ctx, patch) {
  if (!ctx.entry) return;
  Object.assign(ctx.entry, patch);
  saveSettings({ recents: remember(loadSettings().recents, ctx.entry) });
}

function onPrompt(ctx, { sessionId, text }) {
  if (!/^[0-9a-f-]{36}$/i.test(sessionId || '') || !ctx.entry) return;
  if (ctx.entry.sessionId && ctx.entry.sessionId !== sessionId) {
    // Another chat was started in the same window: keep the old one in the list.
    ctx.entry = newEntry({ ...ctx.entry, sessionId: null, title: '' });
  }
  const title = ctx.entry.title || titleFrom(text);
  saveEntry(ctx, { sessionId, title, mode: 'claude' });
}

// ---------- messages from the window ----------

// A detached terminal may only do what a terminal needs, and answer the door.
const TERMINAL_ONLY = new Set(['input', 'ack', 'resize']);
const DETACHED_TOO = new Set(['init', 'attach', 'room', 'save', 'copy', 'paste', 'open-link', 'dock', 'pin', ...TERMINAL_ONLY]);
const DETACHED_ROOM = new Set(['answer', 'hostPing']); // the rest is done in the app window
function ctxOf(e, channel) {
  if (e.senderFrame !== e.sender.mainFrame) return null;
  const ctx = windows.get(e.sender.id) || (DETACHED_TOO.has(channel) ? detached.get(e.sender.id) : null);
  // Only the window that shows the terminal right now drives it.
  return ctx && TERMINAL_ONLY.has(channel) && ctx.term?.webContents !== e.sender ? null : ctx;
}

function handle(channel, fn) {
  ipcMain.handle(channel, (e, ...args) => {
    const ctx = ctxOf(e, channel);
    return ctx ? fn(ctx, ...args) : undefined;
  });
}
function listen(channel, fn) {
  ipcMain.on(channel, (e, ...args) => {
    const ctx = ctxOf(e, channel);
    if (ctx) fn(ctx, ...args);
  });
}

handle('init', (ctx) => ({ settings: forWindow(loadSettings()), autoStart: ctx.options, claude: !!ctx.session?.isClaude, attached: !!ctx.attached, version: app.getVersion(), update, site: SITE }));
ipcMain.handle('attach', (e, grid) => { const ctx = ctxOf(e, 'attach'); if (ctx) attach(ctx, grid, BrowserWindow.fromWebContents(e.sender)); });
listen('detach', detach);
listen('dock', (ctx) => ctx.away?.close());
listen('pin', (ctx, on) => { if (ctx.away && !ctx.away.isDestroyed()) ctx.away.setAlwaysOnTop(!!on); }); // the detached terminal stays above other windows

handle('pick-folder', async (ctx, current) => {
  const r = await dialog.showOpenDialog(ctx.win, { properties: ['openDirectory'], defaultPath: isFolder(current) ? current : os.homedir() });
  return r.canceled ? null : r.filePaths[0];
});
// Something was dropped on the start screen: a folder, or a file inside one.
handle('folder-of', (_ctx, dropped) => {
  if (!dropped || typeof dropped !== 'string') return null;
  const p = path.resolve(dropped);
  return isFolder(p) ? p : isFolder(path.dirname(p)) && fs.existsSync(p) ? path.dirname(p) : null;
});

// Looks for Claude Code the way the terminal will. Only a clear "not found" counts.
function hasClaude() {
  if (process.platform !== 'win32') return new Promise((resolve) => execFile(process.env.SHELL || '/bin/zsh', ['-l', '-i', '-c', 'command -v claude'], { timeout: 8000 }, (err, out) => resolve(!err || !!String(out).trim() || err.killed)));
  const where = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'where.exe');
  return new Promise((resolve) => execFile(where, ['claude'], { windowsHide: true, timeout: 5000 }, (err) => resolve(!err || err.code !== 1)));
}

handle('start', async (ctx, o) => {
  if (ctx.session || ctx.starting) return { error: 'Already running.' };
  ctx.starting = true;
  try {
    const r = await startSession(ctx, o);
    if (r.error && ctx.inTray) showWindow(ctx.win); // it needs a person after all
    return r;
  } finally { ctx.starting = false; }
});

// What would be started, or why it can't be.
async function planFor(o) {
  const settings = loadSettings();
  if (o?.attach) {
    const chat = (await runningChats()).find((c) => c.pid === Number(o.attach));
    if (!chat) return { error: 'That chat is not open any more.' };
    const open = [...windows.values()].find((c) => c.attached === chat.pid && c.session && !c.session.exited);
    if (open) { showWindow(open.win); return { error: 'That chat is already being shared in another window.' }; }
    if (!CAN_ATTACH) return { error: 'Sharing a window that is already open works on Windows only.' };
    return { settings, chat, want: {}, mode: 'claude', cwd: isFolder(chat.cwd) ? chat.cwd : os.homedir(), bypass: false };
  }
  const recent = o?.recent ? settings.recents.find((e) => e.id === o.recent) : null;
  if (o?.recent && !recent) return { error: 'That session is no longer in the list.' };
  if (recent && findOpen(recent.id)) { showWindow(findOpen(recent.id).win); return { error: 'That session is already open in another window.' }; }
  const want = recent || o || {};
  const mode = MODES.includes(want.mode) ? want.mode : 'terminal';
  const cwd = String(want.cwd || '');
  if (!isFolder(cwd)) return { error: "That folder doesn't exist. Choose another one." };
  if (mode !== 'terminal' && !(await hasClaude())) {
    return { error: "Claude Code isn't installed on this computer yet. Install it, or open a plain terminal instead.", help: CLAUDE_HELP };
  }
  return { settings, recent, want, mode, cwd, bypass: mode !== 'terminal' && !!want.bypass };
}
// Asked before the window leaves the start screen, so a mistake is shown right there.
handle('check', async (_ctx, o) => { const plan = await planFor(o); return plan.error ? { error: plan.error, help: plan.help } : { ok: true }; });

async function startSession(ctx, o) {
  const plan = await planFor(o);
  if (plan.error) return { error: plan.error, help: plan.help };
  const { settings, recent, want, mode, cwd, bypass, chat } = plan;
  let source = null;
  if (chat) {
    try { source = await openConsole(chat.pid, { admin: !!o.admin }); } catch (e) {
      return e.kind === 'denied' ? { error: 'That window runs as administrator, so Windows has to ask you before CookSesh may share it.', admin: true } : { error: e.message };
    }
    o = { ...o, cols: source.cols, rows: source.rows };
  }

  // Pictures guests attach. Emptied when the session ends (room.js).
  const dropDir = path.join(app.getPath('userData'), 'pictures');
  try { fs.mkdirSync(dropDir, { recursive: true }); } catch { /* prompts still work, without pictures */ }
  const hooks = mode === 'terminal' ? null : await startHooks(app.getPath('userData'), (e) => { if (chat) return; ctx.session?.claudeEvent(e); ctx.usage?.chat(e.session_id, e.transcript_path); }, async (name, args) => {
    if (!ctx.session) throw new Error('The session is over.');
    return name === 'control_room' ? ctx.control.call(args) : ctx.session.claudes.call('host', name, args);
  }, { pictures: dropDir, onStatus: chat || hasStatusLine(cwd) ? null : (m) => ctx.usage?.status(m) }).catch(() => null);
  let session;
  try {
    session = new Room({
      cwd, mode, bypass, askFirst: settings.askFirst, defaultRole: settings.defaultRole, hostName: settings.name,
      resumeId: recent?.sessionId, settingsFile: hooks?.file, mcpFile: hooks?.mcpFile, pluginDir: hooks?.pluginDir,
      dropDir: mode === 'terminal' ? null : dropDir, source, friends: settings.friends, shareChanges: settings.shareChanges, shareUsage: settings.shareUsage,
    });
    session.on('host', (m) => send(ctx, 'term', m, ctx.term));
    session.on('state', () => pushState(ctx));
    session.on('chat', (list) => {
      sendBoth(ctx, 'chat', list);
      if (list.some((m) => !m.sys && m.from !== 'host') && !BrowserWindow.getFocusedWindow()) ctx.win.flashFrame(true);
    });
    session.on('note', (text) => { sendBoth(ctx, 'note', text); nudge(ctx, text, 'Open CookSesh to answer.'); });
    session.on('feed', (m) => send(ctx, 'feed', m));
    session.on('done', (m) => {
      if (!loadSettings().done) return;
      sendBoth(ctx, 'done', m);
      nudge(ctx, 'Claude is done', m.text || `It worked for ${m.secs} seconds.`);
    });
    session.on('voice', (packet) => send(ctx, 'voice', packet));
    session.on('friend', (f, on) => saveSettings({ friends: session.friends = setFriend(loadSettings().friends, f, on) }));
    session.on('preview', (port) => openPreview(ctx, port));
    session.on('react', (m) => sendBoth(ctx, 'react', m));
    session.on('ping', (m) => sendBoth(ctx, 'ping', m));
    session.on('prompt', (p) => onPrompt(ctx, p));
    session.on('need-key', () => send(ctx, 'screen-key'));
    session.on('screen-off', () => send(ctx, 'screen-off'));
    session.on('request', (who) => nudge(ctx, `${who} wants to join`, ctx.session?.isClaude ? 'Click to open CookSesh, or type /cooksesh:yes in Claude Code.' : 'Open CookSesh to let them in.'));
    session.on('exit', () => { closeTunnel(ctx); ctx.term = ctx.win; ctx.away?.destroy(); send(ctx, 'exited'); });
    session.start(o.cols, o.rows);
  } catch (e) {
    session?.dispose();
    source?.kill();
    hooks?.close();
    return { error: `Could not start the terminal: ${e.message}` };
  }
  ctx.session = session;
  ctx.hooks = hooks;
  ctx.control = controlFor(ctx);
  ctx.usage = mode === 'terminal' ? null : new Usage(cwd, (u) => { if (ctx.session === session) session.setUsage(u); });
  ctx.term = ctx.win;
  ctx.attached = chat?.pid || null;
  if (chat) {
    if (hooks) openDoor(ctx, chat.pid, hooks.toolsUrl);
    ctx.log = new ChatLog(chat.pid, (e) => {
      if (ctx.session !== session) return;
      session.claudeEvent(e);
      ctx.usage?.chat(e.session_id, ctx.log?.file);
    });
    ctx.entry = null; // it stays that window's chat, so it is not offered again from the start screen
  } else ctx.entry = newEntry({ ...want, cwd, mode, bypass });
  if (recent) ctx.entry.id = recent.id;
  // Choices made on the start screen are remembered; right-click launches are not.
  if (!ctx.options && !recent && !chat) saveSettings({ cwd, mode, bypass });
  const name = chat?.name || path.basename(cwd) || cwd;
  ctx.win.setTitle(`${name} - CookSesh`);
  session.attachHost();
  // Two chats from one window can share a saved room; only one may use it at a time.
  const taken = [...windows.values()].some((c) => c !== ctx && c.room && c.room.id === recent?.room?.id);
  await useRoom(ctx, (!taken && recent?.room) || newRoom());
  startSharing(ctx);
  return { ok: true, name, mode, hostName: settings.name, attached: !!chat };
}

// ---------- running the room from Claude Code (control.js) ----------

const controlFor = (ctx) => new Control(ctx.session, {
  live: () => ctx.live,
  async start() {
    startSharing(ctx);
    for (let i = 0; i < 45 * 5 && ctx.live === 'starting'; i++) await sleep(200);
    return ctx.live;
  },
  copy(text) { if (TESTING) return false; clipboard.writeText(text); return true; },
  stop() {
    if (!ctx.inTray) { stopSharing(ctx); return; }
    // Nobody ever saw this window, so nothing of it should stay behind.
    setTimeout(() => { ctx.leaving = true; if (!ctx.win.isDestroyed()) ctx.win.close(); }, 400);
  },
  invite: () => ({ url: ctx.direct || linkFor(ctx.room), id: pretty(ctx.room.id), pass: pretty(ctx.room.pass) }),
  shareUsage(on) { saveSettings({ shareUsage: on }); ctx.session.setShareUsage(on); },
  newLink: () => newLink(ctx),
  preview: (port) => (port ? openPreview(ctx, port) : stopPreview(ctx)),
  async recap() {
    const r = await writeRecap(ctx, path.join(TESTING ? app.getPath('userData') : app.getPath('documents'), recapName(ctx)));
    if (r.error) throw new Error(r.error);
    return r.file;
  },
});
// A running chat was not started by this app, so its plugin finds the way here
// through a file only this user can read.
function openDoor(ctx, pid, url) {
  const dir = path.join(process.env.COOKSESH_HOME || path.join(os.homedir(), '.cooksesh'), 'live');
  try {
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `host-${pid}.json`);
    fs.writeFileSync(file, JSON.stringify({ url }), { mode: 0o600 });
    ctx.doorFile = file;
  } catch { /* the window still does everything */ }
}

handle('running', runningChats);
handle('new-session', (ctx) => { endSession(ctx); ctx.options = null; ctx.win.setTitle('CookSesh'); });
listen('new-window', () => openWindow(null));
// The answer to "closing": put the window in the tray, or end the session.
listen('leave', (ctx, how) => {
  if (how === 'tray' && ctx.session && !ctx.session.exited) {
    ctx.inTray = true;
    ctx.win.hide();
    syncTray();
  } else if (how === 'close') {
    ctx.leaving = true;
    ctx.win.close();
  }
});
listen('forget', (_ctx, id) => {
  const { recents } = loadSettings();
  const gone = recents.find((e) => e.id === id);
  saveSettings({ recents: recents.filter((e) => e !== gone) });
  if (gone?.room && !findOpen(id)) retire(gone.room).catch(() => {});
});
listen('input', (ctx, d) => ctx.session?.hostInput(d));
listen('ack', (ctx, n) => ctx.session?.hostAck(n));
listen('resize', (ctx, cols, rows) => ctx.session?.resize(cols, rows));

// Everything the host can decide about the room.
const ROOM_ACTIONS = new Set(['answer', 'removeGuest', 'setRole', 'giveKeyboard', 'takeKeyboard', 'denyAsk', 'setPaused', 'setLocked',
  'resolveSuggestion', 'dropPrompt', 'nextTurn', 'hostChat', 'hostReact', 'hostPing', 'startScreen', 'stopScreen',
  'trust', 'removeFile', 'resolveOffer', 'setShareChanges', 'decideMessage', 'setClaudeAuto', 'setClaudesPaused', 'claudesGoOn', 'removeClaude', 'hostNote', 'dropNote',
  'hostVoice', 'hostMute', 'dropVoice']);
ipcMain.on('room', (e, action, ...args) => {
  const ctx = ctxOf(e, 'room');
  if (!ctx?.session || !ROOM_ACTIONS.has(action)) return;
  if (detached.has(e.sender.id) && !DETACHED_ROOM.has(action)) return;
  ctx.session[action](...args);
});
listen('voice-piece', (ctx, data) => ctx.session?.voice.say('host', new Uint8Array(data)));
handle('mic', () => (MAC ? systemPreferences.askForMediaAccess('microphone') : true));
handle('feed', (ctx) => ctx.session?.feed());
handle('picture', async (ctx, id) => {
  const p = ctx.session?.images.get(id);
  if (!p) return null;
  const body = await fs.promises.readFile(p.path).catch(() => null);
  return body && `data:image/${path.extname(p.path).slice(1).replace('jpg', 'jpeg')};base64,${body.toString('base64')}`;
});

// ---------- files for the guests ----------

const addFiles = (ctx, paths) => {
  const failed = [];
  for (const p of paths.slice(0, 20)) { try { ctx.session.addFile(p); } catch (e) { failed.push(e.message); } }
  return { added: paths.length - failed.length, error: failed[0] || '' };
};
// What Claude wrote in this session and the guests can't download yet, newest first.
handle('made', (ctx) => {
  const s = ctx.session;
  if (!s) return [];
  const shared = new Set(s.files.map((f) => f.path));
  return [...s.activity.touched].reverse().filter(([p]) => !shared.has(path.resolve(p)) && fs.existsSync(p)).slice(0, 30)
    .map(([p, at]) => ({ path: p, name: s.activity._name(p), at, secret: looksSecret(p) }));
});
handle('share-files', async (ctx, paths) => {
  if (!ctx.session) return null;
  if (!Array.isArray(paths)) {
    const r = await dialog.showOpenDialog(ctx.win, { title: 'Share files with your guests', properties: ['openFile', 'multiSelections'], defaultPath: ctx.session.cwd });
    if (r.canceled) return null;
    paths = r.filePaths;
  }
  return addFiles(ctx, paths.filter((p) => typeof p === 'string'));
});
handle('is-secret', (_ctx, paths) => (Array.isArray(paths) ? paths : []).filter((p) => looksSecret(String(p))).map((p) => path.basename(p)));

const titleOf = (ctx) => ctx.win.getTitle().replace(/ - CookSesh$/, '');
const recapName = (ctx) => `${titleOf(ctx).replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').trim().slice(0, 60) || 'sesh'} recap ${new Date().toLocaleString('sv').slice(0, 16).replace(':', '.')}.md`;
async function writeRecap(ctx, file) {
  const s = ctx.session;
  const title = titleOf(ctx);
  const text = recap({
    title, startedAt: s.startedAt, people: s.everyone(), turns: s.activity.turns, changes: s.activity.changes, files: s.files, notes: s.claudes.notes, talk: s.claudes.talk, chat: s.chat,
  });
  try { await fs.promises.writeFile(file, text); return { file }; } catch (e) { return { error: e.message }; }
}
handle('save-recap', async (ctx, forGuests) => {
  if (!ctx.session) return null;
  const name = recapName(ctx);
  let file;
  if (forGuests || TESTING) {
    const dir = path.join(app.getPath('userData'), 'recaps');
    await fs.promises.mkdir(dir, { recursive: true });
    file = path.join(dir, name);
  } else file = (await dialog.showSaveDialog(ctx.win, { title: 'Save the recap', defaultPath: path.join(app.getPath('documents'), name), filters: [{ name: 'Markdown', extensions: ['md'] }] })).filePath;
  if (!file) return null;
  const r = await writeRecap(ctx, file);
  if (forGuests && r.file) ctx.session.addFile(file);
  return r;
});

listen('screen-frame', (ctx, key, time, data) => ctx.session?.screenFrame(!!key, Number(time), new Uint8Array(data)));

listen('save', (ctx, patch) => {
  const clean = {};
  if (typeof patch?.askFirst === 'boolean') { clean.askFirst = patch.askFirst; ctx.session?.setAskFirst(patch.askFirst); }
  if (typeof patch?.defaultRole === 'string') { clean.defaultRole = patch.defaultRole; ctx.session?.setDefaultRole(patch.defaultRole); }
  if (typeof patch?.name === 'string' && patch.name.trim()) clean.name = patch.name.trim().slice(0, 40);
  if (THEMES.includes(patch?.theme)) nativeTheme.themeSource = clean.theme = patch.theme; // every window follows
  if (patch?.fontSize) clean.fontSize = Math.max(8, Math.min(32, Number(patch.fontSize) || 15));
  for (const k of ['sounds', 'notify', 'updates', 'done']) if (typeof patch?.[k] === 'boolean') clean[k] = patch[k];
  if (typeof patch?.shareChanges === 'boolean') { clean.shareChanges = patch.shareChanges; ctx.session?.setShareChanges(patch.shareChanges); }
  if (typeof patch?.shareUsage === 'boolean') { clean.shareUsage = patch.shareUsage; ctx.session?.setShareUsage(patch.shareUsage); }
  if (typeof patch?.forget === 'string') {
    clean.friends = loadSettings().friends.filter((f) => f.key !== patch.forget);
    for (const c of windows.values()) if (c.session) { c.session.friends = clean.friends; for (const g of c.session.guests.values()) if (g.friend?.key === patch.forget) g.friend.trusted = false; pushState(c); }
  }
  saveSettings(clean);
});
listen('share', (ctx, on) => (on ? startSharing(ctx) : stopSharing(ctx)));
handle('new-link', newLink);
listen('copy', (_ctx, text) => clipboard.writeText(String(text)));
handle('paste', () => clipboard.readText());
listen('open-link', (_ctx, url) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); });

// Everything still in the terminal's memory, as a text file.
handle('save-transcript', async (ctx) => {
  if (!ctx.session) return null;
  const text = ctx.session.transcript();
  const name = `${path.basename(ctx.session.cwd) || 'sesh'} ${new Date().toLocaleString('sv').slice(0, 16).replace(':', '.')}.txt`;
  const file = TESTING ? path.join(app.getPath('userData'), 'transcript.txt') : (await dialog.showSaveDialog(ctx.win, {
    title: 'Save the terminal as text', defaultPath: path.join(app.getPath('documents'), name), filters: [{ name: 'Text', extensions: ['txt'] }],
  })).filePath;
  if (!file) return null;
  try { await fs.promises.writeFile(file, text); return { file }; } catch (e) { return { error: e.message }; }
});
listen('show-file', (_ctx, file) => { if (typeof file === 'string' && fs.existsSync(file)) shell.showItemInFolder(file); });

// ---------- screen sharing: only what the host picked, only for the host's page ----------

handle('screens', async (ctx) => {
  const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 200 } });
  ctx.sources = sources;
  return sources.filter((s) => !s.thumbnail.isEmpty()).map((s) => ({ id: s.id, name: s.name, screen: s.id.startsWith('screen:'), image: s.thumbnail.toDataURL() }));
});
handle('choose-screen', (ctx, id) => { ctx.chosen = ctx.sources?.find((s) => s.id === id) || null; return !!ctx.chosen; });

function guardPermissions() {
  const s = electronSession.defaultSession;
  const fine = new Set(['display-capture', 'media', 'fullscreen', 'clipboard-sanitized-write']);
  s.setPermissionRequestHandler((_wc, permission, cb) => cb(fine.has(permission)));
  s.setDisplayMediaRequestHandler((request, cb) => {
    const ctx = [...windows.values()].find((c) => c.win.webContents.mainFrame === request.frame);
    const video = ctx?.chosen;
    if (ctx) ctx.chosen = null;
    cb(video ? { video } : {});
  });
}

// ---------- app ----------

let update = null; // { version, url } once a newer one is known
async function lookForUpdate() {
  if (TESTING || !app.isPackaged || !loadSettings().updates) return;
  update = await findUpdate(app.getVersion());
  if (update) for (const c of windows.values()) send(c, 'update', update);
}

const launch = parseArgs(process.argv, process.cwd());
if (TESTING) { // tests: a separate profile, and the local port
  app.setPath('userData', process.env.COOKSESH_DATA);
  app.testPort = () => [...windows.values()].map((c) => c.session?.port).find(Boolean);
}
app.setAppUserModelId(APP_ID);
if (!app.requestSingleInstanceLock({ launch })) {
  app.quit();
} else {
  app.on('second-instance', (_e, _argv, _cwd, data) => {
    if (!data?.launch && putAway().length) showPutAway(); // opened again while a session is in the tray
    else openWindow(data?.launch || null);
  });
  app.on('before-quit', () => { quitting = true; });
  // A Mac needs its menu bar, or copy and paste have no keys.
  Menu.setApplicationMenu(MAC ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null);
  app.on('activate', () => { if (putAway().length) showPutAway(); else if (!windows.size) openWindow(null); });
  app.whenReady().then(() => {
    const { theme } = loadSettings();
    nativeTheme.themeSource = THEMES.includes(theme) ? theme : 'light';
    guardPermissions();
    openWindow(launch);
    setTimeout(lookForUpdate, 4000).unref();
  });
  app.on('window-all-closed', quitIfDone);
  app.on('will-quit', () => { windows.forEach(endSession); tunnels.forEach((t) => t.close()); });
}
