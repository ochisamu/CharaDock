// SPDX-License-Identifier: Apache-2.0
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { Sbv2ModelLibrary, normalizeManifest } = require("../lib/sbv2-models.cjs");
const { diskCacheStorage } = require("../lib/sbv2-cache.cjs");
const { createStderrCollector, isBenignOrtAssignmentWarning } = require("../lib/sbv2-worker-client.cjs");
const { windowsStoreLocalState } = require("../lib/windows-store-data.cjs");

const manifest = {
  name: "Test Voice",
  modelArchitecture: "Style-Bert-VITS2 (JP-Extra)",
  version: "1.0.0",
  speakers: [{ name: "Speaker", localId: 2, supportedLanguages: ["ja"], styles: [
    { name: "Normal", localId: 3 },
    { name: "Happy", localId: 4 },
  ] }],
};

test("JP-Extra hides ONNX provider assignment diagnostics but keeps real errors", () => {
  assert.equal(isBenignOrtAssignmentWarning("VerifyEachNodeIsAssignedToAnEp Some nodes were not assigned"), true);
  assert.equal(isBenignOrtAssignmentWarning("model file is missing"), false);
});

test("JP-Extra stderr collector joins split provider warnings without hiding later errors", async () => {
  const logged = [];
  const collector = createStderrCollector((value) => logged.push(value), 5);
  collector.push("Some nodes were not assi");
  collector.push("gned to the preferred execution providers");
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(logged, []);
  collector.push("model file is missing");
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(logged, ["model file is missing"]);
});

test("JP-Extra AIVMX models are copied into app-owned storage and remain selectable", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "charadock-sbv2-models-"));
  const source = path.join(root, "external.aivmx");
  fs.writeFileSync(source, Buffer.from("model bytes"));
  const library = new Sbv2ModelLibrary(path.join(root, "app-models"));
  const imported = await library.importAivmx(source, manifest, []);
  fs.unlinkSync(source);

  assert.equal(imported.record.architecture, "Style-Bert-VITS2 (JP-Extra)");
  assert.equal(fs.readFileSync(library.modelPath(imported.record), "utf8"), "model bytes");
  assert.equal(library.selectedModel(imported.models, imported.record.id).id, imported.record.id);
  assert.deepEqual(library.publicModels(imported.models, imported.record.id)[0].speakers[0].styles.map((style) => style.localId), [3, 4]);

  assert.deepEqual(library.remove(imported.models, imported.record.id), []);
  assert.equal(fs.existsSync(library.modelDirectory(imported.record.id)), false);
});

test("model import rejects standard SBV2 and accepts JP-Extra only", () => {
  assert.throws(() => normalizeManifest({ ...manifest, modelArchitecture: "Style-Bert-VITS2" }), /JP-Extra/);
  assert.equal(normalizeManifest(manifest).speakers[0].localId, 2);
});

test("a Store package uses its LocalState path across app versions", () => {
  const localAppData = String.raw`C:\Users\Test\AppData\Local`;
  const packageExecutable = String.raw`C:\Program Files\WindowsApps\ochisamu.CharaDock_0.9.3.0_x64__prnprem649zvr\CharaDock.exe`;
  const expected = String.raw`C:\Users\Test\AppData\Local\Packages\ochisamu.CharaDock_prnprem649zvr\LocalState`;
  assert.equal(windowsStoreLocalState({ windowsStore: true, executablePath: packageExecutable, localAppData }), expected);
  assert.equal(windowsStoreLocalState({ windowsStore: true, executablePath: packageExecutable.replace("0.9.3.0", "1.0.0.0"), localAppData }), expected);
  assert.equal(windowsStoreLocalState({ windowsStore: false, executablePath: packageExecutable, localAppData }), "");
  assert.equal(windowsStoreLocalState({ windowsStore: true, executablePath: String.raw`C:\CharaDock\CharaDock.exe`, localAppData }), "");
});

test("JP-Extra creates new model files locally and can still read existing Roaming models", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "charadock-sbv2-store-models-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const oldPath = path.join(root, "Roaming", "sbv2-models");
  const newPath = path.join(root, "LocalState", "sbv2-models");
  const source = path.join(root, "voice.aivmx");
  fs.writeFileSync(source, "model bytes");
  const oldLibrary = new Sbv2ModelLibrary(oldPath);
  const existing = await oldLibrary.importAivmx(source, manifest);
  const library = new Sbv2ModelLibrary(newPath, { legacyDirectory: oldPath });
  assert.equal(library.modelPath(existing.record), oldLibrary.modelPath(existing.record));
  assert.ok(library.isReady(existing.record));

  const imported = await library.importAivmx(source, manifest, existing.models);
  assert.equal(library.modelPath(imported.record), path.join(newPath, imported.record.id, "model.aivmx"));
  assert.deepEqual(fs.readdirSync(oldPath), [existing.record.id]);
});

test("JP-Extra writes downloaded assets to the local cache and reuses earlier cached bytes", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "charadock-sbv2-store-cache-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const oldPath = path.join(root, "Roaming", "sbv2-cache");
  const newPath = path.join(root, "LocalState", "sbv2-cache");
  const asset = "https://example.com/dictionary";
  const oldCache = await diskCacheStorage(oldPath).open("test");
  await oldCache.put(asset, new Response("existing bytes"));

  const cache = await diskCacheStorage(newPath, oldPath).open("test");
  assert.equal(await (await cache.match(asset)).text(), "existing bytes");
  await cache.put(asset, new Response("updated bytes"));
  assert.equal(await (await cache.match(asset)).text(), "updated bytes");
  assert.equal(await (await oldCache.match(asset)).text(), "existing bytes");

  const unavailable = path.join(root, "unavailable-cache");
  fs.writeFileSync(unavailable, "not a cache directory");
  const cacheWithUnavailableRoaming = await diskCacheStorage(newPath, unavailable).open("other-model");
  assert.equal(await cacheWithUnavailableRoaming.match(asset), undefined);
  await cacheWithUnavailableRoaming.put(asset, new Response("local bytes"));
  assert.equal(await (await cacheWithUnavailableRoaming.match(asset)).text(), "local bytes");
});
