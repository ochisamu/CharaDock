// SPDX-License-Identifier: Apache-2.0
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const {
  EmbeddedTtsModels,
  TTS_MODELS,
  downloadVerifiedFile,
  requiredPaths,
  sha256File,
} = require("../lib/tts-model-download.cjs");

function temporaryDirectory() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "charadock-tts-model-test-"));
}

function streamResponse(bytes) {
  return new Response(bytes, { status: 200 });
}

function sha256(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function incrementalFixtureModel() {
  const shared = Buffer.from("shared model payload");
  const changed = Buffer.from("new duration payload");
  return {
    model: {
      id: "fixture-webgpu",
      label: "Fixture WebGPU",
      description: "Incremental download fixture",
      directoryName: "fixture-v2",
      obsoleteDirectoryNames: ["fixture-v1"],
      downloadBytes: shared.length + changed.length,
      sourceUrl: "https://example.invalid/source",
      licenseUrl: "https://example.invalid/license",
      files: [
        {
          name: "shared.onnx",
          relativePath: "models/shared.onnx",
          url: "https://example.invalid/shared.onnx",
          bytes: shared.length,
          sha256: sha256(shared),
        },
        {
          name: "duration.onnx",
          relativePath: "models/duration.onnx",
          url: "https://example.invalid/duration.onnx",
          bytes: changed.length,
          sha256: sha256(changed),
        },
      ],
    },
    shared,
    changed,
  };
}

test("TTS model manifests have fixed sizes and SHA-256 values", () => {
  assert.deepEqual(Object.keys(TTS_MODELS), ["speech-cpp-v5-pdd4", "speech-cpp-v5-pdd2", "speech-cpp-v5", "supertonic-3"]);
  for (const model of Object.values(TTS_MODELS)) {
    const files = [model.runtime, model.archive, ...(model.files || [])].filter(Boolean);
    assert.equal(files.reduce((sum, file) => sum + file.bytes, 0), model.downloadBytes);
    for (const file of files) {
      assert.match(file.url, /^https:\/\//);
      assert.match(file.sha256, /^[a-f0-9]{64}$/);
      assert.ok(file.bytes > 0);
    }
  }
});

test("downloadVerifiedFile streams, hashes, and atomically stores a file", async (t) => {
  const directory = temporaryDirectory();
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const bytes = Buffer.from("verified local voice model");
  const destination = path.join(directory, "nested", "model.onnx");
  let progress = 0;
  await downloadVerifiedFile({
    fetchImpl: async () => streamResponse(bytes),
    file: {
      name: "model.onnx",
      url: "https://example.invalid/model.onnx",
      bytes: bytes.length,
      sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
    },
    destination,
    onChunk: (value) => { progress += value; },
  });
  assert.deepEqual(fs.readFileSync(destination), bytes);
  assert.equal(progress, bytes.length);
  assert.equal(fs.existsSync(`${destination}.download`), false);
});

test("downloadVerifiedFile rejects a hash mismatch", async (t) => {
  const directory = temporaryDirectory();
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const bytes = Buffer.from("bad model");
  const destination = path.join(directory, "model.onnx");
  await assert.rejects(downloadVerifiedFile({
    fetchImpl: async () => streamResponse(bytes),
    file: {
      name: "model.onnx",
      url: "https://example.invalid/model.onnx",
      bytes: bytes.length,
      sha256: "0".repeat(64),
    },
    destination,
  }), /SHA-256/);
  assert.equal(fs.existsSync(destination), false);
});

test("sha256File hashes large files without monopolizing the event loop", async (t) => {
  const directory = temporaryDirectory();
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const bytes = Buffer.alloc(10 * 1024 * 1024, 0x5a);
  const filePath = path.join(directory, "large-model.onnx");
  fs.writeFileSync(filePath, bytes);
  let immediateRan = false;
  setImmediate(() => { immediateRan = true; });

  const result = await sha256File(filePath, { expectedBytes: bytes.length });

  assert.equal(result.sha256, sha256(bytes));
  assert.equal(result.bytes, bytes.length);
  assert.equal(immediateRan, true);
});

test("incremental model update hardlinks verified files and downloads only changed files", async (t) => {
  const directory = temporaryDirectory();
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const { model, shared, changed } = incrementalFixtureModel();
  const oldDirectory = path.join(directory, "fixture-v1");
  const oldShared = path.join(oldDirectory, "models", "shared.onnx");
  fs.mkdirSync(path.dirname(oldShared), { recursive: true });
  fs.writeFileSync(oldShared, shared);
  fs.writeFileSync(path.join(oldDirectory, "models", "duration.onnx"), Buffer.from("old duration payload"));
  const oldSharedInode = fs.statSync(oldShared).ino;
  const fetched = [];
  const progressPhases = [];
  const models = new EmbeddedTtsModels(directory, {
    models: { [model.id]: model },
    fetchImpl: async (url) => {
      fetched.push(url);
      if (url === model.files[1].url) return streamResponse(changed);
      if (url === model.files[0].url) return streamResponse(shared);
      return new Response(null, { status: 404 });
    },
  });

  assert.equal(models.status(model.id).upgradeAvailable, true);
  assert.equal(models.installedPaths(model.id).modelDirectory, oldDirectory);
  const status = await models.download(model.id, (value) => progressPhases.push(value.progress?.phase));

  const destination = path.join(directory, model.directoryName);
  assert.deepEqual(fetched, [model.files[1].url]);
  assert.deepEqual(fs.readFileSync(path.join(destination, "models", "shared.onnx")), shared);
  assert.deepEqual(fs.readFileSync(path.join(destination, "models", "duration.onnx")), changed);
  assert.equal(fs.statSync(path.join(destination, "models", "shared.onnx")).ino, oldSharedInode);
  assert.ok(progressPhases.includes("verifying"));
  assert.ok(progressPhases.includes("reusing"));
  assert.equal(fs.existsSync(oldDirectory), false);
  assert.equal(status.installed, true);
  assert.equal(status.upgradeAvailable, false);
});

test("failed incremental update keeps the old model and removes temporary output", async (t) => {
  const directory = temporaryDirectory();
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const { model, shared } = incrementalFixtureModel();
  const oldDirectory = path.join(directory, "fixture-v1");
  const oldShared = path.join(oldDirectory, "models", "shared.onnx");
  fs.mkdirSync(path.dirname(oldShared), { recursive: true });
  fs.writeFileSync(oldShared, shared);
  fs.writeFileSync(path.join(oldDirectory, "models", "duration.onnx"), Buffer.from("old duration payload"));
  const models = new EmbeddedTtsModels(directory, {
    models: { [model.id]: model },
    fetchImpl: async () => streamResponse(Buffer.from("corrupt")),
  });

  await assert.rejects(models.download(model.id), /サイズ|SHA-256/);

  assert.equal(fs.existsSync(oldDirectory), true);
  assert.deepEqual(fs.readFileSync(oldShared), shared);
  assert.equal(fs.existsSync(path.join(directory, model.directoryName)), false);
  assert.deepEqual(fs.readdirSync(directory).filter((name) => name.startsWith(".download-")), []);
  assert.equal(models.status(model.id).upgradeAvailable, true);

  models.remove(model.id);
  assert.equal(fs.existsSync(oldDirectory), false);
  assert.equal(models.status(model.id).upgradeAvailable, false);
});

test("managed model status only reports complete installations", (t) => {
  const directory = temporaryDirectory();
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const models = new EmbeddedTtsModels(directory, { platform: "win32" });
  for (const model of Object.values(TTS_MODELS)) {
    assert.equal(models.status(model.id).installed, false);
    const destination = path.join(directory, model.directoryName);
    for (const filePath of requiredPaths(model, destination)) {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, "test");
    }
    assert.equal(models.status(model.id).installed, true);
    assert.equal(models.status(model.id).supported, true);
  }
});

test("stale managed downloads are cleaned without touching other folders", (t) => {
  const directory = temporaryDirectory();
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const stale = path.join(directory, ".download-speech-cpp-v5-1234");
  const staleInt4 = path.join(directory, ".download-speech-cpp-v5-pdd2-5678");
  const unrelated = path.join(directory, ".download-user-backup-1234");
  fs.mkdirSync(stale, { recursive: true });
  fs.mkdirSync(staleInt4, { recursive: true });
  fs.mkdirSync(unrelated, { recursive: true });
  new EmbeddedTtsModels(directory, { platform: "win32" });
  assert.equal(fs.existsSync(stale), false);
  assert.equal(fs.existsSync(staleInt4), false);
  assert.equal(fs.existsSync(unrelated), true);
});

function speechCppUpgradeFixture(t) {
  const root = temporaryDirectory();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const base = TTS_MODELS["speech-cpp-v5"];
  const model = { ...base, reuseDirectoryNames: ["previous-a","previous-b","previous-c"], files: base.files.map(file => ({ ...file,
    bytes: Buffer.byteLength(file.name), sha256: sha256(file.name) })) };
  const library = new EmbeddedTtsModels(root, { platform: "win32", models: { ...TTS_MODELS, [model.id]: model } });
  function install(name) {
    const dir = path.join(root, name);
    for (const file of requiredPaths(model, dir)) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, path.basename(file));
    }
    return dir;
  }
  return { root, library, model, install, weights: dir => path.join(dir, model.files[0].relativePath) };
}

