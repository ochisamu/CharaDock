// SPDX-License-Identifier: Apache-2.0
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const { createSpeechEndpoint } = require("../speech-endpoint.js");

const mascot = fs.readFileSync(path.join(__dirname, "../preload-mascot.cjs"), "utf8");
const control = fs.readFileSync(path.join(__dirname, "../control.js"), "utf8");
const remote = fs.readFileSync(path.join(__dirname, "../remote/remote.js"), "utf8");

// Execute the shipped renderer functions with controllable media and IPC timing.
function section(source, start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from, `Missing renderer section: ${start}`);
  return source.slice(from, to);
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

class Recorder {
  constructor() { this.state = "inactive"; this.mimeType = "audio/webm"; }
  start() { this.state = "recording"; }
  stop() { this.state = "inactive"; this.finished = this.onstop(); }
}

function vadHarness(transcription) {
  const timers = new Map();
  const events = [];
  let timerId = 0;
  const context = vm.createContext({
    Blob, Float32Array, performance,
    setTimeout(fn) { timers.set(++timerId, fn); return timerId; },
    clearTimeout(id) { timers.delete(id); }, cancelAnimationFrame() {},
    ipcRenderer: { invoke: async (channel) => {
      events.push(channel);
      return /:(?:transcribeStreamingSpeech|streamingSpeechFinish)$/.test(channel) ? transcription.promise : {};
    } },
    input: { value: "" }, resizeInput() {}, setOpen() {}, setStatus() {}, setVadUi() {},
    transcribeRecordedBlob: () => transcription.promise,
    cleanupVadMedia() { events.push("cleanup"); context.vadStream = null; },
    autoSendCountdown: { hidden: true }, dock: { classList: { remove() {}, add() {} } },
    form: { requestSubmit() { events.push("submit"); } },
    appState: { voiceAutoSend: true, voiceAutoSendCountdown: false },
    autoSendCountdownTimer: null, autoSendCountdownCommand: "", autoSendCountdownEndsAt: 0,
    vadEngine: "silero", vadGeneration: 0, vadActive: true, vadStream: {}, vadFrame: 0, vadSpeaking: false,
    vadChunks: [], vadPreRoll: [], vadStreamingPreRoll: [], vadStreamingError: null,
    vadStreamingSessionId: "", vadStreamingQueue: Promise.resolve(), vadProcessing: false,
    vadMergedSegments: false, vadPendingSegment: null, vadPartialText: "",
    vadBargeIn: false, vadPlayedCue: false, stopVadCueAudio() {},
    vadEndpoint: createSpeechEndpoint(), vadSileroSegmentComplete: false, vadSileroSegmentSamples: null,
    vadSileroDetected: false, vadSpeechStartedAt: 10,
    vadRecorder: { mimeType: "audio/webm" }, vadProvider: "streaming-local", sending: false,
  });
  vm.runInContext([
    section(mascot, "  const clearAutoSendCountdown =", "  const setSendingControls ="),
    section(mascot, "  const waitingVoiceStatus =", "  const appendVadStreamingSamples ="),
    section(mascot, "  const finishVadUtterance =", "  const beginVadUtterance ="),
    section(mascot, "  const updateSileroEndpoint =", "  const runVadFrame ="),
    section(mascot, "  const stopVadListening =", "  const startVadListening ="),
    "globalThis.actions = { processVadTranscript, stopVadListening, finishVadUtterance, beginAutoSendCountdown, updateSileroEndpoint };",
  ].join("\n"), context);
  return { context, events, timers };
}

test("stopping VAD discards an in-flight transcript and releases capture immediately", async () => {
  const d = deferred();
  const { context: c, events, timers } = vadHarness(d);
  const processing = c.actions.processVadTranscript({}, "sherpa-onnx");
  c.actions.stopVadListening();
  assert.deepEqual(events, ["cleanup"]);
  d.resolve("do not send this");
  await processing;
  assert.equal(c.input.value, "");
  assert.equal(timers.size, 0);
  assert.equal(c.vadProcessing, false);
});

test("stopping VAD cancels an already scheduled auto-send", () => {
  const { context: c, timers } = vadHarness(deferred());
  c.input.value = "pending command";
  c.actions.beginAutoSendCountdown(c.input.value);
  assert.equal(timers.size, 1);
  c.actions.stopVadListening();
  assert.equal(timers.size, 0);
});

test("a cancelled VAD result cannot overwrite or clean up a restarted capture", async () => {
  const d = deferred();
  const { context: c, events } = vadHarness(d);
  const processing = c.actions.processVadTranscript({}, "sherpa-onnx");
  c.actions.stopVadListening();
  c.vadActive = true;
  c.vadStream = { newCapture: true };
  c.vadProcessing = true;
  c.input.value = "new input";
  d.resolve("old input");
  await processing;
  assert.equal(c.input.value, "new input");
  assert.equal(c.vadProcessing, true);
  assert.equal(c.vadStream.newCapture, true);
  assert.deepEqual(events, ["cleanup"]);
});

