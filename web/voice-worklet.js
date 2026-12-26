// Collects the microphone's sound into pieces of 20 ms.
class Mic extends AudioWorkletProcessor {
  constructor() { super(); this.piece = new Float32Array(960); this.n = 0; }
  process([[sound]]) {
    if (!sound) return true;
    for (const x of sound) {
      this.piece[this.n++] = x;
      if (this.n === 960) { this.port.postMessage(this.piece); this.n = 0; }
    }
    return true;
  }
}
registerProcessor('mic', Mic);
