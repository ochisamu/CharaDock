// SPDX-License-Identifier: Apache-2.0
// Transport-independent, 16kHz PCM16 admission gate. No ASR or conversation
// side effects until Silero confirms speech. Each device owns its detector.
const { VapDetector } = require("./vap-detector.cjs");
const { createSpeechEndpoint, suggestsContinuation } = require("../speech-endpoint.js");

class DeviceSpeechGate {
  constructor({ createVad, onStart, onChunk, onEnd, onReject = async () => {}, requestEnd = async () => {},
    suppress = () => false, preRollSamples = 8000 }) {
    Object.assign(this, { createVad, onStart, onChunk, onEnd, onReject, requestEnd, suppress, preRollSamples });
    this.current = null;
  }

  cancel() {
    const session = this.current;
    this.current = null;
    if (session) {
      session.vad?.stop();
      session.buffers = [];
    }
  }

  async requestCaptureEnd(session) {
    if (this.current !== session || session.endRequested) return;
    session.endRequested = true;
    if (session.captureControl) {
      // On lost ACK or a stale start the hardware silence limit still applies.
      if (session.endpointNegotiated) await session.captureControl(1).catch(() => {});
    } else await this.requestEnd();
  }

  async begin({ bypass = false, handsfree = false, tap = false, localEndpoint = false, adaptiveEndpoint = false,
    negotiateEndpoint, onBackchannel, allowInterruption, turnEngine, captureControl } = {}) {
    this.cancel();
    const endpoint = localEndpoint && adaptiveEndpoint ? createSpeechEndpoint() : null;
    const session = this.current = { bypass, handsfree, tap, localEndpoint, endpoint, negotiateEndpoint, captureControl,
      allowInterruption, accepted: bypass, buffers: [], buffered: 0, samples: 0, squared: 0, measured: 0 };
    if (handsfree && endpoint && onBackchannel) {
      session.backchannel = { send: onBackchannel, peak: 0, voiced: 0, quiet: 0 };
    }
    session.rejected = !bypass && handsfree && !allowInterruption && this.suppress();
    try {
      if (session.rejected) {
        if (localEndpoint) await this.requestCaptureEnd(session);
        return;
      }
      if (bypass) {
        const admitted = await this.onStart({ handsfree });
        if (this.current === session && admitted === false) this.cancel();
        return admitted;
      }
      const vad = await this.createVad({ tap });
      if (this.current !== session) { vad.stop(); return; }
      session.vad = endpoint && turnEngine ? new VapDetector(vad, turnEngine) : vad;
    } catch (error) {
      if (this.current === session) this.cancel();
      throw error; // Fail closed if the model cannot initialize.
    }
  }

  interruptionPending() {
    const session = this.current;
    return Boolean(session?.allowInterruption && !session.rejected && !session.endRequested &&
      (session.accepted || session.allowInterruption()));
  }

  async forwardLocalSpeech(session, bytes, vad, rms) {
    const partial = await this.onChunk(bytes);
    if (this.current !== session) return true;
    session.partial = partial?.text;
    // Negotiate before the 500 ms firmware watchdog can truncate a pause.
    // Without VAP, only a continuation in the transcript needs a longer wait.
    if (session.endpoint && session.negotiateEndpoint &&
        (session.vad.turn?.live || suggestsContinuation(partial?.text))) {
      const negotiate = session.negotiateEndpoint;
      session.negotiateEndpoint = null;
      session.endpointNegotiated = await negotiate();
      if (!session.endpointNegotiated) session.endpoint = null;
      if (this.current !== session) return true;
    }
    const finish = session.endpoint
      ? session.endpoint.update({
        now: session.measured / 16,
        speaking: vad.detected,
        candidate: vad.segmentComplete,
        partial: partial?.text,
      }) === "finish"
      : vad.segmentComplete;
    if (!finish) {
      this.maybeBackchannel(session, bytes.length / 2, rms, vad, partial?.text);
      return false;
    }
    await this.requestCaptureEnd(session);
    return true;
  }

