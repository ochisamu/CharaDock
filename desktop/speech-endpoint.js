// SPDX-License-Identifier: Apache-2.0
(function exposeSpeechEndpoint(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else if (root) root.CharaDockSpeechEndpoint = api;
})(typeof globalThis === "object" ? globalThis : this, function() {
  "use strict";

  const CONTINUATION_GRACE_MS = 450;

  function suggestsContinuation(value) {
    const text = String(value || "").trim();
    if (!text || /[。.!！？?]["'」』）)\s]*$/u.test(text)) return false;
    const tail = text.replace(/[、,，…‥\s]+$/u, "");
    return /(?:けど|けれど(?:も)?|ですが|ますが|ので|からといって|といえば|について(?:は|の)?|に関して(?:は|の)?|たとえば|例えば|それから|それと|あとは)$/u.test(tail)
      || /(?:^|\s)(?:and|because|but|although|such as|for example|as for|in order to)$/iu.test(tail);
  }

  // The caller still owns the capture, clock, native VAD and final decode.
  // A partial only decides whether to wait at a candidate boundary.
  function createSpeechEndpoint() {
    let deadline = null;
    return {
      reset() { deadline = null; },
      update({ now, speaking = false, candidate = false, partial = "" }) {
        if (speaking && !candidate) {
          const waiting = deadline !== null;
          deadline = null;
          return waiting ? "resumed" : "wait";
        }
        if (deadline === null) {
          if (!candidate) return "wait";
          if (!suggestsContinuation(partial)) return "finish";
          deadline = now + CONTINUATION_GRACE_MS;
        }
        if (now < deadline) return "hold";
        deadline = null;
        return "finish";
      },
    };
  }

  function createListeningCue() {
    let voiced = 0;
    let quiet = 0;
    let peak = 0;
    let sent = false;
    return {
      reset() { voiced = quiet = peak = 0; sent = false; },
      observe({ samples, rms, partial, motionWithoutText = false }) {
        if (sent) return null;
        peak = Math.max(peak, rms);
        if (rms >= Math.max(180 / 32768, peak * .20)) {
          voiced += samples;
          quiet = 0;
        } else quiet += samples;
        const continuation = suggestsContinuation(partial);
        if (quiet > 6400 || (continuation ? voiced < 19200 || quiet < 2560
          : !motionWithoutText || partial || voiced < 28800 || quiet < 3520)) return null;
        sent = true;
        return { voice: continuation };
      },
    };
  }

  function createPlaybackEchoGate() {
    // At 4 kHz, 1800 reference samples cover 450 ms of render/capture delay.
    // Compare a high-passed mic frame to the recent PCM sent to the speaker.
    const history = new Float32Array(1800);
    let length = 0;
    let observedMs = 0;
    return {
      reset() { length = observedMs = 0; },
      filter(samples, reference, { requireVoice = true } = {}) {
        const size = Math.min(reference.length, history.length);
        const offset = Math.max(0, length + size - history.length);
        history.copyWithin(0, offset, length);
        length -= offset;
        history.set(reference.subarray(reference.length - size), length);
        length += size;
        observedMs += size / 4;

        let energy = 0;
        for (const sample of samples) energy += sample * sample;
        const silence = () => new Float32Array(samples.length);
        if (requireVoice && (observedMs < 120 || energy < samples.length * .009 ** 2)) return silence();
        const count = Math.floor(samples.length / 4);
        if (count < 24 || length < count) return requireVoice ? silence() : samples;
        const mic = new Float32Array(count);
        let micEnergy = 0;
        let previous = 0;
        for (let i = 0; i < count; i += 1) {
          const j = i * 4;
          const average = (samples[j] + samples[j + 1] + samples[j + 2] + samples[j + 3]) / 4;
          if (i) mic[i] = average - previous;
          previous = average;
          micEnergy += mic[i] * mic[i];
        }
        if (!micEnergy) return samples;
        for (let start = 0; start + count <= length; start += 1) {
          let dot = 0;
          let refEnergy = 0;
          for (let i = 1; i < count; i += 2) {
            const value = history[start + i] - history[start + i - 1];
            dot += value * mic[i];
            refEnergy += value * value;
          }
          if (refEnergy > .000004 && dot * dot > .15 * micEnergy * refEnergy) return silence();
        }
        return samples;
      },
    };
  }

  return Object.freeze({ createSpeechEndpoint, createListeningCue, createPlaybackEchoGate,
    suggestsContinuation, CONTINUATION_GRACE_MS });
});
