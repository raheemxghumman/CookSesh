'use strict';
// Voice chat for the host window and the guest page. The sound goes the same way
// as everything else in the room, so it works wherever the room does.
/* global AudioEncoder, AudioDecoder, AudioData, EncodedAudioChunk */
const RATE = 48000;
const OPUS = { codec: 'opus', sampleRate: RATE, numberOfChannels: 1 };
const LEAD = 0.09; // seconds of sound kept ready, against small hiccups

class VoiceChat {
  // send(bytes) passes a piece on; onTalk(n) says who is talking (-1: you).
  constructor({ send, onTalk, onEnd }) { Object.assign(this, { send, onTalk, onEnd, on: false, muted: false, speakers: new Map() }); }

  static async supported() {
    if (typeof AudioEncoder === 'undefined' || typeof AudioDecoder === 'undefined' || !navigator.mediaDevices?.getUserMedia) return false;
    return AudioEncoder.isConfigSupported({ ...OPUS, bitrate: 28_000 }).then((r) => r.supported, () => false);
  }

  // The browser asks the person for the microphone here.
  async start() {
    if (this.on) return;
    this.on = true;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
      this.audio = new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' });
      await this.audio.audioWorklet.addModule('voice-worklet.js');
      if (!this.on) throw new Error('left');
      this.encoder = new AudioEncoder({
        output: (chunk) => { const d = new Uint8Array(chunk.byteLength); chunk.copyTo(d); if (this.on && !this.muted) this.send(d); },
        error: () => this.stop(),
      });
      this.encoder.configure({ ...OPUS, bitrate: 28_000 });
      const mic = new AudioWorkletNode(this.audio, 'mic', { numberOfOutputs: 0 });
      let at = 0;
      let quiet = 99;
      mic.port.onmessage = ({ data }) => {
        if (!this.on || this.muted) return;
        const loud = Math.sqrt(data.reduce((s, x) => s + x * x, 0) / data.length) > 0.006;
        quiet = loud ? 0 : quiet + 1;
        if (loud) this.onTalk(-1);
        if (quiet > 25) return; // nobody is speaking: send nothing
        this.encoder.encode(new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: data.length, numberOfChannels: 1, timestamp: at, data }));
        at += 20_000;
      };
      this.audio.createMediaStreamSource(this.stream).connect(mic);
      this.stream.getAudioTracks()[0].addEventListener('ended', () => this.stop());
    } catch (e) {
      this.stop();
      throw e.message === 'left' ? e : new Error(e.name === 'NotAllowedError' ? 'The microphone is blocked. Allow it for this page, then try again.' : e.name === 'NotFoundError' ? 'No microphone was found.' : 'The microphone could not be started.');
    }
  }
  mute(on) { this.muted = !!on; }

  // A piece from the room: one byte says who, the rest is their sound.
  hear(packet) {
    if (!this.on || !this.audio) return;
    const d = new Uint8Array(packet);
    const n = d[0];
    let s = this.speakers.get(n);
    if (!s) {
      s = { next: 0, at: 0 };
      s.decoder = new AudioDecoder({ output: (sound) => this._play(s, sound), error: () => this.speakers.delete(n) });
      s.decoder.configure(OPUS);
      this.speakers.set(n, s);
    }
    s.decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: s.at, data: d.subarray(1) }));
    s.at += 20_000;
    this.onTalk(n);
  }
  _play(s, sound) {
    if (!this.on) { sound.close(); return; }
    const buffer = this.audio.createBuffer(1, sound.numberOfFrames, sound.sampleRate);
    sound.copyTo(buffer.getChannelData(0), { planeIndex: 0, format: 'f32-planar' });
    sound.close();
    const now = this.audio.currentTime;
    if (s.next < now) s.next = now + LEAD; // they just started talking
    if (s.next > now + 0.6) return; // too far behind: drop a little to catch up
    const out = this.audio.createBufferSource();
    out.buffer = buffer;
    out.connect(this.audio.destination);
    out.start(s.next);
    s.next += buffer.duration;
  }

  stop() {
    if (!this.on) return;
    this.on = false;
    this.muted = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    if (this.encoder && this.encoder.state !== 'closed') this.encoder.close();
    for (const s of this.speakers.values()) if (s.decoder.state !== 'closed') s.decoder.close();
    this.speakers.clear();
    this.audio?.close().catch(() => {});
    this.stream = this.audio = this.encoder = null;
    this.onEnd();
  }
}
