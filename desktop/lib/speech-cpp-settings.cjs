// SPDX-License-Identifier: Apache-2.0
const SPEECH_CPP_VARIANTS = Object.freeze({
  "v5-pdd2": Object.freeze({ cpuWorker: true, provider: "speech-cpp-v5-pdd2", label: "v5 Small PDD 2step", pdd: true, defaultSteps: 2 }),
  "v5-pdd4": Object.freeze({ cpuWorker: true, provider: "speech-cpp-v5-pdd4", label: "v5 Small PDD 4step", pdd: true, defaultSteps: 4 }),
  v5: Object.freeze({ cpuWorker: true, provider: "speech-cpp-v5", label: "v5 Small", stepsKey: "speechCppV5Steps", defaultSteps: 40 }),
});
function speechCppVariant(value) {
  return typeof value === "string" && Object.hasOwn(SPEECH_CPP_VARIANTS, value) ? value : "v5-pdd2";
}
function speechCppSteps(value, fallback = 40) {
  const number = Number(value);
  return value == null || value === "" || !Number.isFinite(number) ? fallback : Math.min(64, Math.max(1, Math.round(number)));
}
function speechCppPddDecoder(value) {
  return ["original", "w768-48k", "w384-48k"].includes(value) ? value : "w768-48k";
}
function speechCppRuntime(value) {
  return ["speech-cpp", "irodori-cpu"].includes(value) ? value : "auto";
}
function normalizeSpeechCppSettings(data = {}) {
  return {
    speechCppRuntime: speechCppRuntime(data.speechCppRuntime),
    speechCppModelVariant: speechCppVariant(data.speechCppModelVariant),
    speechCppPddDecoder: speechCppPddDecoder(data.speechCppPddDecoder),
    speechCppV5Steps: speechCppSteps(data.speechCppV5Steps),
  };
}
function speechCppConfiguration(data = {}, managedPaths = {}, cpuExecutable = "", hasGpu = true) {
  const variant = speechCppVariant(data.speechCppModelVariant);
  const model = SPEECH_CPP_VARIANTS[variant];
  const runtime = speechCppRuntime(data.speechCppRuntime);
  const useCpu = cpuExecutable && (runtime === "irodori-cpu" || (runtime === "auto" && !hasGpu));
  return {
    variant,
    ...(useCpu ? { runtime: "irodori-cpu" } : {}),
    steps: model.pdd ? model.defaultSteps : speechCppSteps(data[model.stepsKey], model.defaultSteps),
    ...(model.pdd ? { codecDecoder: speechCppPddDecoder(data.speechCppPddDecoder) } : {}),
    executablePath: useCpu ? cpuExecutable : managedPaths.executablePath || "",
    modelPath: managedPaths.modelPath || "",
  };
}
module.exports = { SPEECH_CPP_VARIANTS, speechCppRuntime, speechCppVariant, speechCppPddDecoder, speechCppSteps, normalizeSpeechCppSettings, speechCppConfiguration };
