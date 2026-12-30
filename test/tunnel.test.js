'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { Tunnel, requestLink } = require('../src/tunnel');

const ANSWER = JSON.stringify({ success: true, result: { id: 'x', hostname: 'some-words.trycloudflare.com', secret: 's' } });
async function service(t, answer) {
  const asked = [];
  const server = http.createServer((req, res) => { asked.push(`${req.method} ${req.url}`); answer(res); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  return { asked, url: `http://link.test:${server.address().port}/tunnel` };
}
// 192.0.2.1 is reserved for documentation: nothing ever answers there.
const addresses = (...list) => (_host, options, cb) => (options.all ? cb(null, list.map((address) => ({ address, family: 4 }))) : cb(null, list[0], 4));

test('a dead address of the link service does not stop the link', async (t) => {
  const s = await service(t, (res) => res.end(ANSWER));
  const body = await requestLink(s.url, { lookup: addresses('192.0.2.1', '127.0.0.1'), perAddress: 300, timeout: 8000 });
  assert.equal(JSON.parse(body).result.hostname, 'some-words.trycloudflare.com');
  assert.deepEqual(s.asked, ['POST /tunnel']); // asked once, so only one link is used up
});

test('a limit on new links is waited out for as long as the service says', async (t) => {
  const s = await service(t, (res) => { res.writeHead(429, { 'retry-after': '1678' }); res.end('error code: 1015'); });
  await assert.rejects(requestLink(s.url, { lookup: addresses('127.0.0.1') }), (e) => e.kind === 'busy' && e.waitMs === 1_678_000);
});

test('no way to the link service is reported as such, in good time', async () => {
  await assert.rejects(requestLink('http://link.test:9/tunnel', { lookup: addresses('192.0.2.1'), perAddress: 300, timeout: 1500 }), (e) => ['busy', 'offline'].includes(e.kind));
});

test('an answer that is not a link counts as busy', async (t) => {
  const s = await service(t, (res) => res.end('<html>'));
  await assert.rejects(requestLink(s.url, { lookup: addresses('127.0.0.1') }), (e) => e.kind === 'busy' && !e.waitMs);
});

test('a link that is published late is kept, not swapped for a new one', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const tunnel = new Tunnel();
  let links = 0;
  let asked = 0;
  let slow = 0;
  tunnel._launch = async () => { links++; return 'https://some-words.trycloudflare.com'; };
  tunnel._published = async () => ++asked > 200; // comes about ten minutes later
  tunnel.on('slow', () => { slow++; });
  let url = null;
  tunnel.open(1).then((u) => { url = u; });
  let minutes = 0;
  for (; !url && minutes < 40; minutes += 1 / 60) { t.mock.timers.tick(1000); for (let i = 0; i < 6; i++) await Promise.resolve(); }
  assert.equal(url, 'https://some-words.trycloudflare.com');
  assert.ok(minutes > 5, `it waited ${minutes.toFixed(1)} minutes`);
  assert.deepEqual([links, slow], [1, 1]);
});

test('a tunnel that dies while its link is not out yet is reported, so a new one can start', async () => {
  const tunnel = new Tunnel();
  tunnel._launch = async () => 'https://some-words.trycloudflare.com';
  tunnel._published = async () => { tunnel.gone = true; return false; };
  await assert.rejects(tunnel.open(1), (e) => e.kind === 'busy');
});
