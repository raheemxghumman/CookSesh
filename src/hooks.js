'use strict';
// Claude Code reports "prompt sent", "reply finished" and "closed" to this small
// local server, so prompts can take turns without guessing from the screen.
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');

const EVENTS = ['UserPromptSubmit', 'Stop', 'StopFailure', 'Interrupt', 'SessionEnd'];

function startHooks(dir, onEvent) {
  const secret = `/${crypto.randomBytes(24).toString('base64url')}`;
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== secret) { res.writeHead(404).end(); return; }
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (d) => { if (body.length < 2_000_000) body += d; });
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end('{}');
      try { onEvent(JSON.parse(body)); } catch { /* not ours */ }
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject).listen(0, '127.0.0.1', () => {
      const hooks = [{ hooks: [{ type: 'http', url: `http://127.0.0.1:${server.address().port}${secret}`, timeout: 5 }] }];
      const file = path.join(dir, `claude-hooks-${crypto.randomBytes(6).toString('hex')}.json`);
      fs.writeFileSync(file, JSON.stringify({ hooks: Object.fromEntries(EVENTS.map((e) => [e, hooks])) }));
      server.unref();
      resolve({ file, url: hooks[0].hooks[0].url, close() { server.close(); fs.rm(file, { force: true }, () => {}); } });
    });
  });
}

module.exports = { startHooks };
