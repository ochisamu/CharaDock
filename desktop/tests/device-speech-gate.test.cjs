// SPDX-License-Identifier: Apache-2.0
const { wireCharacterDevices } = require("./character-device-harness.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { DeviceSpeechGate } = require("../lib/device-speech-gate.cjs");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("main routes both devices through independent gates and cancels pending model startup", async () => {
  const main = fs.readFileSync(path.join(__dirname, "../main.cjs"), "utf8");
  const events = [];
  let detectors = 0;
  const profile = { captureMode: "hands-free" };
  const ctx = vm.createContext({ DeviceSpeechGate,
    codexCompanion: { state: { enabled: false } },
    embeddedSherpaVad: { isInstalled: () => false, ensureModel: async () => {}, baseDirectory: "." },
    mainText: ja => ja,
    EmbeddedSherpaVad: class {
      constructor() { detectors++; }
      startInstalled(profile) { assert.equal(profile, "normal"); }
      accept() { return { detected: true }; }
      stop() {}
    },
    preferences: { data: { atomEchoCaptureMode: "hands-free" } },
    rlcd42Profile: () => profile,
    stackchanProfile: () => false,
    stackchanPrivacyMuted: false,
    warmCharacterDeviceStandardVoice() {},
    atomEchoUsesRealtime: () => false, diagnosticLog: null,
    esp32PttStart: async (device) => events.push(device), esp32PcmChunk: async () => {},
    esp32PttEnd: async () => {},
  });
  wireCharacterDevices(ctx, main);
  vm.runInContext(main.slice(main.indexOf("function rlcd42CaptureModeForDevice("), main.indexOf("function publicRlcd42State(")), ctx);
  vm.runInContext(main.slice(main.indexOf("function esp32SpeechOutput("), main.indexOf("function pcm16Samples(")), ctx);
  for (const device of ["atom-echo", "rlcd42"]) {
    await ctx.esp32InputStart(device);
    await ctx.esp32InputGate(device).chunk(Buffer.alloc(1024));
    await ctx.esp32InputGate(device).end();
  }
  assert.deepEqual(events, ["atom-echo", "rlcd42"]);
  assert.equal(detectors, 2);
  ctx.preferences.data.voiceSetupSkipped = true;
  ctx.embeddedSherpaVad.ensureModel = () => assert.fail("skipping must not start a download");
  await assert.rejects(ctx.esp32InputStart("rlcd42"), /Silero VAD/);
  ctx.embeddedSherpaVad.isInstalled = () => true;
  profile.microphoneEnabled = false;
  assert.equal(await ctx.esp32InputStart("rlcd42"), false);
  profile.microphoneEnabled = true;
  ctx.stackchanPrivacyMuted = true;
  assert.equal(await ctx.esp32InputStart("rlcd42"), false);
  ctx.stackchanPrivacyMuted = false;
  profile.cameraEnabled = false;
  profile.captureMode = "camera-hands-free";
  assert.equal(ctx.rlcd42CaptureModeForDevice(profile), "push-to-talk");
  profile.cameraEnabled = true;
  profile.captureMode = "hands-free";
  ctx.esp32SpeechOutput(true);
  await ctx.esp32InputStart("rlcd42");
  await ctx.esp32InputGate("rlcd42").chunk(Buffer.alloc(1024));
  assert.equal(detectors, 2);
  assert.equal(events.length, 2);
  ctx.esp32SpeechOutput(false);
  await ctx.esp32InputStart("atom-echo");
  assert.equal(detectors, 2, "cooldown also suppresses capture");
  assert.match(main, /function invalidateEsp32SpeechInput\(\)[\s\S]*gate\.cancel\(\)/);
});

function harness({ detectAt = Infinity, suppress = () => false, createVad } = {}) {
  const events = []; let frames = 0, stopped = 0;
  const vad = { accept: () => ({ detected: ++frames >= detectAt }), stop: () => stopped++ };
  const gate = new DeviceSpeechGate({
    createVad: createVad || (async () => vad), suppress,
    onStart: async () => events.push("start"),
    onChunk: async (bytes) => events.push(Buffer.from(bytes)),
    onEnd: async () => events.push("end"),
    onReject: async (reason) => events.push(reason),
  });
  return { gate, events, stopped: () => stopped };
}

