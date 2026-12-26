'use strict';
// Keeps a room's short link pointing at wherever the room is right now.
const crypto = require('crypto');
const { SITE } = require('./config');
const { code, lock } = require('../shared/box');

const newRoom = () => ({ id: code(6), pass: code(8), owner: crypto.randomBytes(24).toString('base64url') });
const linkFor = (room) => `${SITE}/${room.id}#${room.pass}`;

async function call(room, method, body) {
  const res = await fetch(`${SITE}/api/room/${room.id}`, {
    method, headers: { 'content-type': 'application/json', authorization: `Bearer ${room.owner}` },
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`The room service answered ${res.status}`);
}

// url is null while the host is not sharing.
async function publish(room, url) {
  const box = await lock(room.id, room.pass, { url, v: 2 }); // v 2: this app understands proofs from trusted friends
  for (let i = 0; ; i++) {
    try { return await call(room, 'PUT', { box }); } catch (e) {
      if (i === 2) throw e;
      await new Promise((r) => setTimeout(r, 600 * (i + 1)));
    }
  }
}
const retire = (room) => call(room, 'DELETE');

module.exports = { newRoom, linkFor, publish, retire };
