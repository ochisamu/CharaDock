// SPDX-License-Identifier: Apache-2.0
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Preferences } = require("../lib/preferences.cjs");
const { ChibiTts } = require("../lib/chibi-tts.cjs");
const { decodePcmWaveDataUrl } = require("../lib/device-audio.cjs");
const { configuredTtsSetupIssue } = require("../lib/tts-readiness.cjs");
const { remoteTtsProviderSupported } = require("../lib/remote-voice-route.cjs");

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cd-chibi-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("fresh profiles keep bundled voices after restart without replacing saved speech settings", t => {
  const file = path.join(temp(t), "preferences.json");
  const fresh = new Preferences(file);
  fresh.save();
  const reopened = new Preferences(file);
  assert.equal(reopened.data.ttsEnabled, true);
  for (const [id, profile] of Object.entries(reopened.data.characterTtsProfiles)) {
    assert.equal(profile.provider, "chibi-tts");
    assert.equal(profile.chibiVoice, ["towa-avatar", "sage-avatar"].includes(id) ? "yamato" : "mio");
    assert.equal(profile.chibiSpeed, 1);
  }
  reopened.patch({ ttsEnabled: false, ttsProvider: "system", characterTtsProfiles: {
    "amber-avatar": { provider: "speech-cpp", irodoriVoiceId: "builtin-kohaku", realtimeVoice: "cove" },
    "sage-avatar": { provider: "system" },
  } });
  const saved = new Preferences(file).data;
  assert.equal(saved.ttsEnabled, false);
  assert.equal(saved.ttsProvider, "system");
  assert.equal(saved.characterTtsProfiles["amber-avatar"].provider, "speech-cpp");
  assert.equal(saved.characterTtsProfiles["amber-avatar"].irodoriVoiceId, "builtin-kohaku");
  assert.equal(saved.characterTtsProfiles["amber-avatar"].realtimeVoice, "cove");
  assert.equal(saved.characterTtsProfiles["sage-avatar"].provider, "system");
  fs.writeFileSync(file, JSON.stringify({ ttsProvider: "kokoro" }));
  assert.equal(new Preferences(file).data.characterTtsProfiles["amber-avatar"].provider, "chibi-tts");
});

test("Chibi profiles persist per character and need no setup or GPU", t => {
  const file = path.join(temp(t), "preferences.json");
  const prefs = new Preferences(file);
  prefs.patch({ ttsEnabled: true, ttsProvider: "chibi-tts", characterTtsProfiles: {
    "amber-avatar": { provider: "chibi-tts", chibiVoice: "kohaku", chibiSpeed: 1.15 },
    "sage-avatar": { provider: "chibi-tts", chibiVoice: "yamato", chibiSpeed: 10 },
    "towa-avatar": { provider: "chibi-tts", chibiVoice: "../something", chibiSpeed: -1 },
  } });
  const data = new Preferences(file).data;
  const profiles = data.characterTtsProfiles;
  assert.equal(profiles["amber-avatar"].provider, "chibi-tts");
  assert.equal(profiles["amber-avatar"].chibiVoice, "kohaku");
  assert.equal(profiles["amber-avatar"].chibiSpeed, 1.15);
  assert.equal(profiles["sage-avatar"].chibiVoice, "yamato");
  assert.equal(profiles["sage-avatar"].chibiSpeed, 1.4);
  assert.equal(profiles["towa-avatar"].chibiVoice, "mio");
  assert.equal(profiles["towa-avatar"].chibiSpeed, 0.7);
  assert.equal(configuredTtsSetupIssue(data), null);
  assert.equal(remoteTtsProviderSupported(data.ttsProvider), true);
});

test("offline Chibi worker reads both bundled voices into usable 24 kHz PCM and honors speed", async t => {
  const engine = new ChibiTts(temp(t));
  t.after(() => engine.stop());
  assert.deepEqual(engine.availableVoices(), ["mio", "yamato"]);
  await assert.rejects(engine.speak("こんにちは", "kohaku", 1), /音声モデル/);
  const play = async (voice, speed) => {
    const { sampleRate, samples } = decodePcmWaveDataUrl(await engine.speak("おはようございます。", voice, speed));
    assert.equal(sampleRate, 24000);
    assert.ok(samples.length > 6000 && samples.some(n => Math.abs(n) > 0.05));
    return samples;
  };
  const [slow, fast, other] = await Promise.all([play("mio", 0.8), play("mio", 1.3), play("yamato", 1)]);
  assert.ok(slow.length > fast.length);
  assert.notDeepEqual(slow.subarray(4000, 5000), other.subarray(4000, 5000));
  await engine.stop();
  await play("yamato", 1);
});

test("a bad optional Chibi voice cannot disable the stock voices", async t => {
  const dir = temp(t);
  fs.mkdirSync(path.join(dir, "chibi-tts"));
  fs.writeFileSync(path.join(dir, "chibi-tts", "kohaku-int4.gguf"), "bad model");
  const engine = new ChibiTts(dir);
  t.after(() => engine.stop());
  await assert.rejects(engine.speak("こんにちは", "kohaku", 1));
  assert.match(await engine.speak("おはよう。", "mio", 1), /^data:audio\/wav;base64,UklG/);
});

test("Chibi prefetch survives reference converter teardown, preserves captions and enforces stream ownership", async () => {
  const vm = require("node:vm");
  const main = fs.readFileSync(path.join(__dirname, "../main.cjs"), "utf8");
  const streams = new Map();
  const ctx = vm.createContext({
    irodoriTtsStreams: streams, nextIrodoriStreamId: 0, scheduleIrodoriStreamExpiry() {},
    splitIrodoriText: text => text.split(" "), preferences: { data: { irodoriSpeed: 1.4 } },
    clearTimeout() {}, quitting: false, irodoriWindow: null,
    pendingIrodoriConversions: new Map(),
  });
  vm.runInContext(main.slice(main.indexOf("function destroyIrodoriWindow("), main.indexOf("async function ensureIrodoriWindow(")), ctx);
  vm.runInContext(main.slice(main.indexOf("function beginIrodoriStreamChunk("), main.indexOf("async function convertIrodoriReference(")), ctx);
  const { streamId } = await ctx.synthesizeSegmentedSpeech("こんにちは。 続きです。 おしまい。", 91, async text => "wav:" + text, 1);
  ctx.destroyIrodoriWindow();
  assert.equal((await ctx.nextIrodoriTtsChunk(streamId, 92)).done, true);
  assert.equal(ctx.cancelIrodoriTtsStream(streamId, 92), false);
  const next = ctx.nextIrodoriTtsChunk(streamId, 91);
  await assert.rejects(ctx.nextIrodoriTtsChunk(streamId, 91), /重複/);
  const chunk = await next;
  assert.equal(chunk.audioText, "続きです。");
  assert.equal(chunk.audioDataUrl, "wav:続きです。");
  assert.equal(chunk.playbackRate, 1);
  assert.equal(ctx.cancelIrodoriTtsStream(streamId, 91), true);
  assert.equal((await ctx.nextIrodoriTtsChunk(streamId, 91)).done, true);
  assert.equal(streams.size, 0);
});