for (const device of ["atom-echo", "rlcd42"]) {
  test(`${device}: noise never starts recognition or conversation`, async () => {
    const { gate, events } = harness();
    await gate.begin({ handsfree: true });
    for (let i = 0; i < 100; i++) await gate.chunk(Buffer.alloc(1024));
    assert.ok(gate.current.buffered <= 8000);
    await gate.end();
    assert.deepEqual(events, ["non-speech"]);
    assert.equal(gate.current, null);
  });
}

test("speech confirmation delivers pre-roll and remainder exactly once", async () => {
  const { gate, events } = harness({ detectAt: 4 });
  const audio = Buffer.alloc(10000);
  for (let i = 0; i < audio.length / 2; i++) audio.writeInt16LE(i, i * 2);
  await gate.begin(); await gate.chunk(audio); await gate.end();
  assert.equal(events[0], "start");
  assert.deepEqual(Buffer.concat(events.filter(Buffer.isBuffer)), audio);
  assert.equal(events.at(-1), "end");
});

test("playback suppression drops the whole hands-free capture but not manual input", async () => {
  const { gate, events } = harness({ detectAt: 1, suppress: () => true });
  await gate.begin({ handsfree: true }); await gate.chunk(Buffer.alloc(1024)); await gate.end();
  assert.deepEqual(events, ["suppressed"]);
  await gate.begin({ handsfree: false }); await gate.chunk(Buffer.alloc(1024)); await gate.end();
  assert.equal(events[1], "start");
  assert.equal(events.at(-1), "end");
});

test("playback starting during a pending candidate suppresses it", async () => {
  let playing = false;
  const { gate, events } = harness({ detectAt: 2, suppress: () => playing });
  await gate.begin({ handsfree: true }); await gate.chunk(Buffer.alloc(1024));
  playing = true; await gate.chunk(Buffer.alloc(1024)); await gate.end();
  assert.deepEqual(events, ["suppressed"]);
});

test("an authorized voice interruption preserves speech onset and settles once", async () => {
  const { gate, events } = harness({ detectAt: 3, suppress: () => true });
  gate.onStart = ({ voiceInterruption }) => events.push(voiceInterruption ? "stop reply" : "start");
  const blocks = [1, 2, 3, 4].map(index => Buffer.alloc(640, index));
  await gate.begin({ handsfree: true, localEndpoint: true, allowInterruption: () => true });
  assert.equal(gate.interruptionPending(), true);
  await gate.chunk(blocks[0]);
  await gate.chunk(blocks[1]);
  assert.deepEqual(events, []);
  await gate.chunk(blocks[2]);
  await gate.chunk(blocks[3]);
  await gate.end();
  assert.deepEqual(events, ["stop reply", Buffer.concat(blocks.slice(0, 3)), blocks[3], "end"]);
  assert.equal(gate.interruptionPending(), false);
});

test("playback survives unconfirmed noise and a superseded interruption candidate", async () => {
  const { gate, events } = harness({ detectAt: 2, suppress: () => true });
  const noise = Buffer.alloc(640);
  let current = true;
  await gate.begin({ handsfree: true, localEndpoint: true, allowInterruption: () => current });
  await gate.chunk(noise);
  current = false;
  assert.equal(gate.interruptionPending(), false);
  await gate.chunk(noise);
  assert.equal(gate.interruptionPending(), false);
  await gate.end();
  assert.deepEqual(events, ["suppressed"]);
});

test("StackChan closes steady noise before opening a Live turn", async () => {
  let started = 0, requested = 0;
  const gate = new DeviceSpeechGate({
    createVad: async () => ({ accept: () => ({ detected: false }), stop() {} }),
    onStart: () => { started += 1; }, onChunk: () => {},
    onEnd: () => assert.fail("Noise must not start a Live turn"),
    requestEnd: () => { requested += 1; },
  });
  await gate.begin({ handsfree: true, localEndpoint: true });
  for (let block = 0; block < 85; block += 1) await gate.chunk(Buffer.alloc(640, 1));
  assert.equal(started, 0);
  assert.equal(requested, 1);
  await gate.end();
});

test("StackChan releases captures suppressed before and during VAD admission", async () => {
  let playing = true;
  let stops = 0;
  const events = [];
  const gate = new DeviceSpeechGate({
    suppress: () => playing,
    createVad: async () => ({ accept: () => ({ detected: false }), stop() {} }),
    onStart: () => assert.fail("Suppressed audio must never start a turn"),
    onChunk: () => assert.fail("Suppressed audio must never be forwarded"),
    requestEnd: () => { stops += 1; },
    onReject: reason => events.push(reason),
  });
  for (const suppressedAtStart of [true, false]) {
    playing = suppressedAtStart;
    await gate.begin({ handsfree: true, localEndpoint: true });
    await gate.chunk(Buffer.alloc(640));
    playing = true;
    await gate.chunk(Buffer.alloc(640));
    await gate.chunk(Buffer.alloc(640));
    await gate.end();
  }
  assert.equal(stops, 2);
  assert.deepEqual(events, ["suppressed", "suppressed"]);
});

