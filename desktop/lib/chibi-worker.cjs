// SPDX-License-Identifier: Apache-2.0
// WASM synthesis is synchronous. Keep it off Electron's event loop and USB callbacks.
const { parentPort, workerData } = require("node:worker_threads");
const { pathToFileURL } = require("node:url");
const path = require("node:path");
const fs = require("node:fs/promises");
const { waveDataUrl } = require("./speech-cpp-client.cjs");
const base = pathToFileURL(path.join(__dirname, "../chibi")).href;
const speakers = new Map();

async function openSpeaker(custom) {
  const { load } = await import("chibi-runtime/tts");
  if (!custom) return load("chibi-tts", { base });
  const bytes = await fs.readFile(workerData.kohaku);
  const speaker = await load(bytes, { base });
  if (!speaker.voices.includes("kohaku")) throw new Error("The local Chibi model has no kohaku voice.");
  return speaker;
}

async function render({ id, text, voice, speed }) {
  const custom = voice === "kohaku";
  try {
    let speaker = speakers.get(custom);
    if (!speaker) {
      speaker = await openSpeaker(custom);
      speakers.set(custom, speaker);
    }
    const { audio, sampleRate } = speaker.speak(text, { voice, speed });
    const pcm = Buffer.alloc(audio.length * 2);
    for (let i = 0; i < audio.length; i++) {
      pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(audio[i] * 32768))), i * 2);
    }
    parentPort.postMessage({ id, url: waveDataUrl(pcm, sampleRate) });
  } catch (error) {
    parentPort.postMessage({ id, error: error.message });
  }
}

let queue = Promise.resolve();
parentPort.on("message", request => { queue = queue.then(() => render(request)); });
