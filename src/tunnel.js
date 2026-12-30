'use strict';
// Gives the local server a temporary public https address through a Cloudflare
// quick tunnel. No account, no router or firewall changes.
const { EventEmitter } = require('events');
const { spawn } = require('child_process');
const { randomBytes } = require('crypto');
const systemDns = require('dns').promises;
const { Resolver } = systemDns;
const http = require('http');
const https = require('https');
const path = require('path');

const EXE = path.join(__dirname, '..', 'bin', process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');
const START_TIMEOUT = 60_000;
// Cloudflare can take many minutes to publish the name of a new link
// (cloudflare/cloudflared#1835). The link is good, and a new one would start the
// wait over, so this one is kept.
const PUBLISH_TIMEOUT = 40 * 60_000;
const SLOW_AFTER = 20_000;
const SERVICE = 'https://api.trycloudflare.com/tunnel';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Why the link tool gave up, read from what it printed. "kind" tells the caller
// how patient to be: a service that is busy needs a real pause before the next
// try, because asking again at once only keeps it busy.
function whyItFailed(log) {
  if (/no such host|network is unreachable|no route to host|connectex|dial tcp/i.test(log)) {
    return failure('offline', "Can't reach the internet. Check your connection.");
  }
  if (/failed to (request|unmarshal) quick Tunnel|Too Many Requests|error code: 10\d\d/i.test(log)) {
    return failure('busy', "The link service isn't answering right now. That usually passes within a few minutes.");
  }
  return failure('', 'Could not create a link. Check your internet connection.');
}
const failure = (kind, text) => Object.assign(new Error(text), { kind });

// Asks the link service for a new address. cloudflared can do this itself, but
// it gives the whole exchange 15 seconds and may spend them on an address of the
// service that this network can't reach. Here every address gets its turn.
function requestLink(service = SERVICE, { lookup, perAddress = 3000, timeout = 45_000 } = {}) {
  return new Promise((resolve, reject) => {
    const req = (service.startsWith('https:') ? https : http).request(service, {
      method: 'POST', headers: { 'content-type': 'application/json', 'content-length': 0 }, agent: false,
      autoSelectFamily: true, autoSelectFamilyAttemptTimeout: perAddress, ...(lookup && { lookup }),
    }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { body += d; });
      res.on('error', fail);
      res.on('end', () => {
        clearTimeout(timer);
        let ok = false;
        try { ok = res.statusCode === 200 && !!JSON.parse(body).result?.hostname; } catch { /* not an answer we can use */ }
        if (ok) return resolve(body);
        const e = whyItFailed(`failed to request quick Tunnel: status ${res.statusCode}`);
        // Too many new links from this network: the service says how long that lasts.
        const seconds = Number(res.headers['retry-after']);
        if (res.statusCode === 429 && seconds > 0) {
          e.message = 'The link service only allows so many new links in a short time, and this network has used them up for now.';
          e.waitMs = Math.min(seconds, 3600) * 1000;
        }
        reject(e);
      });
    });
    const timer = setTimeout(() => req.destroy(failure('busy', 'The link service did not respond in time.')), timeout);
    function fail(e) {
      clearTimeout(timer);
      reject(e.kind ? e : failure('offline', "Can't reach the link service. Check your internet connection."));
    }
    req.on('error', fail);
    req.end();
  });
}