test("StackChan keeps Silero through the end of speech and sends each block once", async () => {
  const chunks = [];
  let blocks = 0, requested = 0, ended = 0;
  const gate = new DeviceSpeechGate({
    createVad: async () => ({ accept() {
      blocks += 1;
      return { detected: blocks === 2, segmentComplete: blocks === 4 };
    }, stop() {} }),
    onStart() {}, onChunk: chunk => chunks.push(chunk),
    onEnd: () => { ended += 1; }, requestEnd: () => { requested += 1; },
  });
  await gate.begin({ handsfree: true, localEndpoint: true });
  for (let i = 1; i <= 5; i += 1) await gate.chunk(Buffer.alloc(640, i));
  await gate.end();
  assert.deepEqual(chunks, [Buffer.concat([Buffer.alloc(640, 1), Buffer.alloc(640, 2)]),
    Buffer.alloc(640, 3), Buffer.alloc(640, 4)]);
  assert.equal(requested, 1);
  assert.equal(ended, 1);
});

test("Live bypass never initializes Silero and forwards unchanged audio", async () => {
  const { gate, events } = harness({ createVad: () => { throw new Error("must not load"); }, suppress: () => true });
  await gate.begin({ bypass: true, handsfree: true });
  await gate.chunk(Buffer.alloc(64)); await gate.end();
  assert.equal(events[0], "start"); assert.equal(events.at(-1), "end");
});

test("adaptive StackChan keeps ordered PCM across a tentative end and commits it once", async () => {
  const blocks = [];
  let frame = 0, requests = 0, commits = 0;
  const gate = new DeviceSpeechGate({
    createVad: async () => ({ accept: () => {
      frame++;
      return { detected: [1, 58].includes(frame), segmentComplete: [48, 109].includes(frame) };
    }, stop() {} }),
    onStart() {},
    onChunk(bytes) {
      blocks.push(bytes[0]);
      return { text: frame < 58 ? "明日の予定なんだけど" : "明日は雨です" };
    },
    requestEnd() { requests++; },
    onEnd() { commits++; },
  });
  await gate.begin({ handsfree: true, localEndpoint: true, adaptiveEndpoint: true });
  for (let index = 1; index <= 112; index++) await gate.chunk(Buffer.alloc(640, index));
  await gate.end();
  assert.equal(requests, 1);
  assert.equal(commits, 1);
  assert.deepEqual(blocks, Array.from({ length: 109 }, (_, index) => index + 1));
});

test("when endpoint negotiation fails the gate finishes at the original VAD boundary", async () => {
  let frame = 0, requests = 0;
  const gate = new DeviceSpeechGate({
    createVad: async () => ({ accept: () => ({ detected: ++frame === 1, segmentComplete: frame === 2 }), stop() {} }),
    onStart() {}, onChunk: () => ({ text: "そうなんだけど" }), onEnd() {},
    requestEnd() { requests++; },
  });
  await gate.begin({ handsfree: true, localEndpoint: true, adaptiveEndpoint: true, negotiateEndpoint: async () => false });
  await gate.chunk(Buffer.alloc(640));
  await gate.chunk(Buffer.alloc(640));
  assert.equal(requests, 1);
  await gate.end();
});

