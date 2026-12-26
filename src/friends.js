'use strict';
// Trusted friends skip the knock. A friend is a key made in their own browser
// (or by the Claude Code plugin); its private half never leaves that device.
// The proof they show is a signature over this room and its current address, so
// a host who receives one can't use it to get into anybody else's room.
const { subtle } = globalThis.crypto;
const MAX_FRIENDS = 100;
const RULE = { name: 'ECDSA', hash: 'SHA-256' };
const CURVE = { name: 'ECDSA', namedCurve: 'P-256' };
const bytes = (s) => Buffer.from(String(s), 'base64url');

const claim = (roomId, url) => new TextEncoder().encode(`cooksesh-friend:${roomId}:${url}`);

// Resolves to the friend's key when the proof holds, or null.
async function verify(proof, where) {
  try {
    if (!where?.id || !where.url || typeof proof?.key !== 'string' || typeof proof.sig !== 'string') return null;
    const raw = bytes(proof.key);
    const sig = bytes(proof.sig);
    if (raw.length !== 65 || sig.length !== 64) return null;
    const key = await subtle.importKey('raw', raw, CURVE, false, ['verify']);
    return await subtle.verify(RULE, key, sig, claim(where.id, where.url)) ? raw.toString('base64url') : null;
  } catch { return null; }
}

function setFriend(list, friend, on = true) {
  const rest = list.filter((f) => f.key !== friend.key);
  return on ? [{ key: friend.key, name: friend.name, role: friend.role || '', at: Date.now() }, ...rest].slice(0, MAX_FRIENDS) : rest;
}

module.exports = { verify, claim, setFriend, RULE, CURVE };
