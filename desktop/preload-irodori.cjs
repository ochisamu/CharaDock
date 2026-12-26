// SPDX-License-Identifier: Apache-2.0
const fs = require("node:fs/promises");
const { ipcRenderer } = require("electron");
const { wavDataUrl } = require("./lib/supertonic-tts.cjs");
function resample48k(input, sampleRate) {
  if (sampleRate === 48000) return input;
  const length = Math.max(1, Math.round(input.length * 48000 / sampleRate));
  const output = new Float32Array(length);
  const ratio = sampleRate / 48000;
  for (let i = 0; i < length; i++) {
    const position = i * ratio, left = Math.floor(position), right = Math.min(input.length - 1, left + 1);
    const fraction = position - left;
    output[i] = input[left] * (1 - fraction) + input[right] * fraction;
  }
  return output;
}

ipcRenderer.on("irodori:convertReference", async (_event, request = {}) => {
  const requestId = String(request.requestId || "");
  try {
    const bytes = await fs.readFile(String(request.sourcePath || ""));
    if (bytes.length > 100 * 1024 * 1024) throw new Error("参照音声は100MB以内にしてください。");
    const source = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const audioContext = new AudioContext({ sampleRate: 48000 });
    try {
      const decoded = await audioContext.decodeAudioData(source);
      if (decoded.duration < .4) throw new Error("参照音声が短すぎます。1秒以上の明瞭な音声を使用してください。");
      const maxSeconds = 120;
      if (decoded.duration > maxSeconds) throw new Error(`参照音声は${maxSeconds}秒以内にしてください。`);
      const mono = new Float32Array(decoded.length);
      for (let channel = 0; channel < decoded.numberOfChannels; channel += 1) {
        const samples = decoded.getChannelData(channel);
        for (let index = 0; index < samples.length; index += 1) mono[index] += samples[index] / decoded.numberOfChannels;
      }
      const converted = resample48k(mono, decoded.sampleRate);
      ipcRenderer.send("irodori:referenceConverted", {
        requestId,
        audioDataUrl: wavDataUrl(converted, 48000),
      });
    } finally {
      await audioContext.close();
    }
  } catch (error) {
    ipcRenderer.send("irodori:referenceConverted", { requestId, error: String(error?.message || error) });
  }
});

window.addEventListener("DOMContentLoaded", () => {
  ipcRenderer.send("irodori:ready");
});
