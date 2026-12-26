// SPDX-License-Identifier: Apache-2.0
const fs = require("node:fs/promises");
const path = require("node:path");
const readline = require("node:readline");
const { spawn, execFile } = require("node:child_process");
const run = require("node:util").promisify(execFile);
const { installWindowsTool, UV } = require("./optional-windows-tool.cjs");

class InworldInput {
  constructor(profile, { fetchImpl = fetch, getProxy = () => "" } = {}) {
    this.root = path.join(profile, "inworld");
    this.fetchImpl = fetchImpl;
    this.getProxy = getProxy;
    this.worker = null;
    this.seq = 0;
  }
  environment() {
    const proxy = this.getProxy();
    return {
      ...process.env,
      HF_HOME: path.join(this.root, "huggingface"),
      PYTHONUTF8: "1",
      UV_PYTHON_INSTALL_DIR: path.join(this.root, "python"),
      UV_CACHE_DIR: path.join(this.root, "uv-cache"),
      ...(proxy ? { HTTP_PROXY: proxy, HTTPS_PROXY: proxy } : {}),
    };
  }
  async install() {
    const envDir = path.join(this.root, "env-1.0.0");
    const python = path.join(envDir, "Scripts", "python.exe");
    const marker = path.join(envDir, ".ready");
    if (await fs.stat(marker).catch(() => null)) return python;
    const uv = await installWindowsTool(this.root, UV, this.fetchImpl);
    const options = {
      windowsHide: true,
      env: this.environment(),
      timeout: 600000,
    };
    await run(
      uv,
      [
        "venv",
        "--allow-existing",
        "--python",
        "3.11",
        "--managed-python",
        envDir,
      ],
      options,
    );
    await run(
      uv,
      [
        "--no-cache",
        "pip",
        "install",
        "--python",
        python,
        "inworld-sava==1.0.0",
      ],
      options,
    );
    await fs.writeFile(marker, "1.0.0");
    return python;
  }
  async start() {
    if (!this.worker) {
      const entry = { pending: new Map(), child: null };
      this.worker = entry;
      entry.ready = this.launch(entry).catch((err) => {
        this.close(entry, err);
        throw err;
      });
    }
    return this.worker.ready;
  }
  async launch(entry) {
    this.installing ||= this.install().catch((error) => {
      this.installing = null;
      throw error;
    });
    const python = await this.installing;
    if (this.worker !== entry)
      throw new Error("音声処理を中止しました。");
    const script = path
      .join(__dirname, "inworld-input.py")
      .replace(/app\.asar([\\/])/, "app.asar.unpacked$1");
    const child = (entry.child = spawn(python, ["-u", script], {
      windowsHide: true,
      env: this.environment(),
      stdio: ["pipe", "pipe", "pipe"],
    }));
    let detail = "";
    child.stderr.on("data", (chunk) => {
      detail = (detail + chunk.toString()).slice(-1800);
    });
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(
        () =>
          this.close(
            entry,
            new Error("Inworldの準備が時間切れになりました。"),
          ),
        600000,
      );
      entry.fail = (err) => {
        clearTimeout(timeout);
        reject(err);
      };
      child.once("error", (err) => this.close(entry, err));
      child.stdin.on("error", (err) => this.close(entry, err));
      child.once("exit", () =>
        this.close(
          entry,
          new Error("Inworldの音声処理が終了しました。 " + detail),
        ),
      );
      readline.createInterface({ input: child.stdout }).on("line", (line) => {
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          return;
        }
        if (msg.ready) {
          clearTimeout(timeout);
          resolve(entry);
          return;
        }
        const request = entry.pending.get(msg.id);
        if (!request) return;
        entry.pending.delete(msg.id);
        clearTimeout(request.timer);
        if (msg.error) request.reject(new Error(msg.error));
        else request.resolve(msg.result);
      });
    });
  }
  async request(method, samples, sensitivity) {
    const entry = await this.start();
    if (entry.pending.size >= 8)
      throw new Error("音声入力が混み合っています。");
    const id = ++this.seq;
    let pcm;
    if (samples) {
      if (
        !samples.length ||
        samples.length > 32768
      )
        throw new Error("音声入力の長さが不正です。");
      const f32 = Float32Array.from(samples);
      pcm = Buffer.from(f32.buffer).toString("base64");
    }
    const result = await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () =>
          this.close(
            entry,
            new Error("音声入力の処理が時間切れになりました。"),
          ),
        120000,
      );
      entry.pending.set(id, { resolve, reject, timer });
      entry.child.stdin.write(
        JSON.stringify({ id, method, pcm, sensitivity }) + "\n",
      );
    });
    if (result.pcm) {
      const bytes = Uint8Array.from(Buffer.from(result.pcm, "base64"));
      delete result.pcm;
      result.segmentSamples = new Float32Array(
        bytes.buffer,
      );
    }
    return result;
  }
  close(
    entry = this.worker,
    error = new Error("音声処理を終了しました。"),
  ) {
    if (!entry || this.worker !== entry) return;
    this.worker = null;
    entry.fail?.(error);
    for (const req of entry.pending.values()) {
      clearTimeout(req.timer);
      req.reject(error);
    }
    entry.pending.clear();
    entry.child?.stdin.end();
    entry.child?.kill();
  }
  stop() {
    this.close();
  }
}
module.exports = { InworldInput };
