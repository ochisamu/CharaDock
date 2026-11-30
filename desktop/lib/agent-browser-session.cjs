// SPDX-License-Identifier: Apache-2.0
const fs = require("node:fs");
const os = require("node:os");
const { isIP } = require("node:net");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const exec = promisify(execFile);

function executable() {
  const platform = process.platform === "win32" ? "win32-x64-msvc" : "darwin-" + process.arch;
  try {
    const root = path.dirname(require.resolve("@agent-browser/cli-" + platform + "/package.json"));
    return path.join(root, "bin", process.platform === "win32" ? "agent-browser.exe" : "agent-browser")
      .replace(/\.asar([/\\])/, ".asar.unpacked$1");
  } catch {
    throw new Error("agent-browser is unavailable in this build. Select the built-in browser.");
  }
}

function cliOptions() {
  // A desktop task owns an ephemeral browser. Shell settings for other agent
  // sessions must not attach it to an existing profile, daemon or CDP target.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith("AGENT_BROWSER_")));
  return { env, windowsHide: true, maxBuffer: 4 * 1024 * 1024, timeout: 45000 };
}

const { browserViewState, frameAcceptsKeys, frameTextScript } = require("./manual-browser.cjs");
const closingLogins = new Map();
let installing;
function prepareAgentBrowser() {
  installing ??= exec(executable(), ["install"], { ...cliOptions(), timeout: 300000 })
    .finally(() => { installing = null; });
  return installing;
}

const keys = { ENTER: "Enter", TAB: "Tab", ESC: "Escape", UP: "ArrowUp", DOWN: "ArrowDown", LEFT: "ArrowLeft",
  RIGHT: "ArrowRight", PAGEUP: "PageUp", PAGEDOWN: "PageDown" };

// Serialized into the task tab. Keep this self-contained.
async function readBrowserDocument(url, limit) {
  const response = await fetch(url, { credentials: "same-origin", redirect: "follow", signal: AbortSignal.timeout(30000) });
  if (!response.ok || !response.body) throw Error("Download failed.");
  if (/\b(?:text\/html|application\/xhtml\+xml)\b/i.test(response.headers.get("content-type") || "")) throw Error("The link returned a web page. Complete sign-in and choose the document.");
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if ((size += value.length) > limit) {
      await reader.cancel();
      throw Error("File too large.");
    }
    chunks.push(value);
  }
  return new Promise((resolve, reject) => {
    const encoder = new FileReader();
    encoder.onload = () => resolve(encoder.result.split(",")[1]);
    encoder.onerror = reject;
    encoder.readAsDataURL(new Blob(chunks));
  });
}

class AgentBrowserSession {
  constructor(id, host, { hosts = [host], siteHosts, profileDirectory } = {}) {
    this.binary = executable();
    this.controller = new AbortController();
    this.directory = fs.mkdtempSync(path.join(os.tmpdir(), "charadock-agent-browser-"));
    const config = path.join(this.directory, "config.json");
    fs.writeFileSync(config, "{}", { mode: 0o600 });
    const domains = new Set();
    for (const hostname of hosts) {
      const bare = hostname.replace(/^www\./i, "");
      domains.add(bare);
      if (bare.includes(".") && !isIP(bare)) domains.add("www." + bare);
    }
    const navigationHosts = siteHosts ?? [...domains];
    this.options = ["--config", config, "--session", id, "--headed", ...(navigationHosts.length ? ["--allowed-domains", navigationHosts.join(",")] : []),
      "--download-path", this.directory, "--idle-timeout", "30m", "--json"];
    if (profileDirectory) {
      this.loginScope = profileDirectory;
      this.login = require("./browser-login.cjs").browserLogin(profileDirectory, domains, require("electron").safeStorage);
    }
    this.refs = new Map();
    this.revision = 0;
    // Keep a long native/CLI step in the same task from idling out the browser.
    // The daemon's own deadline still cleans it up if the app crashes.
    this.heartbeat = setInterval(() => {
      if (this.started && !this.closed) this.command(["get", "url"]).catch(() => {});
    }, 10 * 60_000);
    this.heartbeat.unref?.();
  }

