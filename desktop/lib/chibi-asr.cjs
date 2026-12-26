// SPDX-License-Identifier: Apache-2.0
const { Worker } = require("node:worker_threads");
const fs = require("node:fs");
const path = require("node:path");

const { file: FILE } = require("chibi-runtime").resolve("chibi-asr:int8");
const directory = path.join(__dirname, "../chibi");

class ChibiAsr {
  constructor() {
    this.file = path.join(directory, "chibi-asr", FILE.file);
    this.pending = new Map();
    this.counter = 0;
  }
  installed() {
    const stat = fs.lstatSync(this.file, { throwIfNoEntry: false });
    return Boolean(stat?.isFile() && stat.size === FILE.size);
  }
  stop(error = new Error("Chibi ASR を停止しました。")) {
    const worker = this.worker;
    this.worker = null;
    this.ready = null;
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    this.pending.clear();
    worker?.terminate();
  }
  waitFor(id) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.stop(new Error("Chibi ASR がタイムアウトしました。")), 30000);
      this.pending.set(id, { resolve, reject, timer });
    });
  }
  prepare() {
    if (this.ready) return this.ready;
    const worker = new Worker(path.join(__dirname, "chibi-asr-worker.cjs"), {
      workerData: { path: this.file, sha256: FILE.sha256 },
    });
    this.worker = worker;
    this.ready = this.waitFor(0);
    worker.on("message", ({ id, text, error }) => {
      if (worker !== this.worker) return;
      if (id === 0 && error) return this.stop(new Error(error));
      const request = this.pending.get(id);
      if (!request) return;
      this.pending.delete(id);
      clearTimeout(request.timer);
      if (error) request.reject(new Error(error));
      else request.resolve(text);
    });
    worker.on("error", error => { if (this.worker === worker) this.stop(error); });
    worker.on("exit", () => { if (this.worker === worker) this.stop(); });
    return this.ready;
  }
  recording() {
    const worker = this.worker;
    const key = ++this.counter;
    return (op, samples) => {
      if (op === "cancel") {
        if (worker && worker === this.worker) worker.postMessage({ op, key });
        return;
      }
      if (!worker || worker !== this.worker) throw new Error("Chibi ASR を再開してください。");
      const id = ++this.counter;
      const pcm = samples && Int16Array.from(samples, x => Math.max(-32768, Math.min(32767, Math.round(x * 32768))));
      worker.postMessage({ op, key, id, pcm }, pcm ? [pcm.buffer] : []);
      return this.waitFor(id);
    };
  }
}
module.exports = { ChibiAsr, CHIBI_ASR_BYTES: FILE.size };
