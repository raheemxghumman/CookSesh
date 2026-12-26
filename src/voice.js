'use strict';
// Voice chat. Each speaker sends small pieces of sound; everyone else gets them
// with one byte in front that says who is talking. Nothing is kept, and nobody
// is heard before they join and allow their microphone.
const MAX_PIECE = 4000;
const BEHIND = 60_000; // bytes waiting for a slow listener before pieces are skipped

class Voice {
  constructor(room) { this.room = room; this.in = new Map(); } // id -> { n, name, muted, ws }

  _enter(id, name, ws) {
    const used = new Set([...this.in.values()].map((v) => v.n));
    let n = 0;
    while (used.has(n)) n++;
    this.in.set(id, { n, name, ws, muted: false });
    this.room._changed();
  }
  join(id, name, ws) {
    this.in.get(id)?.ws?.close();
    this._enter(id, name, ws);
    ws.on('close', () => { if (this.in.get(id)?.ws === ws) this.leave(id); });
    ws.extra = (m) => { if (m.t === 'mute') this.mute(id, m.on); };
    ws.bytes = (d) => this.say(id, d);
  }
  joinHost() { if (!this.in.has('host')) this._enter('host', this.room.hostName, null); }
  leave(id) {
    const v = this.in.get(id);
    if (!v) return;
    this.in.delete(id);
    v.ws?.close();
    this.room._changed();
  }
  mute(id, on) { const v = this.in.get(id); if (v && v.muted !== !!on) { v.muted = !!on; this.room._changed(); } }
  say(id, piece) {
    const v = this.in.get(id);
    const now = Date.now();
    if (!v || v.muted || !piece?.byteLength || piece.byteLength > MAX_PIECE) return;
    // At most 60 pieces a second: far more than speech needs.
    if (now - (v.since || 0) > 1000) { v.since = now; v.count = 0; }
    if (++v.count > 60) return;
    const packet = Buffer.alloc(1 + piece.byteLength);
    packet[0] = v.n;
    packet.set(piece, 1);
    for (const [other, o] of this.in) {
      if (other === id) continue;
      if (other === 'host') this.room.emit('voice', packet);
      else if (o.ws?.readyState === 1 && o.ws.bufferedAmount < BEHIND) o.ws.send(packet, { binary: true, compress: false });
    }
  }
  clear() { for (const id of [...this.in.keys()]) this.leave(id); }
  state() { return [...this.in].map(([id, v]) => ({ id: id === 'host' ? 'host' : id, n: v.n, name: v.name, muted: v.muted })); }
}
module.exports = { Voice };
