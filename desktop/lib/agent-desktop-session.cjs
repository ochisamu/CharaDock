// SPDX-License-Identifier: Apache-2.0
const { randomUUID } = require("node:crypto");
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

function desktopExecutable() {
  try {
    const root = path.dirname(require.resolve("agent-desktop/package.json")).replace(/\.asar([/\\])/, ".asar.unpacked$1");
    const name = "agent-desktop-" + process.platform + "-" + process.arch + (process.platform === "win32" ? ".exe" : "");
    const binary = path.join(root, "bin", name);
    return fs.existsSync(binary) ? binary : null;
  } catch { return null; }
}

const DESKTOP_TOOLS = [
  { name: "desktop_browser_tabs", description: "Find and inspect existing Chrome and Edge tabs, including background tabs across windows, without extensions. List titles, then read the best matching tabRef. Use desktop_act on the returned controls.",
    inputSchema: { type:"object", additionalProperties:false, required:["action"], properties:{
      action:{ type:"string", enum:["list","read"] }, tabRef:{ type:"string" },
    } } },
  { name: "desktop_inspect", description: "Inspect a native app window by a short title/app substring, or windowId returned for ambiguous matches. Returns live accessible controls and scoped refs. Prefer this over a full desktop screenshot.",
    inputSchema: { type: "object", additionalProperties: false, properties: { query: { type: "string" }, windowId: { type: "string" } } } },
  { name: "desktop_act", description: "Operate on a ref from the latest native window snapshot. set_value replaces the field, read_value reads it, check/uncheck are idempotent. Returns the resulting window. Inspect again after switching windows or using the browser.",
    inputSchema: { type: "object", additionalProperties: false, required: ["action", "ref"], properties: {
      action: { type: "string", enum: ["click", "set_value", "check", "uncheck", "read_value"] },
      ref: { type: "string" }, text: { type: "string", maxLength: 2000 },
    } } },
].map(tool => ({ type: "function", ...tool }));

function tabName(element) {
  if (!/^tab[ _-]?item$|^tab$/i.test(element.role) || !element.ref) return "";
  return String(element.name || "").replace(/\s+-\s+(?:メモリ使用量|memory usage)\s*[-:]?.*$/i, "").trim();
}

class AgentDesktopSession {
  constructor(binary, pointAt, apps = "") {
    this.allowedApps = new Set(apps.split(",").map(name => name.trim().toLowerCase()).filter(Boolean));
    this.binary = binary;
    this.pointAt = pointAt;
    this.directory = fs.mkdtempSync(path.join(os.tmpdir(), "charadock-agent-desktop-"));
    this.controller = new AbortController();
    this.windows = new Map();
    this.refs = new Map();
  }

  invalidateRefs() { this.refs.clear(); }

