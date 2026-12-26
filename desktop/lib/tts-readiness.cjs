// SPDX-License-Identifier: Apache-2.0

const ENGINES = {
  "supertonic-3": { key: "supertonic", name: "Supertonic 3", target: "supertonicModelDownloadButton", ja: "サンプルをダウンロード", en: "Download sample" },
  "speech-cpp": { key: "speechCpp", name: "Irodori TTS v5", target: "speechCppModelDownloadButton", ja: "モデルをダウンロード", en: "Download model" },
  "sbv2-jp-extra": { key: "sbv2", name: "Style-Bert-VITS2 JP-Extra", target: "sbv2ModelAddButton", ja: "AIVMXモデルを追加", en: "Add AIVMX model" },
};

function ttsSetupIssue(provider, status, language) {
  const engine = ENGINES[provider];
  if (!engine || !status) return null;
  const { name, target, ja, en } = engine;
  const local = (japanese, english) => language === "en" ? english : japanese;
  if (provider === "speech-cpp" && status.modelReady && status.referenceRequired !== false && !status.referenceReady) {
    return { target: "irodoriReferenceButton", message: local(name + "の参照音声を追加・選択してください。", "Add or select a reference voice for " + name + ".") };
  }
  if (status.ready) return null;
  return { target, message: local(
    name + "のモデルがありません。「" + ja + "」を選ぶか、音声方式を変更してください。",
    name + " has no usable model. Choose “" + en + "” or select another voice method.",
  ) };
}

function ttsSetupGuidance(provider, status = {}, language = "ja") {
  return ttsSetupIssue(provider, status, language)?.message || "";
}

function configuredTtsSetupIssue(state) {
  if (!state.ttsEnabled) return null;
  const key = ENGINES[state.ttsProvider]?.key;
  return key ? ttsSetupIssue(state.ttsProvider, state[key], state.language) : null;
}

module.exports = { ttsSetupGuidance, configuredTtsSetupIssue };
