// SPDX-License-Identifier: Apache-2.0
const { WebSocket } = require("ws");

const HARU_SAMPLE_RATE = 24_000;
const MAX_INPUT_BYTES = HARU_SAMPLE_RATE * 2 * 1.5;

function openHaruDialogue(origin, { onAudio, onEnd }) {
  const socket = new WebSocket(origin.replace("http:", "ws:") + "/v1/dialogue", {
    origin, handshakeTimeout: 10_000, maxPayload: 64 * 1024,
  });
  let frameBytes = 0;
  let receivedFirstFrame = false;
  let outstandingBytes = 0;
  let caption = "";
  let closed = false;
  let resolveReady, rejectReady;
  const ready = new Promise((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  const timer = setTimeout(() => finish("Haru 4B dialogue startup timed out."), 30_000);

  function finish(message = "") {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    socket.terminate();
    if (!frameBytes) rejectReady(new Error(message || "Haru 4B was stopped."));
    onEnd(message);
  }

  socket.once("open", () => socket.send(JSON.stringify({ type: "start", sample_rate: HARU_SAMPLE_RATE })));
  socket.on("error", () => finish("Haru 4B could not connect to the local speech engine."));
  socket.on("close", () => finish("Haru 4B lost its connection to the local speech engine."));
  socket.on("message", (data, binary) => {
    if (closed) return;
    if (binary) {
      if (!frameBytes || data.length !== frameBytes) return finish("Haru 4B returned an invalid audio frame.");
      if (receivedFirstFrame) outstandingBytes = Math.max(0, outstandingBytes - frameBytes);
      receivedFirstFrame = true;
      onAudio(data, caption);
      caption = "";
      return;
    }

    let event;
    try { event = JSON.parse(data.toString("utf8")); }
    catch { return finish("Haru 4B returned an invalid dialogue event."); }
    if (event?.type === "started") {
      if (frameBytes || event.sample_rate !== HARU_SAMPLE_RATE ||
        !Number.isInteger(event.frame_samples) || event.frame_samples < 1 || event.frame_samples > HARU_SAMPLE_RATE) {
        return finish("Haru 4B returned an unsupported audio format.");
      }
      clearTimeout(timer);
      frameBytes = event.frame_samples * 2;
      resolveReady();
    } else if (event?.type === "text") {
      if (typeof event.text === "string") caption = (caption + event.text).slice(0, 1024);
    } else if (event?.type === "end") {
      finish();
    } else if (event?.type === "error") {
      finish(String(event.error?.message || "Haru 4B could not continue the conversation.").slice(0, 500));
    }
  });

  return {
    ready,
    append(pcm) {
      if (closed || !frameBytes || socket.readyState !== WebSocket.OPEN || !(pcm instanceof ArrayBuffer) ||
        !pcm.byteLength || pcm.byteLength > HARU_SAMPLE_RATE || pcm.byteLength % 2) return;
      outstandingBytes += pcm.byteLength;
      if (outstandingBytes > MAX_INPUT_BYTES || socket.bufferedAmount > MAX_INPUT_BYTES) {
        finish("Haru 4B could not keep up with the microphone.");
        return;
      }
      socket.send(Buffer.from(pcm));
    },
    close: finish,
  };
}

module.exports = { HARU_SAMPLE_RATE, openHaruDialogue };
