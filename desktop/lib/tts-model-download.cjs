// SPDX-License-Identifier: Apache-2.0
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

const fsp = fs.promises;
const HASH_YIELD_BYTES = 8 * 1024 * 1024;
const TTS_MODELS = Object.freeze({
  "speech-cpp-v5-pdd4": Object.freeze(require("./speech-cpp-v5-pdd4-manifest.json")),
  "speech-cpp-v5-pdd2": Object.freeze(require("./speech-cpp-v5-pdd2-manifest.json")),
  "speech-cpp-v5": Object.freeze(require("./speech-cpp-v5-manifest.json")),
  "supertonic-3": Object.freeze({
    id: "supertonic-3",
    label: "Supertonic 3 · int8",
    description: "10種類の声を選べる公式sherpa-onnx向け軽量モデル。CPUで処理します。",
    directoryName: "sherpa-onnx-supertonic-3-tts-int8-2026-05-11",
    downloadBytes: 128_774_318,
    sourceUrl: "https://github.com/k2-fsa/sherpa-onnx",
    licenseUrl: "https://github.com/k2-fsa/sherpa-onnx/releases/tag/tts-models",
    archive: Object.freeze({
      archiveName: "sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2",
      url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2",
      bytes: 128_774_318,
      sha256: "82fa96f91c4ef8abaae3a14a3f4153facf88bed821d1f7331cec2700f432c427",
    }),
  }),
});

function modelForId(provider) {
  return Object.hasOwn(TTS_MODELS, provider) ? TTS_MODELS[provider] : null;
}

function runProcess(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk) => { stderr += String(chunk || ""); });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`モデルの展開に失敗しました (${code}): ${stderr.trim()}`));
    });
  });
}

function isFile(filePath) {
  try { return fs.statSync(filePath).isFile(); } catch { return false; }
}

function requiredPaths(model, directory) {
  if (model.engine === "speech-cpp") return [
    ...["speech.exe", ...(model.runtime.requiredDlls || ["speech.dll"])].map(name => path.join(directory, "runtime", name)),
    ...model.files.map(file => path.join(directory, file.relativePath)),
  ];
  if (model.id === "supertonic-3") return [
    "duration_predictor.int8.onnx", "text_encoder.int8.onnx", "vector_estimator.int8.onnx",
    "vocoder.int8.onnx", "tts.json", "unicode_indexer.bin", "voice.bin",
  ].map((name) => path.join(directory, name));
  return model.files.map((file) => path.join(directory, file.relativePath));
}

function assertEnoughDiskSpace(directory, requiredBytes) {
  if (typeof fs.statfsSync !== "function") return;
  const stats = fs.statfsSync(directory);
  const available = Number(stats.bavail) * Number(stats.bsize);
  const required = Math.ceil(requiredBytes * 1.15) + 64 * 1024 * 1024;
  if (Number.isFinite(available) && available < required) {
    const requiredGb = (required / 1024 / 1024 / 1024).toFixed(1);
    throw new Error(`モデルの保存容量が不足しています（空き容量を約${requiredGb}GB以上確保してください）。`);
  }
}

async function assertEnoughDiskSpaceAsync(directory, requiredBytes) {
  if (typeof fsp.statfs !== "function") return;
  const stats = await fsp.statfs(directory);
  const available = Number(stats.bavail) * Number(stats.bsize);
  const required = Math.ceil(requiredBytes * 1.15) + 64 * 1024 * 1024;
  if (Number.isFinite(available) && available < required) {
    const requiredGb = (required / 1024 / 1024 / 1024).toFixed(1);
    throw new Error(`モデルの保存容量が不足しています（空き容量を約${requiredGb}GB以上確保してください）。`);
  }
}

function yieldToEventLoop() {
  return new Promise((resolve) => setImmediate(resolve));
}

async function sha256File(filePath, { expectedBytes, onChunk } = {}) {
  const hash = crypto.createHash("sha256");
  let received = 0;
  let bytesSinceYield = 0;
  for await (const chunk of fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 })) {
    hash.update(chunk);
    received += chunk.length;
    bytesSinceYield += chunk.length;
    onChunk?.(chunk.length);
    if (bytesSinceYield >= HASH_YIELD_BYTES) {
      bytesSinceYield = 0;
      await yieldToEventLoop();
    }
  }
  if (Number.isFinite(expectedBytes) && received !== expectedBytes) {
    return { bytes: received, sha256: null };
  }
  return { bytes: received, sha256: hash.digest("hex") };
}

