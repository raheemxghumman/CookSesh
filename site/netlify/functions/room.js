// Remembers where each room is right now. The address arrives already locked
// with the room password, so this service (and anyone reading it) can't open it.
import { getStore } from '@netlify/blobs';

const LIFETIME = 30 * 24 * 60 * 60 * 1000;
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const sha = async (s) => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))).toString('hex');

export default async (req, context) => {
  const id = context.params.id;
  if (!/^[2-9A-HJKMNP-Z]{6}$/.test(id)) return json(404, { error: 'no such room' });
  const store = getStore({ name: 'rooms', consistency: 'strong' });
  const saved = await store.get(id, { type: 'json' });
  const room = saved && Date.now() - saved.at < LIFETIME ? saved : null;

  if (req.method === 'GET') return room?.box ? json(200, { box: room.box, at: room.at }) : json(404, { error: 'no such room' });

  // Only the app that made the room may move or close it.
  const owner = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
  if (!/^[\w-]{32}$/.test(owner)) return json(401, { error: 'not allowed' });
  const hash = await sha(owner);
  if (room && room.owner !== hash) return json(403, { error: 'not allowed' });

  if (req.method === 'DELETE') {
    if (room) await store.setJSON(id, { owner: hash, box: null, at: Date.now() }); // kept, so nobody else can take the ID
    return json(200, { ok: true });
  }
  if (req.method === 'PUT') {
    let box;
    try { ({ box } = JSON.parse(await req.text())); } catch { /* refused just below */ }
    if (typeof box !== 'string' || !/^[\w-]{16}\.[\w-]{20,800}$/.test(box)) return json(400, { error: 'bad box' });
    if (room && !room.box) return json(410, { error: 'this room was closed' });
    const value = { owner: hash, box, at: Date.now() };
    if (saved) await store.setJSON(id, value);
    else if (!(await store.setJSON(id, value, { onlyIfNew: true })).modified) return json(409, { error: 'try again' });
    return json(200, { ok: true });
  }
  return json(405, { error: 'not allowed' });
};

export const config = { path: '/api/room/:id', rateLimit: { windowLimit: 180, windowSize: 60, aggregateBy: ['ip', 'domain'] } };
