/** Microphone samples -> 20 ms frames at 16 kHz (averaged down, never aliased up). */
class Mic extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / 16_000;
    this.frame = new Float32Array(320);
    this.filled = 0;
    this.sum = 0;
    this.count = 0;
    this.position = 0;
  }

  process([input]) {
    const samples = input[0];
    if (!samples) return true;
    for (const sample of samples) {
      this.sum += sample;
      this.count += 1;
      this.position += 1;
      if (this.position < this.step) continue;
      this.position -= this.step;
      this.frame[this.filled++] = this.sum / this.count;
      this.sum = 0;
      this.count = 0;
      if (this.filled === 320) {
        this.port.postMessage(this.frame, [this.frame.buffer]);
        this.frame = new Float32Array(320);
        this.filled = 0;
      }
    }
    return true;
  }
}
registerProcessor("mic", Mic);
