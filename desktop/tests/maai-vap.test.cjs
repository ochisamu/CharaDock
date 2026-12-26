// SPDX-License-Identifier: Apache-2.0
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { MaaiVap, TurnPrediction } = require("../lib/maai-vap.cjs");
const { VapDetector } = require("../lib/vap-detector.cjs");
const { DeviceSpeechGate } = require("../lib/device-speech-gate.cjs");
const { handleCaptureFrame } = require("../lib/device-capture-queue.cjs");

const voice = { vad: [.99], p_bins_now: [.6], p_now: [.8] };
const quiet = { vad: [.01], p_bins_now: [.05], p_now: [.16] };
const continuing = { vad: [.01], p_bins_now: [.25], p_now: [.55] };

test("only stable, low absolute and relative activity after speech permits a fast end", () => {
  const p = new TurnPrediction();
  const repeat = (frame, count) => { for (let i = 0; i < count; i++) p.observe(frame); };
  repeat(quiet, 6);
  assert.equal(p.hint(), null);
  p.observe(voice);
  repeat(quiet, 5);
  assert.equal(p.hint(), null);
  p.observe(quiet);
  assert.equal(p.hint("今何時"), "finish");
  assert.equal(p.hint("明日の"), "hold");
  p.observe(voice);
  assert.equal(p.hint(), null);
  repeat(continuing, 5);
  assert.equal(p.hint(), "hold");
  repeat(continuing, 20);
  assert.equal(p.hint(), null);
  p.observe(voice);
  repeat({ ...quiet, p_bins_now: [.4] }, 6);
  assert.equal(p.hint(), null);
  assert.throws(() => p.observe({ ...quiet, vad: [NaN] }));
});

function workerHarness() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), kill() { this.killed = true; },
  });
  const messages = [];
  child.stdin.on("data", bytes => messages.push(JSON.parse(bytes)));
  const engine = new MaaiVap(__dirname, { getEnabled: () => true, spawnImpl: () => child });
  engine.status = () => ({ installed: true, supported: true });
  const send = msg => child.stdout.write(JSON.stringify(msg) + "\n");
  const turn = engine.begin();
  send({ type: "ready", protocol: 4, version: "0.20.1",
    model: { name: "vap_v3_medium_mc_jp_kyoto", task: "turn_taking", frame_samples: 1280 } });
  return { engine, messages, turn, child, send };
}

test("PCM16 framing, overlapping clients, resumed sound, stale frames and worker failure", () => {
  const { engine, messages, turn, child, send } = workerHarness();
  assert.equal(engine.begin(), null);
  turn.push(new Float32Array(1024).fill(.5), new Float32Array(1024).fill(-.25));
  assert.equal(messages.length, 1);
  turn.push(new Float32Array(256));
  const pcm = Buffer.from(messages[1].pcm, "base64");
  assert.equal(pcm.length, 5120);
  assert.equal(pcm.readInt16LE(0), 16384);
  assert.equal(pcm.readInt16LE(2), -8192);
  assert.equal(pcm.readInt16LE(4098), 0);
  send({ type: "prediction", id: turn.id, seq: 0, frame: voice });
  turn.push(new Float32Array(7680));
  for (let seq = 1; seq <= 6; seq++) send({ type: "prediction", id: turn.id, seq, frame: quiet });
  assert.equal(turn.hint(), "finish");
  turn.push(new Float32Array(160).fill(.2));
  assert.equal(turn.hint(), null);
  turn.close();
  assert.equal(messages.at(-1).type, "hang_up");
  const next = engine.begin();
  send({ type: "prediction", id: turn.id, seq: 6, frame: quiet });
  assert.equal(next.received, 0);
  child.emit("exit", 1);
  assert.equal(next.live, false);
  assert.equal(next.hint(), null);
  assert.equal(engine.begin(), null);
});

test("a stalled worker has bounded input and cannot delay the original VAD", () => {
  const { turn, child } = workerHarness();
  turn.push(new Float32Array(1280 * 26));
  assert.ok(child.killed);
  assert.equal(turn.hint(), null);
});

test("hold retains both halves of a sentence, then releases the worker once", () => {
  let hint = "hold", closed = 0;
  const native = { accept: samples => samples[0] ? { detected: true } : { segmentComplete: true }, reset() {} };
  const vad = new VapDetector(native, { begin: () => ({ live: true, hint: () => hint, push() {}, close() { closed++; } }) });
  vad.accept(Float32Array.of(.25));
  assert.equal(vad.accept(Float32Array.of(0)).segmentComplete, false);
  vad.accept(Float32Array.of(.5));
  hint = null;
  assert.deepEqual([...vad.accept(Float32Array.of(0)).segmentSamples], [.25, 0, .5, 0]);
  assert.equal(closed, 1);
});

