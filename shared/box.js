'use strict';
// Used by the app and by the join page. A room's current address is locked with
// the room password, so the site that stores it cannot read it, and a wrong
// password is noticed right in the browser.
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // nothing that looks like something else
const ROUNDS = 200_000;
const enc = new TextEncoder();
const subtle = () => globalThis.crypto.subtle;

const clean = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const pretty = (s) => { const c = clean(s); const n = c.length <= 6 ? 3 : 4; return c.length > n ? `${c.slice(0, n)}-${c.slice(n)}` : c; };

function code(length) {
  let out = '';
  while (out.length < length) {
    for (const b of globalThis.crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (b < 248 && out.length < length) out += ALPHABET[b % 31]; // 248 = 8 * 31, so no letter is favoured
    }
  }
  return out;
}

const to64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const from64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function keyFor(id, pass) {
  const base = await subtle().importKey('raw', enc.encode(clean(pass)), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(`cooksesh:${clean(id)}`), iterations: ROUNDS },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function lock(id, pass, value) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle().encrypt({ name: 'AES-GCM', iv }, await keyFor(id, pass), enc.encode(JSON.stringify(value)));
  return `${to64(iv)}.${to64(ct)}`;
}

// Resolves to null when the password is wrong.
async function unlock(id, pass, box) {
  try {
    const [iv, ct] = box.split('.').map(from64);
    return JSON.parse(new TextDecoder().decode(await subtle().decrypt({ name: 'AES-GCM', iv }, await keyFor(id, pass), ct)));
  } catch { return null; }
}

module.exports = { clean, pretty, code, lock, unlock };
