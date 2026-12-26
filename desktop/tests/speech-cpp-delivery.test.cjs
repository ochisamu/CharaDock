// SPDX-License-Identifier: Apache-2.0
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Preferences } = require("../lib/preferences.cjs");
const { nativeSpeechChunk } = require("../lib/speech-cpp-delivery.cjs");
const { configuredTtsSetupIssue } = require("../lib/tts-readiness.cjs");
const { remoteTtsProviderSupported } = require("../lib/remote-voice-route.cjs");

function loadLegacy(t, data) {
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "voice-migration-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "preferences.json");
  fs.writeFileSync(file, JSON.stringify(data));
  const prefs = new Preferences(file);
  assert.equal(Object.hasOwn(prefs.publicState(), "irodoriV5Variant"), false);
  const stored = JSON.parse(fs.readFileSync(file));
  assert.equal(Object.hasOwn(stored, "irodoriV5Variant"), false);
  assert.doesNotMatch(JSON.stringify(stored), /"irodori-v5"/);
  return new Preferences(file).data;
}

test("legacy Irodori models migrate once, including voice, captions and decoder settings", t => {
  for (const [old, variant] of [["small","v5"],["mf","v5-pdd2"],["pdd-2","v5-pdd2"],["pdd-4","v5-pdd4"],["unknown","v5"]]) {
    const data = loadLegacy(t, { ttsProvider: "irodori-v5", irodoriV5Variant: old, speechCppPddDecoder: "w384-48k",
      characterTtsProfiles: { hero: { provider: "irodori-v5", irodoriVoiceId: "builtin-kohaku", irodoriCaption: "ゆっくり。", irodoriMode: "design" } } });
    assert.equal(data.ttsProvider, "speech-cpp");
    assert.equal(data.speechCppModelVariant, variant);
    assert.equal(data.speechCppPddDecoder, "w384-48k");
    const hero = data.characterTtsProfiles.hero;
    assert.equal(hero.provider, "speech-cpp");
    assert.equal(hero.irodoriVoiceId, "builtin-kohaku");
    assert.equal(hero.irodoriCaption, "ゆっくり。");
    assert.equal(hero.irodoriMode, "design");
  }
});

test("migrating one character leaves other supported native choices intact and retires WebGPU", t => {
  const data = loadLegacy(t, { ttsProvider: "speech-cpp", speechCppModelVariant: "v5-pdd4", irodoriV5Variant: "pdd-2",
    characterTtsProfiles: { a: { provider: "irodori-v5" }, b: { provider: "speech-cpp" }, c: { provider: "irodori-webgpu" } } });
  assert.equal(data.speechCppModelVariant, "v5-pdd4");
  assert.equal(data.characterTtsProfiles.a.speechCppModelVariant, "v5-pdd2");
  assert.equal(data.characterTtsProfiles.b.speechCppModelVariant, undefined);
  assert.equal(data.characterTtsProfiles.c.provider, "chibi-tts");
});

test("speech.cpp setup distinguishes missing engine and reference, including remote playback", () => {
  const state = { ttsEnabled: true, ttsProvider: "speech-cpp", speechCpp: { ready: false } };
  assert.equal(configuredTtsSetupIssue(state).target, "speechCppModelDownloadButton");
  state.speechCpp.modelReady = true;
  assert.equal(configuredTtsSetupIssue(state).target, "irodoriReferenceButton");
  assert.equal(remoteTtsProviderSupported(state.ttsProvider), true);
  assert.equal(remoteTtsProviderSupported("irodori-v5"), false);
});

test("native delivery keeps subtitles clean, limits tags and respects the chosen strength", () => {
  const input = "えっ、本当に？";
  const style = { dynamic: true, emotion: "surprised", caption: "驚いて。" };
  const make = (strength, text=input, enabled=true) => nativeSpeechChunk(text,
    { irodoriEmotionStrength: strength, irodoriAutoEmotion: enabled }, __filename, style, 1.1);
  assert.equal(make("subtle").synthesisText, input);
  assert.equal(make("expressive",input,false).synthesisText, input);
  const natural = make("natural"), expressive = make("expressive");
  assert.equal(natural.text, input);
  assert.match(natural.synthesisText, /<emphasis>えっ<\/emphasis>/);
  assert.match(expressive.synthesisText, /^\[quick gasp\]/);
  assert.ok(expressive.v5Options.cfg_scale_tag > natural.v5Options.cfg_scale_tag);
  assert.equal(make("natural",input.padEnd(4096,"あ")).synthesisText.length,4096);
});

test("native gentle acting adjusts tempo while preserving the speaker setting", () => {
  const settings = { irodoriMode: "design", irodoriCaption: "低い声。", irodoriEmotionStrength: "expressive" };
  const style = { dynamic: true, emotion: "sad", instruction: "静かに。" };
  const result = nativeSpeechChunk("今日は、休もうか。明日でもいいよ。", settings, "", style, 1.25);
  assert.ok(result.speed < 1.25 && result.speed > 1);
  assert.match(result.synthesisText, /<soft>今日は、休もうか<\/soft>。明日でもいいよ。$/);
  assert.equal(result.v5Options.voice_caption, settings.irodoriCaption);
  assert.equal(result.v5Options.cfg_scale_speaker, undefined);
  assert.throws(() => nativeSpeechChunk("今日は。",settings,"",style,1,true), /参照音声/);
});