function managedSourceDirectories(baseDirectory, model) {
  const names = [model?.directoryName, ...(model?.reuseDirectoryNames || []), ...(model?.obsoleteDirectoryNames || [])];
  const seen = new Set();
  return names.flatMap((directoryName) => {
    if (!directoryName || path.basename(directoryName) !== directoryName || seen.has(directoryName)) return [];
    seen.add(directoryName);
    const directory = path.resolve(baseDirectory, directoryName);
    return path.dirname(directory) === baseDirectory ? [directory] : [];
  });
}

// Old packages can contain user-added recordings. Only retire a known, unmodified
// directory layout. Never recurse through a junction or a symlink.
async function isManagedSpeechCppPackage(directory, model) {
  const files = new Set(model.files.map(file => file.relativePath));
  const allowed = /^(?:runtime\/(?:speech\.(?:exe|dll|lib|h)|ggml[-\w]*\.dll)|licenses\/runtime\/(?:cpp-httplib-MIT|ggml-MIT|miniaudio|speech-cpp-MIT)\.txt)$/;
  async function inspect(relative) {
    const entries = await fsp.readdir(path.join(directory, relative), { withFileTypes: true });
    for (const entry of entries) {
      const name = relative ? relative + "/" + entry.name : entry.name;
      if (entry.isDirectory()) {
        if (!["runtime", "models", "licenses", "licenses/runtime", "licenses/model"].includes(name) || !await inspect(name)) return false;
      } else if (!entry.isFile() || (!files.has(name) && !allowed.test(name))) return false;
    }
    return true;
  }
  return (await fsp.lstat(directory)).isDirectory() && await inspect("")
    && isFile(path.join(directory, "runtime", "speech.exe"))
    && model.files.some(file => file.name.endsWith(".gguf") && isFile(path.join(directory, file.relativePath)));
}

async function verifySpeechCppReplacement(directory, model) {
  if (!(await fsp.lstat(directory)).isDirectory()) return false;
  const root = await fsp.realpath(directory);
  for (const file of requiredPaths(model, directory)) {
    const stat = await fsp.lstat(file);
    if (!stat.isFile() || !stat.size) return false;
    if (await fsp.realpath(file) !== path.join(root, path.relative(directory, file))) return false;
  }
  for (const file of model.files) {
    const digest = await sha256File(path.join(directory, file.relativePath), { expectedBytes: file.bytes });
    if (digest.sha256 !== file.sha256) return false;
  }
  return true;
}

function managedFilePath(directory, relativePath) {
  const root = path.resolve(directory);
  const candidate = path.resolve(root, relativePath);
  const prefix = `${root}${path.sep}`;
  return candidate.startsWith(prefix) ? candidate : null;
}

async function findVerifiedReusableFile({ baseDirectory, model, file }) {
  for (const directory of managedSourceDirectories(baseDirectory, model)) {
    const candidate = managedFilePath(directory, file.relativePath);
    if (!candidate) continue;
    try {
      const stats = await fsp.lstat(candidate);
      if (!stats.isFile() || stats.isSymbolicLink() || stats.size !== file.bytes) continue;
      const digest = await sha256File(candidate, { expectedBytes: file.bytes });
      if (digest.sha256 === file.sha256) return candidate;
    } catch {}
  }
  return null;
}

async function reuseVerifiedFile({ source, destination, file }) {
  await fsp.mkdir(path.dirname(destination), { recursive: true });
  try {
    await fsp.link(source, destination);
    return "hardlink";
  } catch (linkError) {
    try {
      await fsp.copyFile(source, destination, fs.constants.COPYFILE_EXCL);
      const digest = await sha256File(destination, { expectedBytes: file.bytes });
      if (digest.sha256 !== file.sha256) throw new Error(`${file.name}の再利用後のSHA-256が一致しません。`);
      return "copy";
    } catch (copyError) {
      await fsp.rm(destination, { force: true }).catch(() => {});
      if (copyError?.code === "EEXIST") throw linkError;
      throw copyError;
    }
  }
}