  async command(args, maxBuffer = 4 * 1024 * 1024) {
    if (this.closed) throw new Error("Browser control has ended.");
    if (this.login && !this.loginLoaded) {
      this.loginLoaded = true;
      try {
        await closingLogins.get(this.loginScope);
        const commands = this.login.commands();
        if (commands.length) await this.manualBatch(commands);
      } catch (error) { this.loginLoaded = false; throw error; }
    }
    this.running = exec(this.binary, [...this.options, ...args], { ...cliOptions(), maxBuffer, cwd: os.tmpdir(), signal: this.controller.signal });
    let stdout;
    try { ({ stdout } = await this.running); }
    catch (error) {
      let reason;
      try { reason = JSON.parse(error.stdout).error; } catch { /* CLI may fail before emitting JSON. */ }
      throw new Error(String(reason || "agent-browser could not complete the command.").slice(0, 1200));
    }
    if (this.closed) throw new Error("Browser control has ended.");
    const response = JSON.parse(stdout);
    if (!response.success) throw new Error(String(response.error || "Browser command failed.").slice(0, 1200));
    this.started = true;
    return response.data;
  }

  async download(ref, filename, allowed, activate = false) {
    const { MAX } = require("./control-files.cjs");
    const { value } = await this.command(["get", "attr", ref, "href"]);
    const { url } = await this.command(["get", "url"]);
    if (!allowed(url)) throw Error("Document is outside the requested sites.");
    if (activate || !value || /^(?:#|blob:|javascript:)/i.test(value)) {
      // Keep Chrome's launch-time download directory. The 0.45 CLI's
      // download <ref> canonicalizes paths into a Windows device path which
      // Chrome can cancel. The download ledger also catches instant exports.
      const before = new Set(await fs.promises.readdir(this.directory));
      await this.command(["click", ref]);
      const { path: saved } = await this.command(["wait", "--download"]);
      if (!saved || path.dirname(path.resolve(saved)) !== path.resolve(this.directory) || before.has(path.basename(saved))) {
        throw Error("Could not identify a new export from this action.");
      }
      require("./control-files.cjs").documentName(path.basename(saved));
      const stat = await fs.promises.lstat(saved);
      if (!stat.isFile() || stat.size > MAX) throw Error("Invalid download or file exceeds 32 MB.");
      await fs.promises.copyFile(saved, filename, fs.constants.COPYFILE_EXCL);
      await fs.promises.unlink(saved);
      return;
    }
    const href = new URL(value, url).href;
    if (!allowed(href)) throw Error("Document is outside the requested sites.");
    // Fetch inside the task tab so its login and Chromium domain policy apply.
    // The backend enforces its domain allowlist on redirect hops.
    const program = "(" + readBrowserDocument.toString() + ")(" + JSON.stringify(href) + "," + MAX + ")";
    const data = await this.command(["eval", program], 2 * MAX);
    if (typeof data.result !== "string" || data.result.length > Math.ceil(MAX/3)*4) throw Error("Invalid downloaded document.");
    await fs.promises.writeFile(filename, Buffer.from(data.result, "base64"), { flag: "wx" });
  }

  async manualBatch(commands) {
    if (this.closed) throw Error("Browser control ended.");
    const operation = exec(this.binary, [...this.options, "batch", "--bail", "--omit-command"], {
      ...cliOptions(), cwd: os.tmpdir(), signal: this.controller.signal,
    });
    operation.child.stdin.on("error", () => {});
    operation.child.stdin.end(JSON.stringify(commands), "utf8");
    try { await operation; } catch { throw Error("Browser input failed. Refresh the page."); }
  }

  manualTarget(allowed) {
    return {
      checkEditableFrame: async () => {
        if (!(await this.command(["eval", "(" + frameAcceptsKeys.toString() + ")()"])).result) throw Error("Complete this embedded field on the PC.");
      },
      identity: async () => {
        const { tabs } = await this.command(["tab", "list"]);
        const tab = tabs.find(item => item.active);
        if (!tab || !allowed(tab.url)) throw Error("Target tab is unavailable.");
        const epoch = await this.command(["eval", "(" + browserViewState.toString() + ")()"]);
        return JSON.stringify([tab.targetId, tab.url, epoch.result]);
      },
      capture: async () => {
        const filename = path.join(this.directory, "manual.png");
        try {
          await this.command(["screenshot", filename]);
          const { nativeImage } = require("electron");
          const image = nativeImage.createFromPath(filename);
          if (image.isEmpty()) throw Error("Empty browser image.");
          // Agent-browser's dedicated desktop context uses CSS device scale 1.
          const { url } = await this.command(["get", "url"]);
          return { ...image.getSize(), host: new URL(url).host, image: "data:image/jpeg;base64," + image.toJPEG(72).toString("base64") };
        } finally { fs.rmSync(filename, { force: true }); }
      },
      click: (x, y) => this.manualBatch([["mouse", "move", String(x), String(y)], ["mouse", "down"], ["mouse", "up"]]),
      key: key => this.manualBatch([["press", key]]),
      text: (value, identity) => this.manualBatch([["eval", frameTextScript(value, identity)]]),
    };
  }

  invalidateRefs() { this.refs.clear(); }

  async perform(tool, args) {
    const ref = this.refs.get(args.ref);
    if (["click", "follow_link", "type", "select"].includes(tool)) {
      if (!ref) throw new Error("Read the page again before acting on this element.");
      await this.command(["highlight", ref]);
    }
    this.invalidateRefs();
    switch (tool) {
      case "open_page": await this.command(["open", args.url]); break;
      case "follow_link":
      case "click": await this.command(["click", ref]); break;
      case "type":
        await this.command([args.replace === false ? "type" : "fill", ref, "--", String(args.text || "").slice(0, 2000)]);
        break;
      case "select": await this.command(["select", ref, "--", String(args.value || "").slice(0, 500)]); break;
      case "key": {
        const key = keys[String(args.key).toUpperCase()];
        if (typeof key !== "string") throw new Error("Unsupported browser key.");
        await this.command(["press", key]);
        break;
      }
      case "scroll": {
        if (["top", "bottom"].includes(args.direction)) await this.command(["press", args.direction === "top" ? "Control+Home" : "Control+End"]);
        else await this.command(["scroll", args.direction === "up" ? "up" : "down", String(Math.max(100, Math.min(2000, Number(args.amount) || 650)))]);
        break;
      }
      case "go_back": await this.command(["back"]); break;
      case "wait": await new Promise((resolve) => setTimeout(resolve, Math.min(3000, Math.max(100, Number(args.milliseconds) || 500)))); break;
      case "read_page":
      case "inspect_page": break;
      default: throw new Error("Unsupported browser action.");
    }
    const data = await this.command(["snapshot", "-c", "-u"]);
    const revision = ++this.revision;
    const tree = String(data.snapshot || "").slice(0, 32000).replace(/\[ref=(e\d+)(?=[,\]])/g, (match, id) => {
      if (!Object.hasOwn(data.refs || {}, id)) return match;
      const ref = "page-" + revision + "-" + id;
      this.refs.set(ref, "@" + id);
      return "[ref=" + ref;
    });
    const contentItems = [{ type: "inputText", text: JSON.stringify({ origin: data.origin, snapshot: tree }) }];
    if (tool === "inspect_page") {
      const filename = path.join(this.directory, "page.png");
      try {
        await this.command(["screenshot", filename]);
        if (fs.statSync(filename).size > 12 * 1024 * 1024) throw new Error("Page image is too large.");
        contentItems.push({ type: "inputImage", imageUrl: "data:image/png;base64," + fs.readFileSync(filename).toString("base64") });
      } finally { fs.rmSync(filename, { force: true }); }
    }
    return { success: true, contentItems };
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.heartbeat);
    this.controller.abort();
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    if (this.login) closingLogins.set(this.loginScope, pending);
    try {
      await this.running?.catch(() => {});
      if (this.started && this.login) {
        const page = await exec(this.binary, [...this.options, "get", "url"], { ...cliOptions(), cwd: os.tmpdir() });
        const href = JSON.parse(page.stdout).data?.url;
        const { stdout } = await exec(this.binary, [...this.options, "cookies", "get"], { ...cliOptions(), cwd: os.tmpdir() });
        const reply = JSON.parse(stdout);
        if (reply.success && /^https?:\/\//i.test(href)) this.login.save(reply.data.cookies, new URL(href).hostname);
      }
    } finally {
      try {
        if (this.running) await exec(this.binary, [...this.options, "close"], { ...cliOptions(), cwd: os.tmpdir(), timeout: 6000 });
      } finally {
        release();
        if (closingLogins.get(this.loginScope) === pending) closingLogins.delete(this.loginScope);
        await fs.promises.rm(this.directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      }
    }
  }
}

module.exports = { AgentBrowserSession, prepareAgentBrowser };