// Hands that answer to cloudflared, which asks for it as if this were the service.
async function handOver(answer) {
  const secret = `/${randomBytes(16).toString('hex')}`;
  const server = http.createServer((req, res) => {
    const right = req.method === 'POST' && req.url === `${secret}/tunnel`;
    res.writeHead(right ? 200 : 404, { 'content-type': 'application/json', connection: 'close' });
    res.end(right ? answer : '');
    if (right) server.close();
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { service: `http://127.0.0.1:${server.address().port}${secret}`, close: () => server.close() };
}

class Tunnel extends EventEmitter {
  // Resolves with the public URL once it really answers.
  async open(port) {
    let url = null;
    for (let i = 0; !url; i++) {
      // One quick second go covers a hiccup. Anything with a known cause goes
      // back to the caller, which waits properly before trying again.
      try { url = await this._launch(port); } catch (e) { if (this.closed || e.fatal || e.kind || i === 1) throw e; await sleep(1000); }
    }
    await this._waitUntilReachable(url);
    if (this.closed) throw new Error('Cancelled');
    this.ready = true;
    return url;
  }

  async _launch(port) {
    const answer = await requestLink();
    if (this.closed) throw new Error('Cancelled');
    const relay = await handOver(answer);
    try { return await this._run(port, relay.service); } finally { relay.close(); }
  }

  _run(port, service) {
    return new Promise((resolve, reject) => {
      const child = spawn(EXE, ['tunnel', '--no-autoupdate', '--quick-service', service, '--url', `http://127.0.0.1:${port}`], {
        windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
      });
      this.child = child;
      let log = '';
      let url = null;
      let connected = false;
      const timer = setTimeout(() => { reject(failure('busy', 'The link service did not respond in time.')); this.close(); }, START_TIMEOUT);
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (d) => {
        if (url && connected) return;
        log = (log + d).slice(-20_000);
        url ??= (log.match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/) || [null])[0];
        connected ||= /Registered tunnel connection/.test(log);
        if (url && connected) { clearTimeout(timer); resolve(url); }
      });
      child.on('error', (e) => {
        clearTimeout(timer);
        // Running from source before "npm run setup" fetched it.
        reject(e.code === 'ENOENT' ? Object.assign(new Error('The link tool is missing. Run "npm run setup" once, then try again.'), { fatal: true }) : e);
      });
      child.on('exit', () => {
        clearTimeout(timer);
        this.gone = true;
        reject(whyItFailed(log));
        if (this.ready && !this.closed) this.emit('lost');
      });
    });
  }

  // Only checks the link once Cloudflare's own name servers list it. Asking any
  // sooner, or asking the home router, gets "no such address" remembered for a
  // while and breaks the link for everyone on the Wi-Fi.
  async _waitUntilReachable(url) {
    const from = Date.now();
    let slow = false;
    while (Date.now() - from < PUBLISH_TIMEOUT && !this.closed) {
      if (this.gone) throw failure('busy', 'The connection to the link service was lost.');
      if (!slow && Date.now() - from > SLOW_AFTER) { slow = true; this.emit('slow'); }
      if (await this._published(new URL(url).hostname)) return;
      await sleep(slow ? 3000 : 500);
    }
    this.close();
    throw new Error('The link was created but could not be reached. Try again.');
  }

  async _published(host) {
    if (!this.dns) { this.dns = new Resolver({ timeout: 1500, tries: 1 }); this.dns.setServers(await nameServers()); }
    this.ips ??= await this.dns.resolve4(host).catch(() => null);
    // Some networks can reach only some of the addresses; one is enough.
    return !!this.ips && Promise.any(this.ips.map((ip) => probe(host, ip))).catch(() => false);
  }

  // Leaves just enough time for guests to be told that sharing has stopped.
  closeSoon() {
    this.closed = true;
    return sleep(1500).then(() => this.close());
  }

  close() {
    this.closed = true;
    if (this.child && this.child.exitCode === null) this.child.kill();
  }
}

async function nameServers() {
  try {
    const names = await systemDns.resolveNs('trycloudflare.com');
    const found = (await Promise.all(names.map((n) => systemDns.resolve4(n).catch(() => [])))).flat();
    if (found.length) return found;
  } catch { /* use the public resolver below */ }
  return ['1.1.1.1', '1.0.0.1'];
}

function probe(host, ip) {
  return new Promise((resolve, reject) => {
    const req = https.get({ host: ip, servername: host, headers: { Host: host }, path: '/', timeout: 2500 }, (res) => {
      res.resume();
      if (res.statusCode === 200 || res.statusCode === 403) resolve(true); else reject(new Error(`status ${res.statusCode}`));
    });
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.on('error', reject);
  });
}

// Stands in for the link service in tests, so they don't depend on it (or use
// it up): the "public" address is this computer. "busy:2" fails twice first;
// "busy:1:9000" also makes the app wait 9 seconds before its next try.
class LocalTunnel extends EventEmitter {
  constructor(plan = '') { super(); this.plan = plan; }
  async open(port) {
    await sleep(120);
    if (this.closed) throw new Error('Cancelled');
    if (this.plan === 'slow') { this.emit('slow'); await sleep(4000); if (this.closed) throw new Error('Cancelled'); }
    const [, kind, times] = this.plan.match(/^(busy|offline):(\d+)(?::\d+)?$/) || [];
    if (kind && LocalTunnel.failed < Number(times)) { LocalTunnel.failed++; throw whyItFailed(kind === 'busy' ? 'failed to request quick Tunnel' : 'no such host'); }
    this.ready = true;
    return `http://127.0.0.1:${port}`;
  }
  closeSoon() { this.closed = true; return sleep(50); }
  close() { this.closed = true; }
}
LocalTunnel.failed = 0;

module.exports = { Tunnel, LocalTunnel, whyItFailed, requestLink };