  async command(args, input) {
    // Upstream rejects snapshot files that inherit access for other local accounts.
    if (process.platform === "win32") {
      this.prepared ??= new Promise((resolve, reject) => {
        const program = path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
        const script = [
          "$ErrorActionPreference='Stop'",
          "$acl=[IO.Directory]::GetAccessControl($env:CHARADOCK_DESKTOP_SESSION)",
          "$acl.SetAccessRuleProtection($true,$false)",
          "$user=[Security.Principal.WindowsIdentity]::GetCurrent().User",
          "$rule=[Security.AccessControl.FileSystemAccessRule]::new($user,'FullControl','ContainerInherit,ObjectInherit','None','Allow')",
          "$acl.SetAccessRule($rule)",
          "[IO.Directory]::SetAccessControl($env:CHARADOCK_DESKTOP_SESSION,$acl)",
        ].join("; ");
        execFile(program, ["-NoProfile", "-NonInteractive", "-Command", script], {
          windowsHide: true, timeout: 10000, signal: this.controller.signal,
          env: { ...process.env, CHARADOCK_DESKTOP_SESSION: this.directory },
        }, error => error ? reject(new Error("Could not prepare private desktop session storage.")) : resolve());
      });
      await this.prepared;
    }
    this.controller.signal.throwIfAborted();
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith("AGENT_DESKTOP_")));
    env.AGENT_DESKTOP_HOME = this.directory;
    if (process.platform === "darwin") {
      const root = path.dirname(this.binary);
      const bundled = path.join(root, "agent-desktop-macos-helper-darwin-" + process.arch);
      env.AGENT_DESKTOP_MACOS_HELPER_PATH = fs.existsSync(bundled) ? bundled : path.join(root, "agent-desktop-macos-helper");
    }
    this.running = new Promise((resolve, reject) => {
      const child = execFile(this.binary, args, { env, cwd: this.directory, windowsHide: true, timeout: 16000,
        maxBuffer: 8 * 1024 * 1024, signal: this.controller.signal }, (error, stdout) => {
        let response;
        try { response = JSON.parse(stdout); } catch { /* Native command can be interrupted before output. */ }
        if (error || !response?.ok) {
          const detail = response?.error;
          reject(new Error([detail?.code, detail?.message || "Desktop observation or action did not complete."].filter(Boolean).join(": ").slice(0, 1200)));
        } else resolve(response.data);
      });
      child.stdin.on("error", () => {});
      child.stdin.end(input, "utf8");
    });
    return this.running;
  }

  async windowInventory() {
    const windows = await this.command(["list-windows"]);
    return this.allowedApps?.size ? windows.filter(item => this.allowedApps.has(String(item.app_name || "").toLowerCase())) : windows;
  }

  async requireAllowedWindow(id) {
    if (!this.allowedApps?.size) return;
    const current = (await this.windowInventory()).find(item => item.id === id);
    const prior = this.windows.get(id);
    if (!current || (prior && (current.pid !== prior.pid || current.process_instance !== prior.process_instance))) throw Error("This window is outside the allowed apps.");
    this.windows.set(id, current);
  }

  async snapshot(id) {
    await this.requireAllowedWindow(id);
    this.invalidateRefs();
    const data = await this.command(["snapshot", "--window-id", id, "--include-bounds", "--compact"]);
    if (String(data.window?.id) !== id) throw new Error("The target window changed. Inspect the app again.");
    const elements = [];
    let textSize = 0;
    const visit = (node, depth) => {
      if (!node || elements.length >= 350 || textSize >= 40000) return;
      const item = { role: node.role, name: String(node.name || "").slice(0, 300), depth };
      if (node.states) item.states = node.states;
      const secret = node.states?.protected || node.is_password || (Array.isArray(node.states) && node.states.includes("protected"));
      if (!secret && node.value != null) item.value = String(node.value).slice(0, 1000);
      if (!secret && node.ref_id) {
        this.refs.set(node.ref_id, node.bounds);
        item.ref = node.ref_id;
        item.actions = node.available_actions;
      }
      textSize += JSON.stringify(item).length;
      elements.push(item);
      for (const child of node.children || []) visit(child, depth + 1);
    };
    visit(data.tree, 0);
    if (this.observedTab) await this.verifyObservedTab();
    this.windowId = id;
    return { window: data.window, elements, truncated: !data.complete || elements.length >= 350 || textSize >= 40000 };
  }

  async tabCommand(payload) {
    return require("./windows-input.cjs").windowCommand(payload, this.controller.signal);
  }

  async browserTabs({ action, tabRef }) {
    if (action === "read") {
      const target = this.tabCandidates?.get(tabRef);
      if (!target) throw Error("Tab list changed. List existing tabs again.");
      return this.selected(target);
    }
    if (action !== "list") throw Error("Unknown tab action.");
    this.invalidateRefs();
    this.tabCandidates = new Map();
    const browsers = (await this.windowInventory()).filter(w => w.visible !== false && /^(?:chrome|msedge)\.exe$/i.test(w.app_name));
    if (!browsers.length) return { tabs: [], unavailable: 0 };
    const inventory = await this.tabCommand({ action: "browserTabs", windows: browsers.map(w => ({ windowId:w.id, pid:w.pid })) });
    const windows = new Map(browsers.map(w => [w.id, w]));
    const ranked = inventory.windows.filter(row => row.order >= 0 && row.tabs.length).sort((a,b) => a.order-b.order);
    const tabs = [];
    for (const row of inventory.windows) {
      const w = windows.get(row.windowId);
      if (!w) continue;
      for (const tab of row.tabs) {
        const ref = randomUUID();
        this.tabCandidates.set(ref, { ...w, tabId:tab.id });
        const prior = this.lastReadTab;
        tabs.push({ tabRef:ref, title:tab.name, browser:w.app_name, window:w.title, selected:tab.selected,
          frontmostBrowser:row === ranked[0], foreground:row.foreground,
          lastRead:Boolean(prior && prior.id === w.id && prior.pid === w.pid && prior.process_instance === w.process_instance && prior.tabId === tab.id) });
      }
    }
    return { tabs, unavailable: inventory.unavailable };
  }

  async verifyObservedTab() {
    const target = this.observedTab;
    if (!target) return;
    try {
      await this.tabCommand({ action:"tabs", windowId:target.id, pid:target.pid, tabId:target.tabId, verifyOnly:true });
    } catch (error) {
      this.invalidateRefs();
      throw error;
    }
  }

  async selected(target) {
    this.observedTab = null;
    this.invalidateRefs();
    const inventory = await this.windowInventory();
    const current = inventory.find(item => item.id === target.id && item.pid === target.pid && item.process_instance === target.process_instance && item.visible !== false);
    if (!current) throw Error("The selected window closed. Select it again.");
    if (target.tabId) {
      await this.tabCommand({ action: "tabs", windowId: target.id, pid: target.pid, tabId: target.tabId });
      const page = await this.snapshot(current.id);
      this.observedTab = target;
      await this.verifyObservedTab();
      this.lastReadTab = target;
      this.windows.set(current.id, current);
      return page;
    }
    const snapshot = await this.snapshot(current.id);
    if (!target.tab) return snapshot;
    const matches = snapshot.elements.filter(e => tabName(e) === target.tab);
    if (matches.length !== 1) throw Error("The selected tab changed. Select it again.");
    if (matches[0].states?.selected === true || matches[0].states?.includes?.("selected")) return snapshot;
    return this.act({ action: "click", ref: matches[0].ref });
  }

  async inspect({ query, windowId }) {
    this.observedTab = null;
    const previous = this.windows.get(windowId);
    this.invalidateRefs();
    this.windows.clear();
    const needle = String(query || "").trim().toLowerCase();
    if (!previous && !needle) throw new Error("Specify a window title or app name to inspect.");
    const inventory = await this.windowInventory();
    let matches = inventory.filter(item => item.visible !== false && (windowId
      ? previous && item.id === previous.id && item.pid === previous.pid && item.process_instance === previous.process_instance
      : [item.title, item.app_name].some(value => String(value || "").toLowerCase().includes(needle))));
    if (!windowId) {
      const exact = matches.filter(item => String(item.title).toLowerCase() === needle);
      if (exact.length) matches = exact;
    }
    for (const match of matches.slice(0, 30)) this.windows.set(match.id, match);
    if (matches.length === 1) return this.snapshot(matches[0].id);
    return { matches: [...this.windows.values()].map(({ id, title, app_name }) => ({ windowId: id, title, app: app_name })),
      guidance: matches.length ? "Select the intended windowId using the task context." : "No matching window. Try a shorter title or app name." };
  }

  async act({ ref, action, text }) {
    await this.requireAllowedWindow(this.windowId);
    if (!this.refs.has(ref)) throw new Error("This ref is outdated. Inspect the intended window again.");
    const commands = { click: "click", check: "check", uncheck: "uncheck", set_value: "set-value", read_value: "get" };
    if (!Object.hasOwn(commands, action)) throw new Error("Unsupported desktop action.");
    if (action === "set_value" && (typeof text !== "string" || text.length > 2000)) throw new Error("Supply up to 2000 characters.");
    await this.verifyObservedTab();
    const bounds = this.refs.get(ref);
    if (bounds?.width > 0 && bounds.height > 0) this.pointAt?.({ x: Math.round(bounds.x + bounds.width / 2), y: Math.round(bounds.y + bounds.height / 2) });
    this.invalidateRefs();
    if (action === "read_value") return { value: await this.command(["get", ref, "--property", "value"]), ...await this.snapshot(this.windowId) };
    await this.command(action === "set_value" ? ["set-value", ref, "--stdin"] : [commands[action], ref], text);
    try { return await this.snapshot(this.windowId); }
    catch (error) {
      return { actionCompleted: true, observation: error.message, guidance: "Inspect the resulting window. Do not repeat the action." };
    }
  }

  async close() {
    this.controller.abort();
    await this.prepared?.catch(() => {});
    await this.running?.catch(() => {});
    await fs.promises.rm(this.directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

module.exports = { AgentDesktopSession, desktopExecutable, DESKTOP_TOOLS, tabName };