async function downloadVerifiedFile({ fetchImpl, file, destination, onChunk }) {
  const response = await fetchImpl(file.url, { redirect: "follow" });
  if (!response?.ok || !response.body) throw new Error(`モデルをダウンロードできませんでした (HTTP ${response?.status || "unknown"})`);
  await fsp.mkdir(path.dirname(destination), { recursive: true });
  const temporaryPath = `${destination}.download`;
  const output = await fsp.open(temporaryPath, "w", 0o600);
  const hash = crypto.createHash("sha256");
  let received = 0;
  try {
    const reader = response.body.getReader();
    // Batch small HTTP chunks into bounded writes, particularly for multi-GB GGUF files on Windows.
    const batch = [];
    let pending = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (!done) {
        batch.push(Buffer.from(value));
        pending += value.byteLength;
        if (pending < 1024 * 1024) continue;
      }
      if (pending) {
        const chunk = Buffer.concat(batch, pending);
        await output.writeFile(chunk);
        hash.update(chunk);
        received += pending;
        onChunk?.(pending);
        batch.length = 0;
        pending = 0;
      }
      if (done) break;
    }
    await output.close();
    if (received !== file.bytes) throw new Error(`${file.name}のダウンロードサイズが一致しません。`);
    if (hash.digest("hex") !== file.sha256) throw new Error(`${file.name}のSHA-256が一致しません。`);
    await fsp.rename(temporaryPath, destination);
  } catch (error) {
    await output.close().catch(() => {});
    await fsp.rm(temporaryPath, { force: true }).catch(() => {});
    throw error;
  }
}

class EmbeddedTtsModels {
  constructor(baseDirectory, { fetchImpl = globalThis.fetch, platform = process.platform, models = TTS_MODELS } = {}) {
    this.baseDirectory = path.resolve(baseDirectory);
    this.fetchImpl = fetchImpl;
    this.platform = platform;
    this.models = models;
    this.downloadPromise = null;
    this.downloadingProvider = null;
    this.progress = null;
    this.cleanupStaleDownloads();
  }

  cleanupStaleDownloads() {
    try {
      for (const entry of fs.readdirSync(this.baseDirectory, { withFileTypes: true })) {
        const match = /^\.download-(.+)-(\d+)$/.exec(entry.name);
        if (entry.isDirectory() && match && Object.hasOwn(this.models, match[1])) {
          fs.rmSync(path.join(this.baseDirectory, entry.name), { recursive: true, force: true });
        }
      }
    } catch {}
  }

  modelForId(provider) {
    return Object.hasOwn(this.models, provider) ? this.models[provider] : null;
  }

  directoryFor(model) {
    return path.join(this.baseDirectory, model.directoryName);
  }

  isSupported(model) {
    return !model.platforms || model.platforms.includes(this.platform);
  }

  isInstalled(provider) {
    const model = this.modelForId(provider);
    return Boolean(model) && requiredPaths(model, this.directoryFor(model)).every(isFile);
  }

  obsoleteInstallations(model) {
    return managedSourceDirectories(this.baseDirectory, model)
      .filter((directory) => directory !== this.directoryFor(model))
      .filter((directory) => {
        const required = requiredPaths(model, directory);
        return required.every(isFile);
      });
  }

  installedPaths(provider) {
    const model = this.modelForId(provider);
    if (!model) return {};
    const directory = this.isInstalled(provider)
      ? this.directoryFor(model)
      : this.obsoleteInstallations(model)[0];
    if (!directory) return {};
    if (model.engine === "speech-cpp") return {executablePath: path.join(directory,"runtime","speech.exe"), modelPath: path.join(directory,model.files.find(file => file.name.endsWith(".gguf")).relativePath), modelDirectory: directory};
    return { modelDirectory: directory };
  }


  // Called after preference migration, both on restart and after an upgrade.
  // The manifest lists previous versions in reuse order, never other variants.
  async cleanupSpeechCppVersions(provider) {
    const removed = [];
    const active = new Set(Object.values(this.models).map(model => this.directoryFor(model)));
    for (const model of Object.values(this.models)) {
      if (model.engine !== "speech-cpp" || (provider && provider !== model.id)) continue;
      const older = managedSourceDirectories(this.baseDirectory, model).filter(dir => !active.has(dir) && fs.existsSync(dir));
      if (!older.length || !this.isInstalled(model.id)) continue;
      try {
        const candidates = [];
        for (const dir of older) {
          if (await isManagedSpeechCppPackage(dir, model)) candidates.push(dir);
        }
        if (!candidates.length || !await verifySpeechCppReplacement(this.directoryFor(model), model)) continue;
        for (const dir of candidates) {
          if (!this.isInstalled(model.id) || !await isManagedSpeechCppPackage(dir, model)) continue;
          try {
            await fsp.rm(dir, { recursive: true, force: true });
            removed.push(path.basename(dir));
          } catch (error) {
            console.warn("speech.cpp の旧版を削除できませんでした", path.basename(dir), error.message);
          }
        }
      } catch (error) {
        console.warn('speech.cpp の旧版の整理を次回起動時に再試行します', model.id, error.message);
      }
    }
    return removed;
  }

