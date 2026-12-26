// SPDX-License-Identifier: Apache-2.0
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { installWindowsTool } = require("./optional-windows-tool.cjs");

const RELEASE = {
  directory: "aivis-1.3.1",
  executable: "Windows-x64/run.exe",
  name: "engine.7z",
  url: "https://github.com/Aivis-Project/AivisSpeech-Engine/releases/download/1.3.1/AivisSpeech-Engine-Windows-x64-1.3.1.7z.001",
  bytes: 232904630,
  sha256: "76fe463bb68910090b9310a24248fa8e927fadc298f84e3d83b011cfdcf7cd80",
};

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) =>
    server.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

class AivisEngine {
  constructor(
    profile,
    { fetchImpl = fetch, inspect, getProxy = () => "", onProgress = () => {} },
  ) {
    this.root = path.join(profile, "voice-engines");
    this.fetchImpl = fetchImpl;
    this.inspect = inspect;
    this.getProxy = getProxy;
    this.styles = new Map();
    this.onProgress = onProgress;
  }
  async launch(signal) {
    const exe = await installWindowsTool(
      this.root,
      RELEASE,
      this.fetchImpl,
      (loaded, total) => {
        if (!signal.aborted)
          this.onProgress({ phase: "aivis-download", loaded, total });
      },
    );
    signal.throwIfAborted();
    this.onProgress({ phase: "aivis-start" });
    const port = await freePort();
    signal.throwIfAborted();
    const proxy = this.getProxy();
    const child = spawn(
      exe,
      [
        "--host",
        "127.0.0.1",
        "--port",
        String(port),
        "--no-use_gpu",
        "--disable_sentry",
      ],
      {
        cwd: path.dirname(exe),
        windowsHide: true,
        stdio: "ignore",
        env: {
          ...process.env,
          ...(proxy ? { HTTP_PROXY: proxy, HTTPS_PROXY: proxy } : {}),
        },
      },
    );
    this.child = child;
    let failure;
    child.once("error", (error) => {
      failure = error;
    });
    child.once("exit", () => {
      failure ||= new Error("AivisSpeechが終了しました。");
      if (this.child === child) {
        this.child = null;
        this.ready = null;
        this.styles.clear();
      }
    });
    const origin = "http://127.0.0.1:" + port;
    const deadline = Date.now() + 600000;
    while (Date.now() < deadline) {
      signal.throwIfAborted();
      if (failure) throw failure;
      const version = await fetch(origin + "/version", {
        signal: AbortSignal.timeout(1500),
      })
        .then((r) => r.json())
        .catch(() => null);
      if (version === "1.3.1") {
        this.onProgress({ phase: "aivis-ready" });
        return origin;
      }
      await delay(350, undefined, { signal });
    }
    throw new Error(
      "AivisSpeechの初期化がタイムアウトしました。通信環境を確認してください。",
    );
  }
  async style(origin, modelPath, speakerId, styleId) {
    const manifest = await this.inspect(modelPath);
    const speaker = manifest.speakers.find((s) => s.localId === speakerId);
    const style = speaker?.styles.find((s) => s.localId === styleId);
    if (!style) throw new Error("選択したAIVMXの話者・スタイルがありません。");
    const endpoint =
      origin + "/aivm_models/" + encodeURIComponent(manifest.uuid);
    let result = await fetch(endpoint);
    if (result.status === 404) {
      const form = new FormData();
      form.set("file", await fs.openAsBlob(modelPath), "model.aivmx");
      const installed = await fetch(origin + "/aivm_models/install", {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(180000),
      });
      if (!installed.ok)
        throw new Error(
          "AIVMXを登録できませんでした (HTTP " + installed.status + ")",
        );
      result = await fetch(endpoint);
    }
    if (!result.ok)
      throw new Error("AivisSpeechのモデル情報を取得できませんでした。");
    const info = await result.json();
    if (info.manifest.version !== manifest.version)
      throw new Error(
        "AivisSpeechに異なるバージョンの同一モデルが登録されています。モデルのバージョンを揃えてください。",
      );
    const entry = info.speakers.find(
      (s) => s.speaker.speaker_uuid === speaker.uuid,
    );
    const id = entry?.speaker.styles.find(
      (s) => s.name === style.name && (s.id & 31) === styleId,
    )?.id;
    if (!Number.isInteger(id))
      throw new Error("AivisSpeechのスタイルを特定できませんでした。");
    return id;
  }
  async synthesize({
    text,
    modelPath,
    speakerId,
    styleId,
    speed,
    styleWeight,
  }) {
    if (!this.ready) {
      this.abort = new AbortController();
      const controller = this.abort;
      this.ready = this.launch(controller.signal).catch((error) => {
        if (this.abort === controller) this.stop();
        throw error;
      });
    }
    const origin = await this.ready;
    const key = JSON.stringify([modelPath, speakerId, styleId]);
    if (!this.styles.has(key))
      this.styles.set(
        key,
        this.style(origin, modelPath, speakerId, styleId).catch((error) => {
          this.styles.delete(key);
          throw error;
        }),
      );
    const speaker = await this.styles.get(key);
    const query = await fetch(
      origin + "/audio_query?" + new URLSearchParams({ text, speaker }),
      { method: "POST", signal: AbortSignal.timeout(90000) },
    );
    if (!query.ok) throw new Error("AivisSpeechで読みを解析できませんでした。");
    const params = await query.json();
    params.speedScale = speed ?? 1;
    params.intonationScale = styleWeight ?? 1;
    const response = await fetch(origin + "/synthesis?speaker=" + speaker, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(120000),
    });
    if (!response.ok)
      throw new Error("AivisSpeechで音声を合成できませんでした。");
    const audio = Buffer.from(await response.arrayBuffer());
    if (audio.toString("ascii", 0, 4) !== "RIFF" || audio.length <= 44)
      throw new Error("AivisSpeechの出力が不正です。");
    return {
      audioDataUrl: "data:audio/wav;base64," + audio.toString("base64"),
      device: "AivisSpeech CPU",
    };
  }
  stop() {
    this.abort?.abort();
    this.child?.kill();
    this.child = null;
    this.ready = null;
    this.styles.clear();
  }
}
module.exports = { AivisEngine };
