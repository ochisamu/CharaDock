// SPDX-License-Identifier: Apache-2.0
// WASM decoding is synchronous. Keep the model in one worker, with independent
// listener state per recording (the desktop, Link and devices can overlap).
const { parentPort, workerData } = require("node:worker_threads");
const fs = require("node:fs/promises");
const { createHash } = require("node:crypto");

async function prepare() {
  const { load } = await import("chibi-runtime/asr");
  const bytes = await fs.readFile(workerData.path);
  if (createHash("sha256").update(bytes).digest("hex") !== workerData.sha256) {
    throw new Error("Chibi ASR のモデルが破損しています。アプリを再インストールしてください。");
  }
  const recognizer = await load(bytes);
  const listeners = new Map();
  function release(key) {
    const entry = listeners.get(key);
    listeners.delete(key);
    entry?.listener.free();
  }
  function add(entry, json) {
    const { utterances, partial } = JSON.parse(json);
    for (const utterance of utterances) entry.text += utterance.text;
    return entry.text + partial;
  }
  parentPort.on("message", ({ id, key, op, pcm }) => {
    try {
      if (op === "cancel" || op === "replay") release(key);
      if (op === "cancel") return;
      if (!listeners.has(key)) listeners.set(key, { listener: recognizer.listen(), text: "" });
      const entry = listeners.get(key);
      let text = "";
      if (pcm?.length) text = add(entry, entry.listener.push(pcm));
      if (op !== "push") {
        add(entry, entry.listener.finish());
        text = entry.text;
        release(key);
      }
      parentPort.postMessage({ id, text });
    } catch (error) {
      release(key);
      parentPort.postMessage({ id, error: error.message });
    }
  });
  parentPort.postMessage({ id: 0 });
}
prepare().catch(error => parentPort.postMessage({ id: 0, error: error.message }));
