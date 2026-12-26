'use strict';
// Cloud sessions of Claude Code, and some company networks, only reach the
// internet through a proxy named in HTTPS_PROXY. Node does not use it by itself.
const http = require('http');
const https = require('https');
const tls = require('tls');

function proxyFor(host, env = process.env) {
  const proxy = env.HTTPS_PROXY || env.https_proxy;
  if (!proxy || /^(localhost|127\.|\[?::1)/.test(host)) return null;
  const skip = String(env.NO_PROXY || env.no_proxy || '').split(',').map((s) => s.trim().replace(/^\*?\./, '')).filter(Boolean);
  if (skip.some((s) => s === '*' || host === s || host.endsWith(`.${s}`))) return null;
  try { return new URL(/^\w+:\/\//.test(proxy) ? proxy : `http://${proxy}`); } catch { return null; }
}

class ProxyAgent extends https.Agent {
  constructor(proxy) { super(); this.proxy = proxy; }
  createConnection(options, done) {
    const { proxy } = this;
    const to = `${options.host}:${options.port || 443}`;
    const headers = { host: to };
    if (proxy.username) headers['proxy-authorization'] = `Basic ${Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString('base64')}`;
    const req = (proxy.protocol === 'https:' ? https : http).request({ host: proxy.hostname, port: proxy.port || (proxy.protocol === 'https:' ? 443 : 80), method: 'CONNECT', path: to, headers, agent: false, timeout: 15_000 });
    req.on('connect', (res, socket) => {
      if (res.statusCode !== 200) { socket.destroy(); done(Object.assign(new Error(`The network of this session does not allow ${options.host}.`), { blocked: options.host })); return; }
      done(null, tls.connect({ ...options, socket, servername: options.servername || options.host }));
    });
    req.on('timeout', () => req.destroy(new Error('The proxy did not answer.')));
    req.on('error', done);
    req.end();
  }
}
// What to pass as `agent` for an address, or undefined to go there directly.
const agentFor = (url) => { const u = new URL(url); const p = /^(https|wss):$/.test(u.protocol) && proxyFor(u.hostname); return p ? new ProxyAgent(p) : undefined; };

module.exports = { agentFor, proxyFor };