  maybeBackchannel(session, samples, rms, vad, partial) {
    const cue = session.backchannel;
    if (!cue) return;
    cue.peak = Math.max(cue.peak, rms);
    if (rms >= Math.max(180, cue.peak * 0.20)) {
      cue.voiced += samples;
      cue.quiet = 0;
    } else {
      cue.quiet += samples;
    }
    // Wait for a substantial utterance and a short clause pause. A completed
    // VAD segment is already too late for a listening acknowledgement.
    if (!session.endpointNegotiated || vad.segmentComplete || cue.voiced < 19_200 ||
        cue.quiet < 2_560 || cue.quiet > 6_400 || !suggestsContinuation(partial)) return;
    session.backchannel = null;
    void Promise.resolve().then(() => {
      if (this.current === session && !session.endRequested) return cue.send();
    }).catch(() => {});
  }

  async chunk(bytes) {
    const s = this.current;
    if (!s || s.rejected || s.endRequested) return;
    if (s.bypass) return this.onChunk(bytes);
    if (!bytes.length || bytes.length % 2) { this.cancel(); throw new Error("Invalid device PCM16 audio"); }
    if (s.handsfree && !s.accepted &&
        (s.allowInterruption ? !s.allowInterruption() : this.suppress())) {
      s.rejected = true;
      s.vad?.stop(); s.buffers = [];
      if (s.localEndpoint) await this.requestCaptureEnd(s);
      return;
    }
    s.samples += bytes.length / 2;
    if (s.samples > 16000 * 30) {
      if (!s.accepted) { s.rejected = true; s.vad?.stop(); s.buffers = []; return; }
      // Main's existing accepted-capture limit owns cleanup and user feedback.
      return this.onChunk(bytes);
    }
    if (s.accepted && !s.localEndpoint) return this.onChunk(bytes);
    try {
      // Test at the model window granularity even for large transport chunks.
      for (let offset = 0; offset < bytes.length; offset += 1024) {
        const block = Buffer.from(bytes.subarray(offset, offset + 1024));
        if (!s.accepted) {
          s.buffers.push(block);
          s.buffered += block.length / 2;
          while (s.buffered > this.preRollSamples && s.buffers.length > 1)
            s.buffered -= s.buffers.shift().length / 2;
        }
        const samples = new Float32Array(block.length / 2);
        let squared = 0;
        for (let i = 0; i < samples.length; i++) {
          const pcm = block.readInt16LE(i * 2);
          samples[i] = pcm / 32768;
          squared += pcm * pcm;
        }
        s.squared += squared;
        s.measured += samples.length;
        const rms = Math.sqrt(squared / samples.length);
        const result = s.vad.accept(samples, null, s.partial);
        if (s.accepted) {
          if (await this.forwardLocalSpeech(s, block, result, rms)) return;
          continue;
        }
        if (!result.detected && !result.segmentComplete) continue;
        s.accepted = true;
        if (!s.localEndpoint) s.vad.stop();
        const admitted = await this.onStart(s.allowInterruption
          ? { handsfree: s.handsfree, voiceInterruption: true } : { handsfree: s.handsfree });
        if (this.current !== s) return;
        if (admitted === false) {
          s.accepted = false;
          s.rejected = true;
          s.buffers = [];
          if (s.localEndpoint) await this.requestCaptureEnd(s);
          return;
        }
        const initial = Buffer.concat(s.buffers);
        s.buffers = [];
        if (s.localEndpoint) {
          if (await this.forwardLocalSpeech(s, initial, result, rms)) return;
          continue;
        }
        await this.onChunk(initial);
        if (this.current !== s) return;
        if (offset + block.length < bytes.length) await this.onChunk(bytes.subarray(offset + block.length));
        return;
      }
      if (s.localEndpoint && !s.accepted && s.samples >= (s.tap ? 80_000 : 24_000)) {
        await this.requestCaptureEnd(s);
      }
    } catch (error) {
      if (this.current === s) this.cancel();
      throw error;
    }
  }

  async end() {
    const s = this.current;
    this.current = null; // Reply may be slow; it must not own the next candidate.
    if (!s) return;
    s.vad?.stop(); s.buffers = [];
    if (s.accepted) return this.onEnd();
    return this.onReject(s.rejected ? "suppressed" : "non-speech", {
      durationMs: Math.round(s.samples / 16), rms: s.measured ? Math.round(Math.sqrt(s.squared / s.measured)) : 0,
    });
  }
}

module.exports = { DeviceSpeechGate };
