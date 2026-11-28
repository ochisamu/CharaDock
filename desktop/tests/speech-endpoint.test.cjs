// SPDX-License-Identifier: Apache-2.0
const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");
const fs = require("node:fs");
const { createSpeechEndpoint, createPlaybackEchoGate, createListeningCue, suggestsContinuation } = require("../speech-endpoint.js");
const { listeningNodProgress } = require("../../motion-runtime.js");

test("a strong connective can defer an endpoint but complete and missing text keep the normal silence budget", () => {
  for (const text of ["明日のことなんだけど、", "それから…", "予算については", "We can do that, but"]) {
    assert.equal(suggestsContinuation(text), true, text);
  }
  for (const text of ["", "うん", "明日です", "だから？", "そうなんだけど。", "That is all.", "subcommand"]) {
    assert.equal(suggestsContinuation(text), false, text);
    assert.equal(createSpeechEndpoint().update({ now: 900, candidate: true, partial: text }), "finish");
  }
});

test("a continued clause stays in one capture, and an unfinished standalone turn waits only 450 ms", () => {
  const endpoint = createSpeechEndpoint();
  assert.equal(endpoint.update({ now: 900, candidate: true, partial: "それから" }), "hold");
  assert.equal(endpoint.update({ now: 1200, speaking: true }), "resumed");
  assert.equal(endpoint.update({ now: 1300 }), "wait");
  assert.equal(endpoint.update({ now: 2200, candidate: true, partial: "電車で行こう" }), "finish");
  assert.equal(endpoint.update({ now: 2400, candidate: true, partial: "たとえば" }), "hold");
  assert.equal(endpoint.update({ now: 2849, candidate: true, partial: "たとえば" }), "hold");
  assert.equal(endpoint.update({ now: 2850, candidate: true, partial: "たとえば" }), "finish");
  endpoint.update({ now: 3000, candidate: true, partial: "けれど" });
  endpoint.reset();
  assert.equal(endpoint.update({ now: 3500 }), "wait");
});

test("the browser receives the same endpoint policy as the main process", () => {
  const browser = {};
  vm.runInNewContext(fs.readFileSync(require.resolve("../speech-endpoint.js"), "utf8"), browser);
  const endpoint = browser.CharaDockSpeechEndpoint.createSpeechEndpoint();
  assert.equal(endpoint.update({ now: 900, candidate: true, partial: "それから" }), "hold");
  assert.equal(endpoint.update({ now: 1200, speaking: true }), "resumed");
  assert.equal(endpoint.update({ now: 2200, candidate: true, partial: "それで大丈夫" }), "finish");
});


test("the listening cue acknowledges one continuation without queuing a second answer", () => {
  const cue = createListeningCue();
  for (let i = 0; i < 60; i += 1)
    assert.equal(cue.observe({ samples: 320, rms: .09, partial: "明日は晴れるけど" }), null);
  const pause = { samples: 320, rms: .002, partial: "明日は晴れるけど" };
  for (let i = 0; i < 7; i += 1) assert.equal(cue.observe(pause), null);
  assert.deepEqual(cue.observe(pause), { voice: true });
  assert.equal(cue.observe(pause), null);
  cue.reset();
  for (let i = 0; i < 90; i += 1) cue.observe({ samples: 320, rms: .09 });
  for (let i = 0; i < 10; i += 1)
    assert.equal(cue.observe({ samples: 320, rms: .002, motionWithoutText: true }), null);
  assert.deepEqual(cue.observe({ samples: 320, rms: .002, motionWithoutText: true }), { voice: false });
  assert.equal(listeningNodProgress(0), 0);
  assert.ok(listeningNodProgress(175) > .98);
  assert.ok(listeningNodProgress(350) < listeningNodProgress(240));
  assert.equal(listeningNodProgress(480), 0);
});

test("the PC echo gate rejects a delayed speaker waveform and passes an independent talker", () => {
  function samples(length, seed) {
    return Float32Array.from({ length }, () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return (seed / 0xffffffff - .5) * .16;
    });
  }
  const upsample = ref => Float32Array.from({ length: ref.length * 4 }, (_, i) => ref[i >> 2]);
  const gate = createPlaybackEchoGate();
  const ref = samples(1120, 1);
  const echo = upsample(ref.subarray(330, 490));
  const different = upsample(samples(160, 123));
  assert.ok(gate.filter(echo, ref.subarray(0, 160)).every(value => !value), "wait for AEC reference");
  gate.filter(new Float32Array(640), ref.subarray(160, 960));
  assert.ok(gate.filter(echo, ref.subarray(960)).every(value => !value), "remove delayed self playback");
  assert.equal(gate.filter(different, ref.subarray(960)), different);
  gate.reset();
  assert.ok(gate.filter(different, ref.subarray(0, 160)).every(value => !value));
});