test("a negotiated backchannel plays once while all microphone PCM continues to the same turn", async () => {
  const voiced = Buffer.alloc(640);
  for (let offset = 0; offset < voiced.length; offset += 2) voiced.writeInt16LE(1_200, offset);
  const quiet = Buffer.alloc(640);
  const transmitted = [];
  let detected = true, candidate = false, text = "詳しい経緯なんだけど";
  let plays = 0, ends = 0, requests = 0;
  const gate = new DeviceSpeechGate({
    createVad: async () => ({ accept: () => ({ detected, segmentComplete: candidate }), stop() {} }),
    onStart() {},
    onChunk: bytes => { transmitted.push(bytes); return { text }; },
    onEnd: () => { ends++; },
    requestEnd: () => { requests++; },
  });
  await gate.begin({ handsfree: true, localEndpoint: true, adaptiveEndpoint: true,
    negotiateEndpoint: async () => true, onBackchannel: async () => { plays++; throw new Error("link lost"); } });
  const turn = [...Array(65).fill(voiced), ...Array(9).fill(quiet), ...Array(65).fill(voiced), ...Array(9).fill(quiet)];
  for (const block of turn) await gate.chunk(block);
  assert.equal(plays, 1);
  assert.equal(requests, 0);
  text = "予定を確認してください";
  detected = false;
  candidate = true;
  await gate.chunk(quiet);
  await gate.end();
  assert.equal(requests, 1);
  assert.equal(ends, 1);
  assert.deepEqual(transmitted, [...turn, quiet]);
});

test("complete StackChan speech leaves the firmware's fast endpoint active", async () => {
  let requests = 0;
  const gate = new DeviceSpeechGate({
    createVad: async () => ({ accept: () => ({ detected: true, segmentComplete: false }), stop() {} }),
    onStart() {}, onChunk: () => ({ text: "明日の天気を教えて" }), onEnd() {},
  });
  await gate.begin({ handsfree: true, localEndpoint: true, adaptiveEndpoint: true, negotiateEndpoint: async () => {
    requests++;
    return true;
  } });
  await gate.chunk(Buffer.alloc(640));
  await gate.end();
  assert.equal(requests, 0);
});

test("interrupt during asynchronous model initialization cannot resurrect a capture", async () => {
  let resolve, stopped = 0;
  const { gate, events } = harness({ createVad: () => new Promise((r) => { resolve = r; }) });
  const pending = gate.begin(); gate.cancel();
  resolve({ stop: () => stopped++ }); await pending;
  await gate.chunk(Buffer.alloc(1024)); await gate.end();
  assert.deepEqual(events, []); assert.equal(stopped, 1);
});

test("model failure fails closed and the next capture can recover", async () => {
  let fail = true;
  const { gate, events } = harness({ createVad: async () => {
    if (fail) throw new Error("model unavailable");
    return { accept: () => ({ detected: true }), stop: () => {} };
  } });
  await assert.rejects(gate.begin(), /unavailable/);
  await gate.chunk(Buffer.alloc(1024)); assert.deepEqual(events, []);
  fail = false; await gate.begin(); await gate.chunk(Buffer.alloc(1024)); await gate.end();
  assert.equal(events[0], "start"); assert.equal(events.at(-1), "end");
});

test("rejected long noise is bounded and independent detectors do not leak state", async () => {
  const a = harness(), b = harness({ detectAt: 1 });
  await a.gate.begin(); await b.gate.begin();
  for (let i = 0; i < 31; i++) await a.gate.chunk(Buffer.alloc(32000));
  assert.equal(a.gate.current.buffers.length, 0);
  await b.gate.chunk(Buffer.alloc(1024)); await a.gate.end(); await b.gate.end();
  assert.deepEqual(a.events, ["suppressed"]); assert.equal(b.events[0], "start");
});

test("a head tap tolerates a late start, sends the onset and closes once on silence", async () => {
  let frames=0, endings=0, requests=0, first;
  const gate = new DeviceSpeechGate({
    createVad: async ({tap}) => {
      assert.equal(tap,true);
      return {accept() { frames++; return {detected:frames===175,segmentComplete:frames===210}; },stop(){}};
    },
    onStart: ({handsfree}) => assert.equal(handsfree,false),
    onChunk: pcm => {first ??= pcm;},
    onEnd: () => endings++,
    requestEnd: () => requests++,
  });
  await gate.begin({tap:true, localEndpoint:true,adaptiveEndpoint:true});
  for(let i=1;i<=215;i++)await gate.chunk(Buffer.alloc(640,i));
  assert.equal(first[0],151);
  assert.equal(requests,1);
  await gate.end();await gate.end();
  assert.equal(endings,1);
});

test("an unattended tap times out without recognizing an empty turn", async () => {
  let endings=0;
  const {gate, events}=harness();
  gate.requestEnd=()=>endings++;
  await gate.begin({tap:true,localEndpoint:true});
  for(let i=0;i<249;i++)await gate.chunk(Buffer.alloc(640));
  assert.equal(endings,0);
  await gate.chunk(Buffer.alloc(640));
  await gate.end();
  assert.equal(endings,1);
  assert.deepEqual(events,["non-speech"]);
});