  async cleanupObsoleteVersions(model) {
    if (model.engine === "speech-cpp") return []; // Retire only after switching the worker and paths.
    const removed = [];
    for (const directoryName of model?.obsoleteDirectoryNames || []) {
      if (!directoryName || directoryName === model.directoryName || path.basename(directoryName) !== directoryName) continue;
      const target = path.resolve(this.baseDirectory, directoryName);
      if (path.dirname(target) !== this.baseDirectory) continue;
      try {
        await fsp.rm(target, { recursive: true, force: true });
        removed.push(directoryName);
      } catch (error) {
        console.warn(`旧音声合成モデルを削除できませんでした (${directoryName}): ${error?.message || error}`);
      }
    }
    return removed;
  }

  status(provider) {
    const model = this.modelForId(provider);
    if (!model) throw new Error("対応していない音声合成モデルです。");
    const installed = this.isInstalled(model.id);
    return {
      provider: model.id,
      label: model.label,
      description: model.description,
      downloadBytes: model.downloadBytes,
      incrementalDownloadBytes: Number(model.incrementalDownloadBytes) || 0,
      supported: this.isSupported(model),
      installed,
      upgradeAvailable: !installed && this.obsoleteInstallations(model).length > 0,
      downloading: this.downloadingProvider === model.id,
      progress: this.downloadingProvider === model.id ? this.progress : null,
      sourceUrl: model.sourceUrl,
      licenseUrl: model.licenseUrl,
      ...this.installedPaths(model.id),
    };
  }

  emitProgress(onProgress, model, phase, receivedBytes, currentFile = "") {
    this.progress = { phase, receivedBytes, totalBytes: model.downloadBytes, currentFile };
    onProgress?.(this.status(model.id));
  }

  async download(provider, onProgress) {
    const model = this.modelForId(provider);
    if (!model) throw new Error("対応していない音声合成モデルです。");
    if (!this.isSupported(model)) throw new Error(`${model.label}のサンプルはWindows版アプリでダウンロードできます。`);
    if (this.isInstalled(model.id)) {
      await this.cleanupObsoleteVersions(model);
      return this.status(model.id);
    }
    if (this.downloadPromise) {
      if (this.downloadingProvider !== model.id) throw new Error("別の音声合成モデルをダウンロード中です。");
      return this.downloadPromise;
    }
    this.downloadingProvider = model.id;
    this.downloadPromise = this.downloadModel(model, onProgress).finally(() => {
      this.downloadPromise = null;
      this.downloadingProvider = null;
      this.progress = null;
    });
    return this.downloadPromise;
  }

