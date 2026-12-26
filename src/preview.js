'use strict';
// Live preview: guests open one local web page of the host, such as the site
// they are building, in their own browser. It gets an address of its own, so
// nothing on that page can reach the room, and only people who were given the
// address with its key can open it. Only the port the host picked is reachable.
const crypto = require('crypto');
const http = require('http');
const net = require('net');

const COOKIE = 'cooksesh_preview';
const ENTRY = 'cooksesh';
const same = (a, b) => { const h = (x) => crypto.createHash('sha256').update(String(x)).digest(); return crypto.timingSafeEqual(h(a), h(b)); };
const cookieOf = (req) => (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) || '';
const page = (text) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>CookSesh preview</title><body style="font:16px system-ui;display:grid;place-content:center;min-height:90vh;text-align:center;color:#22231f;background:#f6f6f3"><p>${text}</p>`;

// Local ports that answer, for the host to choose from.
function answers(port) {
  return new Promise((resolve) => {
    const s = net.connect({ port, host: 'localhost' }, () => { s.destroy(); resolve(true); });
    s.setTimeout(400, () => { s.destroy(); resolve(false); });
    s.on('error', () => resolve(false));
  });
}

function startPreview(port, { secure = true } = {}) {
  const key = crypto.randomBytes(18).toString('base64url');
  const target = `localhost:${port}`;
  const headers = (req) => {
    const h = { ...req.headers, host: target };
    for (const k of Object.keys(h)) if (/^(cf-|x-forwarded-|x-real-ip|cdn-loop)/.test(k)) delete h[k];
    h.cookie = (h.cookie || '').split(/;\s*/).filter((c) => c && !c.startsWith(`${COOKIE}=`)).join('; ');
    if (!h.cookie) delete h.cookie;
    if (h.origin) h.origin = `http://${target}`;
    if (h.referer) h.referer = `http://${target}/`;
    return h;
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const given = url.searchParams.get(ENTRY);
    if (given !== null && same(given, key)) {
      url.searchParams.delete(ENTRY);
      res.writeHead(302, { Location: url.pathname.replace(/^\/{2,}/, '/') + url.search, 'Set-Cookie': `${COOKIE}=${key}; Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).end();
      return;
    }
    if (!same(cookieOf(req), key)) { res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8' }).end(page('Open this preview from the Files tab in CookSesh.')); return; }
    const up = http.request({ port, host: 'localhost', method: req.method, path: req.url, headers: headers(req) }, (r) => {
      const h = { ...r.headers };
      if (h.location) h.location = h.location.replace(new RegExp(`^https?://(localhost|127\\.0\\.0\\.1|\\[::1\\]):${port}`), '') || '/';
      res.writeHead(r.statusCode, h);
      r.pipe(res);
    });
    up.on('error', () => { if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(page(`Nothing is answering on the host's port ${port} right now. Start the page there, then reload.`)); });
    res.on('close', () => up.destroy());
    req.pipe(up);
  });
  // Live reload of dev servers runs over a WebSocket.
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {});
    if (!same(cookieOf(req), key)) { socket.destroy(); return; }
    const up = net.connect({ port, host: 'localhost' }, () => {
      up.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(headers(req)).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
      if (head.length) up.write(head);
      up.pipe(socket).pipe(up);
    });
    up.on('error', () => socket.destroy());
    socket.on('close', () => up.destroy());
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject).listen(0, '127.0.0.1', () => resolve({ port: server.address().port, entry: (base) => `${base}/?${ENTRY}=${key}`, close() { server.closeAllConnections(); server.close(); } }));
  });
}

module.exports = { startPreview, answers };
