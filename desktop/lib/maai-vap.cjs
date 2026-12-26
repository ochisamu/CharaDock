// SPDX-License-Identifier: Apache-2.0
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { EmbeddedTtsModels } = require("./tts-model-download.cjs");
const { suggestsContinuation } = require("../speech-endpoint.js");
const manifest = require("./maai-vap-manifest.json");

const FRAME = 1280; // 80 ms at 16 kHz
const pcm = value => Math.max(-32768, Math.min(32767, Math.round(value * 32768)));

// Neither relative activity nor silence alone means a turn is over. Require
// sustained low individual AND relative activity, and veto recent mic energy.
class TurnPrediction {
  voiced = false;
  quiet = 0;
  low = 0;
  continuing = 0;
  observe(frame) {
    const vad = frame?.vad?.[0], absolute = frame?.p_bins_now?.[0], relative = frame?.p_now?.[0];
    if (![vad, absolute, relative].every(v => Number.isFinite(v) && v >= 0 && v <= 1))
      throw new Error("Invalid MaAI prediction");
    if (vad >= .5) this.voiced = true;
    if (!this.voiced || vad >= .12) {
      this.quiet = this.low = this.continuing = 0;
      return;
    }
    this.quiet++;
    this.low = absolute <= .135 && relative <= .32 ? this.low + 1 : 0;
    // Judge the first pause. In a long silence both probabilities can rise
    // again even after a clear ending, which must not extend that silence.
    if (this.quiet <= 5)
      this.continuing = absolute >= .16 && relative >= .39 ? this.continuing + 1 : 0;
  }
  hint(partial) {
    const unfinished = suggestsContinuation(partial) || /(?:[のをにでがとへ]|えーと|えっと|あのね)[、,，…\s]*$/u.test(partial || "");
    if (this.quiet >= 4 && this.quiet <= 19 && (unfinished || this.continuing >= 3)) return "hold";
    // Leave the ASR one more update for a trailing particle ("予定" → "予定を").
    if (!unfinished && this.quiet >= 6 && this.quiet <= 10 && this.low >= 3) return "finish";
    return null;
  }
}

// Inference is never awaited in the capture path. A single worker is leased
// to one utterance at a time; overlapping clients retain their own endpoint.
class MaaiVap {
  constructor(directory, { getEnabled, fetchImpl, platform, spawnImpl = spawn, onFailure = () => {} } = {}) {
    this.models = new EmbeddedTtsModels(directory, { fetchImpl, platform, models: { [manifest.id]: manifest } });
    Object.assign(this, { getEnabled, spawnImpl, onFailure });
  }
  status() { return this.models.status(manifest.id); }
  download(progress) { return this.models.download(manifest.id, progress); }
  async remove() {
    // Wait for Windows to release mapped model and DLL files.
    const child = this.worker;
    if (child && child.exitCode == null && child.signalCode == null) {
      await new Promise(resolve => {
        const timeout = setTimeout(resolve, 2000);
        child.once("exit", () => { clearTimeout(timeout); resolve(); });
        this.stop();
      });
    } else this.stop();
    return this.models.remove(manifest.id);
  }
  stop() {
    clearTimeout(this.watchdog);
    clearTimeout(this.idle);
    this.active = null;
    const child = this.worker;
    this.worker = null;
    this.ready = false;
    child?.kill();
  }
  fail(reason) {
    this.stop();
    this.retryAfter = Date.now() + 30000;
    this.onFailure(reason);
  }
  prepare() {
    if (this.worker) return true;
    if (Date.now() < this.retryAfter) return false;
    const { executablePath, modelPath, supported, installed } = this.status();
    if (!installed || !supported) return false;
    const child = this.worker = this.spawnImpl(executablePath,
      ["worker", modelPath, "--device", "cpu", "--threads", "4"],
      { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    const failed = () => { if (child === this.worker) this.fail("worker unavailable"); };
    child.once("exit", failed);
    child.on("error", failed);
    child.stdin.on("error", failed);
    child.stdout.on("error", failed);
    let buffer = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", data => {
      if (child !== this.worker) return;
      try {
        buffer += data;
        if (buffer.length > 131072) throw Error();
        let i;
        while ((i = buffer.indexOf("\n")) >= 0 && child === this.worker) {
          const line = buffer.slice(0, i).trim();
          buffer = buffer.slice(i + 1);
          if (line) this.message(JSON.parse(line));
        }
      } catch { failed(); }
    });
    return true;
  }
  message(m) {
    if (m.type === "ready") {
      if (this.ready || m.version !== "0.20.1" || m.protocol !== 4 || m.model?.task !== "turn_taking"
          || m.model.name !== "vap_v3_medium_mc_jp_kyoto" || m.model.frame_samples !== FRAME) throw Error();
      this.ready = true;
      return;
    }
    if (m.type === "fatal" || m.type === "error") throw Error();
    const t = this.active;
    if (!t || m.id !== t.id || m.type !== "prediction") return;
    if (!this.ready || m.seq !== t.received || t.received >= t.sent) throw Error();
    t.prediction.observe(m.frame);
    t.received++;
  }
  write(message) {
    this.worker.stdin.write(JSON.stringify(message) + "\n");
  }
  begin() {
    if (!this.getEnabled?.() || this.active) return null;
    try {
      if (!this.prepare()) return null;
      clearTimeout(this.idle);
      const t = this.active = new VapTurn(this);
      this.write({ type: "turn_taking", id: t.id, sample_rate: 16000 });
      this.watchdog = setTimeout(() => t.close(), 32000);
      this.watchdog.unref();
      return t;
    } catch { this.fail("worker startup"); return null; }
  }
  release(t) {
    if (this.active !== t) return;
    clearTimeout(this.watchdog);
    this.active = null;
    try { this.write({ type: "hang_up", id: t.id }); }
    catch { this.fail("worker shutdown"); return; }
    this.idle = setTimeout(() => this.stop(), 60000);
    this.idle.unref();
  }
}

class VapTurn {
  id = randomUUID();
  prediction = new TurnPrediction();
  sent = 0;
  received = 0;
  offset = 0;
  frame = Buffer.alloc(FRAME * 4);
  quietSamples = 0;
  constructor(engine) { this.engine = engine; }
  close() { this.engine.release(this); }
  get live() { return this.engine.active === this; }
  push(samples, playback) {
    if (!this.live) return;
    // Also check the newest samples, which the asynchronous model hasn't seen.
    for (let start = 0; start < samples.length; start += 320) {
      const end = Math.min(samples.length, start + 320);
      let energy = 0;
      for (let i = start; i < end; i++) {
        energy += samples[i] ** 2;
        this.frame.writeInt16LE(pcm(samples[i]), this.offset * 4);
        this.frame.writeInt16LE(pcm(playback?.[i] || 0), this.offset * 4 + 2);
        if (++this.offset < FRAME) continue;
        if (this.sent - this.received >= (this.received ? 12 : 24)) return this.engine.fail("prediction backlog");
        try {
          this.engine.write({ type: "chunk", id: this.id, seq: this.sent++, pcm: this.frame.toString("base64") });
        } catch { return this.engine.fail("worker input"); }
        this.offset = 0;
      }
      this.quietSamples = energy > (end - start) * .009 ** 2 ? 0 : this.quietSamples + end - start;
    }
  }
  hint(partial) {
    if (!this.live || this.sent - this.received > 2) return null;
    const hint = this.prediction.hint(partial);
    return hint === "finish" && this.quietSamples < 7360 ? null : hint;
  }
}

module.exports = { MaaiVap, TurnPrediction };
