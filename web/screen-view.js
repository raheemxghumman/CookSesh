'use strict';
// Guest side: shows the host's screen on a canvas. Uses its own connection so
// video can never slow the terminal down.
/* global VideoDecoder, EncodedVideoChunk */
class ScreenView {
  constructor(canvas, url, hello) {
    Object.assign(this, { canvas, url, hello, count: 0 });
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.open = true;
    this._connect();
  }
  _connect() {
    const ws = this.ws = new WebSocket(this.url);
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', kind: 'screen', ...this.hello() }));
    ws.onmessage = (e) => (typeof e.data === 'string' ? this._control(JSON.parse(e.data)) : this._frame(e.data));
    ws.onclose = () => { if (this.open && ws === this.ws) setTimeout(() => this.open && this._connect(), 1500); };
  }
  _control(m) {
    if (m.t !== 'cfg') return;
    this.cfg = m;
    this.count = 0;
    this._decoder();
  }
  _decoder() {
    if (this.decoder && this.decoder.state !== 'closed') this.decoder.close();
    this.started = false;
    const decoder = this.decoder = new VideoDecoder({
      output: (frame) => {
        if (this.canvas.width !== frame.displayWidth || this.canvas.height !== frame.displayHeight) {
          this.canvas.width = frame.displayWidth;
          this.canvas.height = frame.displayHeight;
        }
        this.ctx.drawImage(frame, 0, 0);
        frame.close();
        this.canvas.dataset.frames = Number(this.canvas.dataset.frames || 0) + 1;
      },
      error: () => { if (this.open && decoder === this.decoder) this.ws.close(); }, // starts over with a full picture
    });
    decoder.configure({ codec: this.cfg.codec, codedWidth: this.cfg.w, codedHeight: this.cfg.h, optimizeForLatency: true });
  }
  _frame(buf) {
    this.ws.send(JSON.stringify({ t: 'ack', n: ++this.count }));
    const v = new DataView(buf);
    const key = v.getUint8(0) === 1;
    if (!this.decoder || (!this.started && !key)) return;
    this.started = true;
    this.decoder.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: v.getFloat64(1), data: new Uint8Array(buf, 9) }));
  }
  close() {
    this.open = false;
    this.ws.close();
    if (this.decoder && this.decoder.state !== 'closed') this.decoder.close();
  }
  static get supported() { return 'VideoDecoder' in window; }
}
