// SPDX-License-Identifier: Apache-2.0
const { WebSocketServer, WebSocket } = require("ws");
const { randomBytes, randomUUID, createHmac } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { allowsBrowserSite } = require("./browser-sites.js");

const tool = { type: "function", name: "browser_personal_tab", description: "Use an already open Chrome tab when the user requests their existing browser. List permitted tabs, read a tab, then click or fill a visible field by ref. Never use for passwords.", inputSchema: {
  type: "object", additionalProperties: false, required: ["action"], properties: {
    action: { type: "string", enum: ["list", "read", "click", "fill"] }, tab: { type: "string" }, ref: { type: "string" }, text: { type: "string", maxLength: 2000 },
  },
} };

class PersonalTabs {
  constructor(profile) {
    this.directory = path.join(profile, "personal-tab-extension");
    this.config = path.join(profile, "personal-tabs.json");
    this.pending = new Map();
  }

  async start() {
    if (this.starting) return this.starting;
    this.starting = this.listen().catch(error => { this.starting = null; throw error; });
    return this.starting;
  }

  async listen() {
    let config;
    if (fs.existsSync(this.config)) config = JSON.parse(fs.readFileSync(this.config, "utf8"));
    const key = config?.key || randomBytes(32).toString("hex");
    const server = new WebSocketServer({ host: "127.0.0.1", port: config?.port || 0, maxPayload: 160000,
      verifyClient: info => /^chrome-extension:\/\/[a-p]{32}$/.test(info.origin) });
    await new Promise((resolve, reject) => { server.once("listening", resolve); server.once("error", reject); });
    this.server = server;
    try {
      this.pair = { port: server.address().port, key };
      if (!config) fs.writeFileSync(this.config, JSON.stringify(this.pair), { mode: 0o600 });
    } catch (error) { server.close(); throw error; }
    server.on("connection", socket => {
      let nonce;
      const authTimer = setTimeout(() => socket.terminate(), 5000);
      const sign = input => createHmac("sha256", Buffer.from(key, "hex")).update(input).digest("hex");
      socket.on("error", () => socket.terminate());
      socket.on("message", bytes => {
        try {
          const m = JSON.parse(bytes);
          if (!nonce && typeof m.hello === "string" && /^[a-f0-9-]{36}$/.test(m.hello)) {
            nonce = randomUUID();
            socket.send(JSON.stringify({ nonce, proof: sign("server/" + m.hello + "/" + nonce) }));
          } else if (nonce && m.auth === sign("client/" + nonce)) {
            clearTimeout(authTimer);
            this.socket?.terminate();
            this.socket = socket;
            nonce = null;
            socket.send(JSON.stringify({ ready: true }));
          } else if (this.socket === socket) {
            const request = this.pending.get(m.id);
            if (request?.socket === socket) m.error ? request.reject(Error(String(m.error).slice(0, 300))) : request.resolve(m.result);
          } else socket.terminate();
        } catch { socket.terminate(); }
      });
      socket.on("close", () => {
        clearTimeout(authTimer);
        if (this.socket === socket) this.socket = null;
        for (const request of this.pending.values()) if (request.socket === socket) request.reject(Error("Chrome disconnected."));
      });
    });
  }

  async install(hosts) {
    await this.start();
    fs.mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    const patterns = hosts.length ? ["http://127.0.0.1/*", ...hosts.flatMap(h => ["https://" + h + "/*", "http://" + h + "/*"])] : ["https://*/*", "http://*/*"];
    const manifest = { manifest_version: 3, name: "CharaDock – Existing tabs", version: "1.1.0",
      permissions: ["scripting", "alarms"], host_permissions: [...new Set(patterns)],
      background: { service_worker: "worker.js" } };
    fs.writeFileSync(path.join(this.directory, "manifest.json"), JSON.stringify(manifest, null, 2));
    fs.writeFileSync(path.join(this.directory, "connection.js"), "const connection = " + JSON.stringify(this.pair) + ";", { mode: 0o600 });
    fs.copyFileSync(path.join(__dirname, "personal-tab-worker.js"), path.join(this.directory, "worker.js"));
    fs.copyFileSync(path.join(__dirname, "browser-sites.js"), path.join(this.directory, "browser-sites.js"));
    return this.directory;
  }

  async request(command, signal) {
    const socket = this.socket;
    if (socket?.readyState !== WebSocket.OPEN) throw Error("Chrome拡張を読み込み、対象のプロファイルを開いてください。 Open the connected Chrome profile.");
    signal?.throwIfAborted();
    const id = randomUUID();
    let timer, cancel;
    try {
      return await new Promise((resolve, reject) => {
        this.pending.set(id, { resolve, reject, socket });
        cancel = () => reject(Error("Control ended."));
        signal?.addEventListener("abort", cancel, { once: true });
        timer = setTimeout(() => reject(Error("Chrome did not respond. Re-read the tab before retrying.")), 10000);
        socket.send(JSON.stringify({ id, command }), error => { if (error) reject(error); });
      });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      this.pending.delete(id);
    }
  }

  async perform(session, args, hosts) {
    const signal = session.inputAbort.signal;
    const socket = this.socket;
    const book = session.personalTabs ??= new Map();
    if (args.action === "list") {
      const tabs = await this.request({ action: "list", hosts }, signal);
      book.clear();
      return tabs.filter(tab => allowsBrowserSite(hosts, tab.url)).map(({ id, title, url, current, selected }) => {
        const tab = randomUUID();
        book.set(tab, { id, url, socket });
        return { tab, title, url, current, selected, lastRead:session.lastPersonalTab?.id === id && session.lastPersonalTab.socket === socket };
      });
    }
    const target = book.get(args.tab);
    if (!target || target.socket !== socket || !allowsBrowserSite(hosts, target.url)) throw Error("List the permitted tabs again.");
    if (!["read", "click", "fill"].includes(args.action)) throw Error("Unknown tab operation.");
    if (args.action !== "read" && (!target.documentId || !target.refs?.has(args.ref))) throw Error("Read this tab before using a field.");
    target.refs = null;
    const result = await this.request({ action: args.action, hosts, id: target.id, url: target.url, documentId: target.documentId, ref: args.ref, text: String(args.text ?? "").slice(0, 2000) }, signal);
    session.lastPersonalTab = { id:target.id, socket };
    target.documentId = result.documentId;
    target.refs = new Set(result.controls.map(item => item.ref));
    return { title: result.title, text: result.text, controls: result.controls };
  }

  close() {
    this.socket?.terminate();
    for (const client of this.server?.clients || []) client.terminate();
    this.server?.close();
    this.starting = null;
  }
}
module.exports = { PersonalTabs, tool };