test("cancelled streaming VAD finalization never schedules a command", async () => {
  const d = deferred();
  const { context: c, timers } = vadHarness(d);
  c.vadSpeaking = true;
  c.vadStreamingSessionId = "old-session";
  c.actions.finishVadUtterance(new Float32Array([1, 2, 3]));
  await new Promise(setImmediate);
  c.actions.stopVadListening();
  d.resolve("old streaming command");
  await new Promise(setImmediate);
  assert.equal(c.input.value, "");
  assert.equal(timers.size, 0);
});

test("SAVA finalizes a completed turn without waiting for a second silence gate", async () => {
  const d = deferred();
  const { context: c, events } = vadHarness(d);
  c.vadEngine = "sava";
  c.vadSpeaking = true;
  c.vadStreamingSessionId = "sava-turn";
  c.vadSileroSegmentComplete = true;
  c.vadSileroSegmentSamples = new Float32Array([1, 2]);
  c.actions.updateSileroEndpoint(900);
  await new Promise(setImmediate);
  assert.equal(c.vadSpeaking, false);
  assert.ok(events.some(event => /streamingSpeechFinish|transcribeStreamingSpeech/.test(event)));
  d.resolve({text:"こんにちは"});
  await new Promise(setImmediate);
});

test("mascot decodes all ordered audio once after speech resumes across a tentative Silero boundary", async () => {
  const d = deferred();
  const { context: c, events, timers } = vadHarness(d);
  c.vadSpeaking = true;
  c.vadStreamingSessionId = "active-capture";
  c.vadPartialText = "明日のことなんだけど";
  c.vadSileroSegmentComplete = true;
  c.vadSileroSegmentSamples = new Float32Array([1, 2]);
  c.actions.updateSileroEndpoint(900);
  assert.equal(c.vadSpeaking, true);
  assert.deepEqual(events, []);
  c.vadSileroDetected = true;
  c.actions.updateSileroEndpoint(1200);
  c.vadSileroDetected = false;
  c.vadSileroSegmentComplete = true;
  c.vadSileroSegmentSamples = new Float32Array([3, 4]);
  c.vadPartialText = "明日のことなんだけど予定を教えて";
  c.actions.updateSileroEndpoint(2200);
  d.resolve({ text: "明日のことなんだけど予定を教えて" });
  await new Promise(setImmediate);
  for (const fn of [...timers.values()]) fn();
  assert.deepEqual(events, ["mascotInline:streamingSpeechFinish", "submit"]);
});

test("Link submits one final transcript after a connector and a longer pause", async () => {
  const requests = [], composer = { value: "" };
  const processor = { connect() {} };
  let now = 0, partial = "明日のことなんだけど", submitted = 0, vap;
  const endText = "明日のことなんだけど予定を教えて";
  const c = vm.createContext({
    AudioContext: class {
      sampleRate = 16_000;
      createMediaStreamSource() { return { connect() {} }; }
      createScriptProcessor() { return processor; }
      createGain() { return { connect() {}, gain: {} }; }
      async resume() {}
    },
    navigator: { mediaDevices: { async getUserMedia() { return {}; } } },
    performance: { now: () => now }, Date, Math, Float32Array,
    microphoneAvailable: () => true,
    appState: { voice: { commitSilenceMs: 900, streamingSpeechModel: { installed: true, label: "test" } } },
    text: ja => ja, setComposerHint() {}, syncMicrophoneButton() {},
    pcm16Base64: () => "AA==", showRemoteSystemError(error) { throw error; },
    $: selector => selector === "#messageInput" ? composer : { requestSubmit() { submitted++; } },
    async request(url) {
      const action = url.split("/").at(-1);
      requests.push(action);
      if (action === "append") return { text: partial, vap };
      if (action === "finish") return { text: endText };
      return {};
    },
    dictationArmed: false, busy: false, mobileSpeechPending: false, activeAudioSource: null,
    streamingSpeechEndpoint: createSpeechEndpoint(),
    streamingSpeechSessionId: "", streamingSpeechFinalizing: false, streamingSpeechSpeaking: false,
    streamingSpeechContext: null, streamingSpeechProcessor: null, streamingSpeechStream: null,
    streamingSpeechSource: null, streamingSpeechPartial: "", streamingSpeechPreRoll: [],
    streamingSpeechLoudSince: 0, streamingSpeechSilentSince: 0, streamingSpeechStartedAt: 0,
    streamingSpeechNoiseFloor: .006, streamingSpeechQueue: Promise.resolve(),
  });
  vm.runInContext(section(remote, "  function resampleStreamingSpeech(", "  function scheduleDictationResume(")
    + "\nglobalThis.start = startStreamingDictation;", c);
  await c.start();
  async function audio(ms, value) {
    const samples = new Float32Array(640).fill(value);
    for (let elapsed = 0; elapsed < ms; elapsed += 40) {
      now += 40;
      processor.onaudioprocess({ inputBuffer: { getChannelData: () => samples } });
      await new Promise(setImmediate);
    }
  }
  await audio(640, .12);
  await audio(1720, 0);
  assert.equal(requests.filter(item => item === "finish").length, 0);
  partial = endText;
  await audio(800, .12);
  await audio(1760, 0);
  assert.equal(requests.filter(item => item === "start").length, 1);
  assert.equal(requests.filter(item => item === "finish").length, 1);
  assert.equal(submitted, 1);
  assert.equal(composer.value, endText);

  // A stale prediction during speech cannot shorten the next pause.
  vap = "finish";
  await audio(640, .12);
  vap = null;
  await audio(640, 0);
  assert.equal(submitted, 1);
  // Fresh predictions can finish once the microphone itself is quiet.
  vap = "finish";
  await audio(160, 0);
  assert.equal(submitted, 2);
  await audio(720, 0);
  assert.equal(submitted, 2);
});

