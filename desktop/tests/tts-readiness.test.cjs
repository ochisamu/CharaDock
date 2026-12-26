// SPDX-License-Identifier: Apache-2.0
const assert = require("node:assert/strict");
const test = require("node:test");

const { ttsSetupGuidance, configuredTtsSetupIssue } = require("../lib/tts-readiness.cjs");

test("TTS readiness gives an actionable download-or-change message for missing models", () => {
  assert.match(ttsSetupGuidance("supertonic-3", { ready: false }, "ja"), /サンプルをダウンロード.*音声方式を変更/);
  assert.match(ttsSetupGuidance("speech-cpp", { modelReady: false }, "en"), /Download model.*another voice method/);
  assert.equal(ttsSetupGuidance("chibi-tts", { ready: true }, "ja"), "");
  assert.match(ttsSetupGuidance("sbv2-jp-extra", { ready: false }, "ja"), /AIVMXモデルを追加/);
});

test("Irodori readiness distinguishes reference mode from voice design", () => {
  assert.match(ttsSetupGuidance("speech-cpp", { modelReady: true, referenceReady: false }, "ja"), /参照音声/);
  assert.equal(ttsSetupGuidance("speech-cpp", {modelReady: true, referenceRequired: false, ready: true}, "en"), "");
});

test("desktop voice setup follows the selected character's engine and opens the specific missing prerequisite", () => {
  for (const [ttsProvider, key, target] of [
    ["supertonic-3", "supertonic", "supertonicModelDownloadButton"],
    ["speech-cpp", "speechCpp", "speechCppModelDownloadButton"],
    ["sbv2-jp-extra", "sbv2", "sbv2ModelAddButton"],
  ]) {
    const state = {ttsEnabled: true, ttsProvider, [key]: {ready: false}};
    assert.equal(configuredTtsSetupIssue(state).target, target);
    assert.equal(configuredTtsSetupIssue({...state, ttsEnabled: false}), null);
    assert.equal(configuredTtsSetupIssue({...state, [key]: {ready: true}}), null);
  }
  for (const ttsProvider of ["chibi-tts", "system", "style-bert-vits2"]) {
    assert.equal(configuredTtsSetupIssue({ttsEnabled: true, ttsProvider}), null);
  }
  const irodori = status => configuredTtsSetupIssue({ttsEnabled: true, ttsProvider: "speech-cpp", speechCpp: status}).target;
  assert.equal(irodori({modelReady: true, referenceReady: false}), "irodoriReferenceButton");
});
