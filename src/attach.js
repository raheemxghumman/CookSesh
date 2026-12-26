'use strict';
// Sharing a Claude Code chat that is already running in some other window.
//
// Claude keeps a small file about each running chat and a log of the chat
// itself. The first tells us which chats are open and where; the log tells us
// about prompts, replies and changed files. The picture and the typing go
// through bin/console-link.exe, which joins that window's console (Windows
// only). Nothing in the window is restarted, and closing the share only lets go.
const { EventEmitter } = require('events');
const { execFile, spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const EXE = path.join(__dirname, '..', 'bin', 'console-link.exe');
const claudeDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const CAN_ATTACH = process.platform === 'win32';

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const sessionInfo = (pid) => readJson(path.join(claudeDir(), 'sessions', `${pid}.json`));

function parents() {
  if (!CAN_ATTACH) return Promise.resolve(new Map());
  return new Promise((resolve) => execFile(EXE, ['--parents'], { windowsHide: true, timeout: 4000 }, (_err, out) => {
    resolve(new Map(String(out || '').trim().split('\n').map((l) => l.trim().split(' ').map(Number))));
  }));
}

// The chats open right now, newest first, without the ones CookSesh itself runs.
async function runningChats() {
  let names = [];
  try { names = fs.readdirSync(path.join(claudeDir(), 'sessions')); } catch { /* Claude never ran here */ }
  const up = await parents();
  const ours = (pid) => { for (let i = 0; pid && i < 12; i++) { if (pid === process.pid) return true; pid = up.get(pid); } return false; };
  return names.filter((n) => /^\d+\.json$/.test(n)).map((n) => readJson(path.join(claudeDir(), 'sessions', n)))
    .filter((s) => s && Number.isInteger(s.pid) && s.cwd && (s.kind || 'interactive') === 'interactive' && alive(s.pid) && !ours(s.pid))
    .sort((a, b) => (b.promptedAt || b.startedAt || 0) - (a.promptedAt || a.startedAt || 0))
    .map((s) => ({ pid: s.pid, sessionId: s.sessionId, cwd: s.cwd, name: String(s.name || '').slice(0, 90), busy: s.status === 'busy', at: s.promptedAt || s.startedAt || 0 }));
}

// ---------- the window ----------

// Behaves like the terminal process session.js normally starts.
class Console extends EventEmitter {
  constructor(server, socket, cols, rows) { super(); Object.assign(this, { server, socket, cols, rows, early: [] }); }
  onData(fn) { this.on('data', fn); this.early?.forEach(fn); this.early = null; }
  onExit(fn) { this.on('exit', fn); }
  onSize(fn) { this.on('size', fn); }
  _line(line) {
    if (line.startsWith('o ')) {
      const d = Buffer.from(line.slice(2), 'base64').toString('utf8');
      if (this.early) this.early.push(d); else this.emit('data', d);
    } else if (line.startsWith('s ')) {
      [this.cols, this.rows] = line.slice(2).split(' ').map(Number);
      this.emit('size', this.cols, this.rows);
    } else if (line.startsWith('x ')) this._over();
  }
  _over() { if (this.over) return; this.over = true; this.socket.destroy(); this.server.close(); this.emit('exit', { exitCode: 0 }); }
  write(d) { if (!this.over) this.socket.write(`i ${Buffer.from(String(d)).toString('base64')}\n`); }
  resize() { /* the window decides its own size */ }
  pause() {}
  resume() {}
  kill() { if (!this.over) { this.over = true; this.socket.end('q\n'); this.server.close(); } }
}

function launch(args, admin) {
  if (!admin) return spawn(EXE, args, { windowsHide: true, stdio: 'ignore' });
  // Windows asks the person at the computer. The arguments hold only letters, digits, "-" and "_".
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return spawn(ps, ['-NoProfile', '-NonInteractive', '-Command',
    `Start-Process -Verb RunAs -FilePath '${EXE.replace(/'/g, "''")}' -ArgumentList '${args.join(' ')}'`], { windowsHide: true, stdio: 'ignore' });
}

// Resolves to a Console, or fails with .kind 'denied' when that window belongs
// to an administrator and this app does not (try again with admin = true).
function openConsole(pid, { admin = false } = {}) {
  if (!CAN_ATTACH) return Promise.reject(new Error('Sharing a window that is already open works on Windows only.'));
  if (!Number.isInteger(pid) || pid <= 0) return Promise.reject(new Error('That chat is gone.'));
  const name = `cooksesh-${crypto.randomBytes(12).toString('hex')}`;
  const secret = crypto.randomBytes(18).toString('hex');
  return new Promise((resolve, reject) => {
    let done = false;
    const fail = (message, kind) => { if (done) return; done = true; clearTimeout(timer); server.close(); reject(Object.assign(new Error(message), { kind })); };
    const server = net.createServer((socket) => {
      let known = false;
      let buf = '';
      let view = null;
      socket.setEncoding('utf8');
      socket.on('error', () => {});
      socket.on('close', () => { if (view) view._over(); });
      socket.on('data', (d) => {
        buf += d;
        const lines = buf.split('\n');
        buf = lines.pop();
        for (const line of lines) {
          if (!known) { known = line === `h ${secret}`; if (!known) { socket.destroy(); return; } continue; }
          if (view) { view._line(line); continue; }
          if (line.startsWith('s ')) {
            const [cols, rows] = line.slice(2).split(' ').map(Number);
            view = new Console(server, socket, cols, rows);
            if (done) { view.kill(); return; }
            done = true;
            clearTimeout(timer);
            resolve(view);
          } else if (line === 'x denied') fail('That window runs as administrator.', 'denied');
          else if (line.startsWith('x ')) fail('That window could not be opened. It may just have been closed.');
        }
      });
    });
    const timer = setTimeout(() => fail(admin ? 'Windows did not get permission, so that window was not shared.' : 'That window did not answer.'), admin ? 60_000 : 9000);
    server.on('error', (e) => fail(e.message));
    server.listen(`\\\\.\\pipe\\${name}`, () => {
      const child = launch([name, secret, String(pid)], admin);
      child.on('error', (e) => fail(e.message));
      child.on('exit', (code) => { if (admin && code) fail('Windows did not get permission, so that window was not shared.'); });
    });
  });
}

// ---------- the chat log ----------

const textOf = (content) => (typeof content === 'string' ? content : (content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n'));

// Turns lines of the log into the same events Claude's hooks send (hooks.js).
class LogReader {
  constructor(onEvent) { this.onEvent = onEvent; this.last = ''; this.command = ''; this.tools = new Map(); }
  line(raw) {
    let j;
    try { j = JSON.parse(raw); } catch { return; }
    if (j.isSidechain || j.isMeta || j.isCompactSummary) return;
    const at = Date.parse(j.timestamp) || Date.now();
    const base = { session_id: j.sessionId, at };
    const content = j.message?.content;
    if (j.type === 'user' && j.toolUseResult && Array.isArray(content)) {
      const use = this.tools.get(content.find((c) => c.type === 'tool_result')?.tool_use_id);
      if (use && typeof j.toolUseResult === 'object') this.onEvent({ ...base, hook_event_name: 'PostToolUse', tool_name: use.name, tool_input: use.input, tool_response: j.toolUseResult });
    } else if (j.type === 'user' && content && !(Array.isArray(content) && content.some((c) => c.type === 'tool_result'))) {
      const text = textOf(content).trim();
      if (text.startsWith('[Request interrupted')) this.over('Interrupt', base);
      // A typed command. Some start a turn, some (such as /clear) do not: that shows in what follows.
      else if (/^<command-(name|message)>/.test(text)) this.command = `${/<command-name>([^<]*)/.exec(text)?.[1] || ''} ${/<command-args>([^<]*)/.exec(text)?.[1] || ''}`.trim();
      else if (text && !/^<[a-z-]+>/.test(text)) {
        this.command = ''; this.open = true; this.last = ''; this.onEvent({ ...base, hook_event_name: 'UserPromptSubmit', prompt: text }); }
    } else if (j.type === 'assistant' && Array.isArray(content)) {
      if (this.command && !this.open) { this.open = true; this.last = ''; this.onEvent({ ...base, hook_event_name: 'UserPromptSubmit', prompt: this.command }); }
      this.command = '';
      for (const c of content) if (c.type === 'tool_use') { this.tools.set(c.id, { name: c.name, input: c.input }); if (this.tools.size > 200) this.tools.delete(this.tools.keys().next().value); }
      const text = textOf(content).trim();
      if (text) this.last = text;
      if (text && j.message.stop_reason === 'end_turn') this.over('Stop', base);
    } else if (j.type === 'system' && j.subtype === 'turn_duration') this.over('Stop', base);
  }
  over(name, base) {
    if (!this.open) return;
    this.open = false;
    this.onEvent({ ...base, hook_event_name: name, last_assistant_message: this.last });
  }
}

function logFile(sessionId) {
  if (!/^[0-9a-f-]{36}$/i.test(sessionId || '')) return null;
  const root = path.join(claudeDir(), 'projects');
  try { return fs.readdirSync(root).map((d) => path.join(root, d, `${sessionId}.jsonl`)).find((f) => fs.existsSync(f)) || null; } catch { return null; }
}

// Follows the chat of one running Claude. onEvent gets hook-like events, with
// .past set for what happened before the share began.
class ChatLog {
  constructor(pid, onEvent, { every = 400, info = sessionInfo } = {}) {
    Object.assign(this, { pid, onEvent, info });
    this._look(true);
    this.timer = setInterval(() => this._look(), every);
    this.timer.unref();
  }
  _look(first = false) {
    if (this.reading) return;
    const s = alive(this.pid) ? this.info(this.pid) : null;
    if (!s) { this.close(); this.onEvent({ hook_event_name: 'SessionEnd', reason: 'exit' }); return; }
    const file = s.sessionId === this.sessionId ? this.file || logFile(s.sessionId) : logFile(s.sessionId);
    if (s.sessionId !== this.sessionId) {
      Object.assign(this, { sessionId: s.sessionId, pos: 0, rest: Buffer.alloc(0) });
      this.reader = new LogReader((e) => this.onEvent(this.past ? { ...e, past: true } : e));
    }
    this.file = file;
    if (!file) return;
    this._read(first);
  }
  _read(first) {
    let size;
    try { ({ size } = fs.statSync(this.file)); } catch { return; }
    if (size <= this.pos) return;
    const from = first ? Math.max(0, size - 3_000_000) : this.pos; // enough for the last few turns
    this.reading = true;
    this.past = first;
    fs.createReadStream(this.file, { start: from, end: size - 1 }).on('data', (d) => {
      const all = Buffer.concat([this.rest, d]);
      const end = all.lastIndexOf(10);
      this.rest = Buffer.from(all.subarray(end + 1));
      if (end >= 0) for (const l of all.toString('utf8', 0, end).split('\n')) if (l) this.reader.line(l);
    }).on('close', () => { this.pos = size; this.reading = false; this.past = false; }).on('error', () => {});
  }
  close() { clearInterval(this.timer); }
}

module.exports = { runningChats, openConsole, ChatLog, LogReader, CAN_ATTACH };
