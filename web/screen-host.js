'use strict';
// Host only: turns the chosen screen or window into small video pieces.
/* global app, MediaStreamTrackProcessor, VideoEncoder, VideoFrame */
class ScreenShare {
  constructor(onEnd) { this.onEnd = onEnd; }

  async start(id) {
    if (!await app.chooseScreen(id)) throw new Error('That window is gone. Pick another one.');
    this.stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { max: 15 } }, audio: false });
    const [track] = this.stream.getVideoTracks();
    track.contentHint = 'detail';
    track.addEventListener('ended', () => this.stop());
    this.active = true;
    this.encoder = new VideoEncoder({
      output: (chunk) => {
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        app.screenFrame(chunk.type === 'key', chunk.timestamp, data);
      },
      error: () => this.stop(),
    });
    this._pump(new MediaStreamTrackProcessor({ track }).readable.getReader());
  }

  async _pump(reader) {
    this.reader = reader;
    while (this.active) {
      const { value: frame, done } = await reader.read().catch(() => ({ done: true }));
      if (done || !frame) break;
      if (!this.active) { frame.close(); break; }
      this._encode(frame);
      this.last?.close();
      this.last = frame; // a still screen sends no frames, so keep one for late joiners
    }
    this.stop();
  }

  _encode(frame) {
    const scale = Math.min(1, 1920 / frame.displayWidth, 1200 / frame.displayHeight);
    const w = Math.max(2, Math.round(frame.displayWidth * scale / 2) * 2);
    const h = Math.max(2, Math.round(frame.displayHeight * scale / 2) * 2);
    if (w !== this.w || h !== this.h) {
      Object.assign(this, { w, h, wantKey: true });
      this.encoder.configure({ codec: 'vp8', width: w, height: h, bitrate: 3_500_000, framerate: 15, latencyMode: 'realtime' });
      app.room('startScreen', { codec: 'vp8', w, h });
    }
    if (this.encoder.encodeQueueSize > 4 && !this.wantKey) return;
    this.encoder.encode(frame, { keyFrame: !!this.wantKey });
    this.wantKey = false;
  }

  key() {
    if (!this.active) return;
    this.wantKey = true;
    if (!this.last || this.keyTimer) return;
    this.keyTimer = setTimeout(() => {
      this.keyTimer = null;
      if (!this.active || !this.wantKey || !this.last) return;
      const again = new VideoFrame(this.last, { timestamp: this.last.timestamp + (this.nudge = (this.nudge || 0) + 1) });
      this._encode(again);
      again.close();
    }, 120);
  }

  stop() {
    if (!this.active) return;
    this.active = false;
    this.stream.getTracks().forEach((t) => t.stop());
    this.reader?.cancel().catch(() => {});
    if (this.encoder.state !== 'closed') this.encoder.close();
    this.last?.close();
    this.last = null;
    app.room('stopScreen');
    this.onEnd();
  }
}