test("ESP32 rejects late control after PTT_END and sends a sequence-bound command on USB or Wi-Fi", async () => {
  for (const write of ["writeWithAck", "writeFrame"]) {
    const sent = [];
    let control;
    const gateway = { callbacks: {
      onPttStart(options) { control = options.captureControl; }, onPttEnd() {},
    }, [write](type, data) { sent.push([type, ...data]); }, captureQueue: Promise.resolve() };
    const types = { PTT_START: 16, PCM_CHUNK: 17, PTT_END: 18 };
    const start = origin => handleCaptureFrame(gateway, { type: 16, sequence: 0x1234, payload: Buffer.from([origin]) }, types);
    start(4);
    await gateway.captureQueue;
    assert.ok(await control(2));
    assert.deepEqual(sent, [[0x69, 2, 0x34, 0x12]]);
    const previous = control;
    handleCaptureFrame(gateway, { type: 18 }, types);
    start(1);
    await gateway.captureQueue;
    assert.equal(control, undefined);
    assert.equal(await previous(1), false);
    assert.equal(sent.length, 1);
  }
});

test("host control waits for admission and negotiated capture, and ends only once", async () => {
  for (const accepted of [false, true]) {
    const calls = [];
    let count = 0;
    const gate = new DeviceSpeechGate({
      createVad: () => ({ accept() { return { detected: ++count > 1 }; }, reset() {}, stop() {} }),
      onStart: () => calls.push("start"), onChunk: () => ({ text: "こんにちは" }), onEnd() {},
    });
    await gate.begin({ handsfree: true, localEndpoint: true, adaptiveEndpoint: true,
      turnEngine: { begin: () => ({ live: true, push() {}, hint: () => count >= 3 ? "finish" : null, close() {} }) },
      negotiateEndpoint: async () => { calls.push("extend"); return accepted; },
      captureControl: async op => calls.push(op),
    });
    await gate.chunk(Buffer.alloc(1024));
    assert.deepEqual(calls, []);
    await gate.chunk(Buffer.alloc(4096));
    assert.deepEqual(calls, accepted ? ["start", "extend", 1] : ["start", "extend"]);
    await gate.end();
  }
});

test("Link closes the right prediction stream on cancellation, replacement, error and finish", async () => {
  const { StreamingSpeechRecognition } = require("../lib/streaming-speech-recognition.cjs");
  const recog = new StreamingSpeechRecognition(__dirname);
  const events = [];
  let fail = false;
  let count = 0;
  const engine = { begin() {
    const n = count++;
    return { push: pcm => events.push([n, pcm.length]), hint: () => "finish", close: () => events.push([n, "close"]) };
  }};
  recog.prepare = async () => {};
  recog.createModelSession = () => ({
    cancel() {},
    async append() { if (fail) throw new Error("ASR stopped"); return { text: "今何時" }; },
    async finish() { return { text: "今何時？" }; },
  });
  const begin = () => recog.start("remote:test", "chibi-asr", engine);
  const append = () => recog.append("remote:test", { samples: new Float32Array(1280) });
  await begin();
  assert.equal((await append()).vap, "finish");
  await begin();
  recog.cancel("remote:test");
  await begin();
  assert.equal((await recog.finish("remote:test")).text, "今何時？");
  await begin();
  fail = true;
  await assert.rejects(append(), /ASR stopped/);
  assert.deepEqual(events, [[0, 1280], [0, "close"], [1, "close"], [2, "close"], [3, 1280], [3, "close"]]);
  recog.close();
});

test("lost PTT_END is recovered by a stop ACK without finishing twice", async () => {
  let ends = 0, control;
  const gateway = { callbacks: { onPttStart: options => { control = options.captureControl; }, onPttEnd: () => ends++ },
    writeWithAck: async () => {}, captureQueue: Promise.resolve() };
  const types = { PTT_START: 16, PCM_CHUNK: 17, PTT_END: 18 };
  handleCaptureFrame(gateway, { type: 16, sequence: 4, payload: Buffer.from([4]) }, types);
  await gateway.captureQueue;
  await control(2);
  await control(1);
  await gateway.captureQueue;
  handleCaptureFrame(gateway, { type: 18 }, types);
  await gateway.captureQueue;
  assert.equal(ends, 1);
});