test("an active VAD transcription still auto-sends normally", async () => {
  const d = deferred();
  const { context: c, events, timers } = vadHarness(d);
  const processing = c.actions.processVadTranscript({}, "sherpa-onnx");
  d.resolve("send this");
  await processing;
  for (const fn of [...timers.values()]) fn();
  assert.equal(c.input.value, "send this");
  assert.deepEqual(events, ["submit"]);
});

test("retrying manual recording preserves the new microphone and ignores the old transcript", async () => {
  const d = deferred();
  const tracks = [];
  const c = vm.createContext({
    Blob, MediaRecorder: Recorder,
    navigator: { mediaDevices: { getUserMedia: async () => {
      const track = { stopped: false, stop() { this.stopped = true; } };
      tracks.push(track);
      return { getTracks: () => [track] };
    } } },
    recordedSpeechRecorder: null, recordedSpeechStream: null, manualStreamingSpeechSessionId: "",
    micButton: { setAttribute() {} }, input: { value: "", focus() {} },
    resizeInput() {}, setStatus() {}, transcribeRecordedBlob: () => d.promise,
  });
  vm.runInContext(section(mascot, "  const toggleRecordedSpeech =", "  const resampleStreamingSpeechSamples =")
    + "globalThis.toggle = toggleRecordedSpeech;", c);
  await c.toggle("sherpa-onnx");
  const first = c.recordedSpeechRecorder;
  await c.toggle("sherpa-onnx");
  assert.equal(tracks[0].stopped, true);
  await c.toggle("sherpa-onnx");
  c.input.value = "new draft";
  d.resolve("old transcript");
  await first.finished;
  assert.equal(tracks[1].stopped, false);
  assert.equal(c.recordedSpeechStream.getTracks()[0], tracks[1]);
  assert.equal(c.input.value, "new draft");
});

for (const fails of [false, true]) {
  test(`control STT ${fails ? "failure" : "success"} preserves the active conversation lock`, async () => {
    const reply = { text: "active reply" };
    const input = { value: "", setAttribute() {} };
    const c = vm.createContext({
      Blob, Uint8Array, MediaRecorder: Recorder, ensureAudioStream: async () => ({}),
      mediaRecorder: null, chatBusy: true, streamingMessage: reply, $: () => input,
      setStatus() {}, setChatBusy(value) { c.chatBusy = value; },
      transcribeWithSherpaOnnx: async () => { if (fails) throw new Error("STT failed"); return "recognized"; },
    });
    vm.runInContext(section(control, "  async function toggleRecordedSpeechInput(", "  function resampleSpeechChunk(")
      + "globalThis.toggle = toggleRecordedSpeechInput;", c);
    await c.toggle();
    await c.toggle();
    await c.mediaRecorder.finished;
    assert.equal(c.chatBusy, true);
    assert.equal(c.streamingMessage, reply);
    assert.equal(input.value, fails ? "" : "recognized");
  });
}

test("Link abandons a pending filler before it queues the current answer", () => {
  const events = [];
  const c = vm.createContext({
    waitingCueTurnId: "one", waitingCueMotion: { cancel() { events.push("stop motion"); } },
    mobileStreamFillerPending: true, mobileStreamSpeechTurnId: "one",
    mobileStreamSpeechQueue: [{ filler: true }],
    beginMobileStreamSpeech(id) { events.push("restart " + id); c.mobileStreamFillerPending = false; },
    queueMobileStreamSpeech(payload) { events.push("queue " + payload.displayText); return true; },
    setComposerHint() {}, setResponseText() {}, liveBeatriceActive: false,
  });
  vm.runInContext(section(remote, "  function handleStream(", "  async function unlockAudio("), c);
  c.handleStream({ phase: "delta", turnId: "one", displayText: "", audioRoute: "mobile-tts" });
  events.length = 0;
  c.handleStream({ phase: "delta", turnId: "one", displayText: "Answer", audioRoute: "mobile-tts" });
  assert.deepEqual(events, ["stop motion", "restart one", "queue Answer"]);
});
