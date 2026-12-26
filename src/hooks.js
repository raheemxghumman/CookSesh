'use strict';
// Claude Code reports "prompt sent", "file changed", "reply finished" and
// "closed" to this small local server, so prompts can take turns without
// guessing from the screen. The same server gives the host's Claude the room's
// tools (MCP): talking to other Claudes, the notes board, offering files.
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { TOOLS, HOST_TOOLS, READ_ONLY, answer } = require('../shared/claude-tools');

const EVENTS = ['UserPromptSubmit', 'Stop', 'StopFailure', 'Interrupt', 'SessionEnd'];
const EDITS = 'Write|Edit|MultiEdit|NotebookEdit|Bash|PowerShell';
const PLUGIN = path.join(__dirname, '..', 'plugin');
const MAX_BODY = 16_000_000; // an edit of a big file comes with the whole file
// A folder in the way permission rules want it: //c/Users/... on Windows, //home/... elsewhere.
const ruleFor = (dir) => `Read(/${path.resolve(dir).replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`)}/**)`;
const key = () => `/${crypto.randomBytes(24).toString('base64url')}`;

// The plugin's commands, for the Claude this app starts. Without the plugin's own
// server and hooks: that Claude has the room's tools from here.
function commandsOnly(dir) {
  const to = path.join(dir, 'claude-plugin');
  const { mcpServers: _m, ...about } = JSON.parse(fs.readFileSync(path.join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8'));
  fs.mkdirSync(path.join(to, '.claude-plugin'), { recursive: true });
  fs.writeFileSync(path.join(to, '.claude-plugin', 'plugin.json'), JSON.stringify(about));
  // Joining somebody else's room is not for a Claude that sits in one already.
  fs.cpSync(path.join(PLUGIN, 'skills'), path.join(to, 'skills'), { recursive: true, filter: (f) => !/[\\/](join|leave)$/.test(f) });
  return to;
}

// pictures: the folder with what guests attach; Claude may read it without asking.
// onStatus: gets what Claude Code tells its status line (limits, cost). Nothing is drawn there.
function startHooks(dir, onEvent, onTool = null, { pictures = '', onStatus = null } = {}) {
  const [events, tools, status] = [key(), key(), key()];
  const read = (req, fn) => {
    const parts = [];
    let size = 0;
    req.on('data', (d) => { size += d.length; if (size <= MAX_BODY) parts.push(d); });
    req.on('end', () => { let m = null; try { m = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { /* not ours */ } fn(m); });
  };
  const server = http.createServer((req, res) => {
    const json = (status, body) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(body === undefined ? undefined : JSON.stringify(body));
    if (req.url === tools && onTool) {
      if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }).end(); return; }
      read(req, async (m) => {
        const r = m && await answer(m, { tools: [...TOOLS, ...HOST_TOOLS], call: onTool });
        if (r) json(200, r); else json(m ? 202 : 400);
      });
      return;
    }
    if (req.method === 'POST' && onStatus && req.url === status) { read(req, (m) => { res.writeHead(200).end(); try { if (m) onStatus(m); } catch { /* only figures */ } }); return; }
    if (req.method !== 'POST' || req.url !== events) { res.writeHead(404).end(); return; }
    read(req, (m) => { json(200, {}); try { if (m) onEvent(m); } catch { /* not worth stopping Claude for */ } });
  });
  server.requestTimeout = 0; // a tool may wait minutes for another Claude's answer
  return new Promise((resolve, reject) => {
    server.once('error', reject).listen(0, '127.0.0.1', () => {
      const base = `http://127.0.0.1:${server.address().port}`;
      const hook = { type: 'http', url: base + events, timeout: 5 };
      const id = crypto.randomBytes(6).toString('hex');
      const file = path.join(dir, `claude-hooks-${id}.json`);
      const mcpFile = onTool && path.join(dir, `claude-tools-${id}.json`);
      fs.writeFileSync(file, JSON.stringify({
        ...(onTool ? { permissions: { allow: [...READ_ONLY.map((t) => `mcp__cooksesh__${t}`), ...(pictures ? [ruleFor(pictures)] : [])] } } : {}),
        ...(onStatus ? { statusLine: { type: 'command', command: `${process.platform === 'win32' ? 'curl.exe' : 'curl'} -s --data-binary "@-" ${base}${status}` } } : {}),
        hooks: { ...Object.fromEntries(EVENTS.map((e) => [e, [{ hooks: [hook] }]])), PostToolUse: [{ matcher: EDITS, hooks: [hook] }] },
      }));
      if (mcpFile) fs.writeFileSync(mcpFile, JSON.stringify({ mcpServers: { cooksesh: { type: 'http', url: base + tools, timeout: 600_000 } } }));
      let pluginDir = null;
      try { if (onTool) pluginDir = commandsOnly(dir); } catch { /* the room works without commands */ }
      server.unref();
      resolve({ file, mcpFile, pluginDir, url: hook.url, toolsUrl: base + tools, close() { server.closeAllConnections(); server.close(); for (const f of [file, mcpFile]) if (f) fs.rm(f, { force: true }, () => {}); } });
    });
  });
}

module.exports = { startHooks, ruleFor };
