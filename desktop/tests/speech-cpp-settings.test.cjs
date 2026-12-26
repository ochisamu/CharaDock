// SPDX-License-Identifier: Apache-2.0
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {Preferences}=require("../lib/preferences.cjs");
const {speechCppConfiguration,normalizeSpeechCppSettings}=require("../lib/speech-cpp-settings.cjs");
const {EmbeddedTtsModels,TTS_MODELS,requiredPaths}=require("../lib/tts-model-download.cjs");
test("retired and invalid variants use PDD 2step, with automatic and manual runtime selection", () => {
  const paths = { executablePath: "gpu", modelPath: "pdd.gguf" };
  for (const variant of ["small","mf","v5-mf",undefined,"../custom","constructor"]) {
    const data = normalizeSpeechCppSettings({speechCppModelVariant: variant});
    assert.equal(data.speechCppModelVariant, "v5-pdd2");
    assert.equal(speechCppConfiguration(data, paths, "cpu", false).executablePath, "cpu");
    assert.equal(speechCppConfiguration(data, paths, "cpu", true).executablePath, "gpu");
    assert.equal(speechCppConfiguration({...data, speechCppRuntime: "speech-cpp"}, paths, "cpu", false).executablePath, "gpu");
    assert.equal(speechCppConfiguration(data, paths, "", false).executablePath, "gpu");
  }
});

test("noise reduction preference persists and rejects non-boolean settings", t => {
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"enhancement-settings-"));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const file=path.join(directory,'preferences.json'),prefs=new Preferences(file);
  assert.equal(prefs.publicState().speechEnhancementEnabled,false);
  prefs.patch({speechEnhancementEnabled:true});prefs.patch({speechEnhancementEnabled:'false'});
  assert.equal(new Preferences(file).publicState().speechEnhancementEnabled,true);
});
test("v5 keeps its own steps and requires its matching downloaded runtime", () => {
  const data = { speechCppModelVariant: "v5", speechCppExecutablePath: "old.exe", speechCppModelPath: "mf.gguf", speechCppV5Steps: 24 };
  assert.deepEqual(speechCppConfiguration(data), { variant: "v5", steps: 24, executablePath: "", modelPath: "" });
  assert.deepEqual(speechCppConfiguration(data, { executablePath: "v5.exe", modelPath: "v5.gguf" }),
    { variant: "v5", steps: 24, executablePath: "v5.exe", modelPath: "v5.gguf" });
});

test("PDD shares a decoder preference and keeps each fixed checkpoint separate from v5", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pdd-settings-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "preferences.json");
  const library = new EmbeddedTtsModels(dir, {platform:"win32"});
  const prefs = new Preferences(file);
  for (const steps of [4, 2]) {
    const variant = "v5-pdd" + steps, id = "speech-cpp-" + variant;
    prefs.patch({speechCppModelVariant: variant, speechCppPddDecoder:"w384-48k", speechCppV5Steps:29});
    const saved = new Preferences(file).publicState();
    assert.equal(saved.speechCppModelVariant, variant);
    assert.equal(saved.speechCppV5Steps, 29);
    assert.equal(library.isInstalled(id), false);
    const paths = requiredPaths(TTS_MODELS[id], path.join(dir,TTS_MODELS[id].directoryName));
    for (const p of paths) { fs.mkdirSync(path.dirname(p), {recursive:true}); fs.writeFileSync(p, "fixture"); }
    const cfg = speechCppConfiguration(saved, library.installedPaths(id));
    assert.equal(cfg.codecDecoder, "w384-48k");
    assert.equal(cfg.steps, steps);
    assert.ok(cfg.modelPath.endsWith(`PDD-${steps}step-v5-Q8_0.gguf`));
    fs.unlinkSync(paths.find(p => p.endsWith("ggml-base.dll")));
    assert.equal(library.isInstalled(id), false);
  }
  prefs.patch({ speechCppPddDecoder:"unexpected" });
  assert.equal(prefs.publicState().speechCppPddDecoder, "w768-48k");
});

test("CPU runtime supports automatic selection, persists and reuses only managed v5 models", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "irodori-cpu-settings-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "preferences.json");
  const prefs = new Preferences(file);
  assert.equal(prefs.publicState().speechCppRuntime, "auto");
  prefs.patch({ speechCppRuntime: "irodori-cpu" });
  assert.equal(new Preferences(file).publicState().speechCppRuntime, "irodori-cpu");
  const paths = { modelPath: "shared.gguf", executablePath: "speech.exe" };
  for (const variant of ["v5", "v5-pdd2", "v5-pdd4"]) {
    const opts = { speechCppModelVariant: variant, speechCppRuntime: "irodori-cpu" };
    const normal = speechCppConfiguration(opts, paths);
    assert.equal(normal.executablePath, paths.executablePath);
    const selected = speechCppConfiguration(opts, paths, "irodori-cpu.exe");
    assert.deepEqual(selected, { ...normal, runtime: "irodori-cpu", executablePath: "irodori-cpu.exe" });
  }
  prefs.patch({ speechCppRuntime: "fake.exe" });
  assert.equal(new Preferences(file).publicState().speechCppRuntime, "auto");
});