  async downloadModel(model, onProgress) {
    await fsp.mkdir(this.baseDirectory, { recursive: true });
    const temporaryDirectory = path.join(this.baseDirectory, `.download-${model.id}-${Date.now()}`);
    const reusableFiles = new Map();
    for (const file of model.files || []) {
      this.emitProgress(onProgress, model, "verifying", 0, file.name);
      const source = await findVerifiedReusableFile({ baseDirectory: this.baseDirectory, model, file });
      if (source) reusableFiles.set(file.relativePath, source);
    }
    const reusableBytes = [...reusableFiles.keys()].reduce((sum, relativePath) => {
      const file = model.files.find((candidate) => candidate.relativePath === relativePath);
      return sum + (file?.bytes || 0);
    }, 0);
    await assertEnoughDiskSpaceAsync(this.baseDirectory, Math.max(0, model.downloadBytes - reusableBytes));
    let receivedBytes = 0;
    const downloadFile = async (file, destination) => {
      this.emitProgress(onProgress, model, "downloading", receivedBytes, file.name);
      let lastUpdate = Date.now();
      await downloadVerifiedFile({
        fetchImpl: this.fetchImpl,
        file,
        destination,
        onChunk: (bytes) => {
          receivedBytes += bytes;
          // A status update checks installed files and sends IPC. Do not do this per network chunk.
          const now = Date.now();
          if (now - lastUpdate >= 100 || receivedBytes === model.downloadBytes) {
            this.emitProgress(onProgress, model, "downloading", receivedBytes, file.name);
            lastUpdate = now;
          }
        },
      });
    };
    const installFile = async (file, destination) => {
      const source = reusableFiles.get(file.relativePath);
      if (!source) return downloadFile(file, destination);
      this.emitProgress(onProgress, model, "reusing", receivedBytes, file.name);
      await reuseVerifiedFile({ source, destination, file });
      receivedBytes += file.bytes;
      this.emitProgress(onProgress, model, "reusing", receivedBytes, file.name);
    };
    try {
      await fsp.mkdir(temporaryDirectory, { recursive: true });
      if (model.runtime) {
        const archivePath = path.join(temporaryDirectory, model.runtime.archiveName);
        await downloadFile({ ...model.runtime, name: model.runtime.archiveName }, archivePath);
        const extracted = path.join(temporaryDirectory, "runtime");
        await fsp.mkdir(extracted, { recursive: true });
        this.emitProgress(onProgress, model, "extracting", receivedBytes, model.runtime.archiveName);
        await runProcess(this.platform === "win32" ? "tar.exe" : "unzip", this.platform === "win32"
          ? ["-xf", archivePath, "-C", extracted]
          : ["-q", archivePath, "-d", extracted]);
        await fsp.rm(archivePath, { force: true });
        await fsp.mkdir(path.join(temporaryDirectory, "ready"), { recursive: true });
        await fsp.rename(extracted, path.join(temporaryDirectory, "ready", "runtime"));
        if (model.engine === "speech-cpp") {
          await fsp.cp(path.resolve(__dirname,"../../vendor/speech-cpp-licenses"),path.join(temporaryDirectory,"ready","licenses","runtime"),{recursive:true});
        }
        for (const file of model.files) await installFile(file, path.join(temporaryDirectory, "ready", file.relativePath));
      } else if (model.archive) {
        const archivePath = path.join(temporaryDirectory, model.archive.archiveName);
        await downloadFile({ ...model.archive, name: model.archive.archiveName }, archivePath);
        const extracted = path.join(temporaryDirectory, "extracted");
        await fsp.mkdir(extracted, { recursive: true });
        this.emitProgress(onProgress, model, "extracting", receivedBytes, model.archive.archiveName);
        await runProcess(this.platform === "win32" ? "tar.exe" : "tar", ["-xjf", archivePath, "-C", extracted]);
        await fsp.rm(archivePath, { force: true });
        await fsp.rename(path.join(extracted, model.directoryName), path.join(temporaryDirectory, "ready"));
      } else {
        for (const file of model.files) await installFile(file, path.join(temporaryDirectory, "ready", file.relativePath));
      }
      const ready = path.join(temporaryDirectory, "ready");
      if (!requiredPaths(model, ready).every(isFile)) throw new Error("ダウンロードした音声合成モデルに必要なファイルがありません。");
      const destination = this.directoryFor(model);
      const backup = path.join(this.baseDirectory, `.previous-${model.id}-${Date.now()}`);
      let movedExistingDestination = false;
      if (fs.existsSync(destination)) {
        await fsp.rename(destination, backup);
        movedExistingDestination = true;
      }
      try {
        await fsp.rename(ready, destination);
      } catch (error) {
        if (movedExistingDestination && !fs.existsSync(destination)) {
          await fsp.rename(backup, destination).catch(() => {});
        }
        throw error;
      }
      if (movedExistingDestination) {
        await fsp.rm(backup, { recursive: true, force: true }).catch((error) => {
          console.warn(`更新前の音声合成モデルを削除できませんでした: ${error?.message || error}`);
        });
      }
      await this.cleanupObsoleteVersions(model);
      this.emitProgress(onProgress, model, "done", model.downloadBytes);
      return this.status(model.id);
    } finally {
      await fsp.rm(temporaryDirectory, { recursive: true, force: true }).catch(() => {});
    }
  }

  remove(provider) {
    const model = this.modelForId(provider);
    if (!model) throw new Error("対応していない音声合成モデルです。");
    if (this.downloadingProvider === model.id) throw new Error("モデルのダウンロード中は削除できません。");
    for (const directory of managedSourceDirectories(this.baseDirectory, model)) {
      fs.rmSync(directory, { recursive: true, force: true });
    }
    return this.status(model.id);
  }
}

module.exports = {
  isManagedSpeechCppPackage,
  EmbeddedTtsModels,
  TTS_MODELS,
  assertEnoughDiskSpace,
  assertEnoughDiskSpaceAsync,
  downloadVerifiedFile,
  findVerifiedReusableFile,
  modelForId,
  requiredPaths,
  reuseVerifiedFile,
  sha256File,
};
