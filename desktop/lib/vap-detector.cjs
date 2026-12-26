// SPDX-License-Identifier: Apache-2.0
// Keep the native detector and its normal endpoint running in parallel.
// Buffer only a short lead-in until Silero admits actual speech.
class VapDetector {
  constructor(vad, engine) {
    this.vad = vad;
    this.engine = engine;
    this.clear();
  }
  clear() {
    this.turn?.close();
    this.turn = null;
    this.active = false;
    this.pending = false;
    this.merged = false;
    this.blocks = [];
    this.length = 0;
  }
  reset() { this.clear(); return this.vad.reset(); }
  stop() { this.clear(); return this.vad.stop(); }
  accept(samples, playback, partial = "") {
    const result = this.vad.accept(samples);
    if (!(samples instanceof Float32Array) || !samples.length || samples.length > 32768) return result;
    if (!this.active) {
      this.blocks.push({ samples, playback });
      this.length += samples.length;
      while (this.length - this.blocks[0].samples.length >= 8000) this.length -= this.blocks.shift().samples.length;
      if (!result.detected && !result.segmentComplete) return result;
      this.active = true;
      this.turn = this.engine.begin();
      for (const block of this.blocks) this.turn?.push(block.samples, block.playback);
    } else {
      this.blocks.push({ samples });
      this.length += samples.length;
      this.turn?.push(samples, playback);
    }
    if (this.pending && result.detected && !result.segmentComplete) {
      this.pending = false;
      this.merged = true;
    }
    const hint = this.turn?.hint(partial);
    const complete = this.pending || result.segmentComplete;
    if (this.length < 320000 && !complete && hint !== "finish") return result;
    if (complete && this.length < 320000 && hint === "hold" && !this.pending) {
      this.pending = true;
      this.deadline = this.length + 7200;
    }
    if (this.pending && this.turn.live && this.length < this.deadline) {
      return { detected: true, segmentComplete: false, segmentSamples: null };
    }
    if (result.segmentComplete && !this.merged && !this.pending) {
      this.clear();
      return result;
    }
    // Early endpoints and merged segments must include the full ordered PCM.
    const segmentSamples = new Float32Array(this.length);
    let offset = 0;
    for (const { samples: block } of this.blocks) {
      segmentSamples.set(block, offset);
      offset += block.length;
    }
    this.reset();
    return { detected: false, segmentComplete: true, segmentSamples };
  }
}
module.exports = { VapDetector };