test("speech.cpp retires all registered generations after migration without losing shared weights", async t => {
  const { library, model, install, weights } = speechCppUpgradeFixture(t);
  const old = model.reuseDirectoryNames.map(install);
  const current = install(model.directoryName);
  const unrelated = ["speech-cpp-irodori-small-v0.12.0", TTS_MODELS["speech-cpp-v5-pdd2"].directoryName,
    TTS_MODELS["speech-cpp-v5-pdd4"].directoryName, "speech-cpp-irodori-mf-v0.99.0", "my-model"].map(install);
  fs.unlinkSync(weights(current));
  fs.linkSync(weights(old[0]), weights(current));
  assert.deepEqual(await library.cleanupSpeechCppVersions(), model.reuseDirectoryNames);
  assert.ok(old.every(dir => !fs.existsSync(dir)));
  assert.ok(unrelated.every(dir => fs.existsSync(weights(dir))));
  assert.equal(fs.readFileSync(library.installedPaths(model.id).modelPath, "utf8"), model.files[0].name);
  assert.deepEqual(await library.cleanupSpeechCppVersions(), []);
});

test("speech.cpp keeps the previous installation on a failed update, missing DLL or corrupted replacement", async t => {
  const { library, model, install, weights } = speechCppUpgradeFixture(t);
  const old = install(model.reuseDirectoryNames[0]);
  library.fetchImpl = async () => { throw new Error("offline"); };
  await assert.rejects(library.download(model.id), /offline/);
  assert.deepEqual(await library.cleanupSpeechCppVersions(), []);
  assert.equal(library.installedPaths(model.id).modelDirectory, old);
  const current = install(model.directoryName);
  fs.unlinkSync(path.join(current, "runtime", "speech.dll"));
  assert.deepEqual(await library.cleanupSpeechCppVersions(), []);
  assert.equal(library.installedPaths(model.id).modelDirectory, old);
  install(model.directoryName);
  fs.writeFileSync(weights(current), Buffer.alloc(model.files[0].bytes));
  assert.deepEqual(await library.cleanupSpeechCppVersions(), []);
  assert.ok(fs.existsSync(weights(old)));
});

test("speech.cpp skips user files, directory links and unrelated providers", async t => {
  const { root, library, model, install, weights } = speechCppUpgradeFixture(t);
  install(model.directoryName);
  const [first, second, third] = model.reuseDirectoryNames;
  const custom = install(first);
  fs.writeFileSync(path.join(custom, "reference.wav"), "voice");
  const external = install("private");
  fs.symlinkSync(external, path.join(root, second), "junction");
  const normal = install(third);
  assert.deepEqual(await library.cleanupSpeechCppVersions("speech-cpp-v5-pdd2"), []);
  assert.deepEqual(await library.cleanupSpeechCppVersions(model.id), [third]);
  assert.ok(!fs.existsSync(normal));
  assert.ok(fs.existsSync(weights(external)));
  assert.ok(fs.existsSync(path.join(root, second)));
  assert.equal(fs.readFileSync(path.join(custom, "reference.wav"), "utf8"), "voice");
});
