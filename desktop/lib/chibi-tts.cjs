// SPDX-License-Identifier: Apache-2.0
const fs = require("node:fs");
const path = require("node:path");
const { Worker } = require("node:worker_threads");

const voices = ["mio", "yamato", "kohaku"];
function normalizeChibiVoice(value) {
  return voices.includes(value) ? value : "mio";
}
function normalizeChibiSpeed(value) {
  return Math.max(0.7, Math.min(1.4, Number(value) || 1));
}

class ChibiTts {
  constructor(modelDirectory) {
    this.kohaku = path.join(modelDirectory, "chibi-tts", "kohaku-int4.gguf");
    this.pending = new Map();
    this.requestId = 0;
    this.worker = null;
  }
  availableVoices() {
    return fs.existsSync(this.kohaku) ? voices.slice() : voices.slice(0, 2);
  }
  async speak(text, voice, speed) {
    if (!this.availableVoices().includes(voice)) throw new Error("Chibi TTS の音声モデルが見つかりません。");
    if (!this.worker) {
      const worker = new Worker(path.join(__dirname, "chibi-worker.cjs"), {
        workerData: { kohaku: this.kohaku },
      });
      this.worker = worker;
      worker.on("message", ({ id, error, url }) => {
        const request = this.pending.get(id);
        if (!request) return;
        clearTimeout(request.timer);
        this.pending.delete(id);
        if (error) request.reject(new Error(error));
        else request.resolve(url);
      });
      worker.on("error", error => { if (this.worker === worker) this.stop(error); });
      worker.on("exit", () => { if (this.worker === worker) this.stop(); });
    }
    const id = ++this.requestId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.stop(new Error("Chibi TTS timed out.")), 30000);
      this.pending.set(id, { resolve, reject, timer });
      this.worker.postMessage({ id, text, voice, speed: normalizeChibiSpeed(speed) });
    });
  }
  stop(error = new Error("Chibi TTS stopped.")) {
    const worker = this.worker;
    this.worker = null;
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    this.pending.clear();
    return worker?.terminate();
  }
}
module.exports = { ChibiTts, normalizeChibiVoice, normalizeChibiSpeed };
