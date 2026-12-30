// SPDX-License-Identifier: Apache-2.0
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { isKeshinSelection } = require("./keshin-avatar.cjs");
const { subscription, noticeTransitions } = require("./link-push.cjs");

const SESSION_COOKIE = "charadock_remote";
const MAX_BODY_BYTES = 64 * 1024;
const DEFAULT_PORT = 41317;
const TRUSTED_DEVICE_DAYS = 180;

function normalizeAddress(value) {
  return String(value || "").replace(/^::ffff:/, "");
}

function isLoopbackAddress(value) {
  const normalized = normalizeAddress(value);
  return normalized === "127.0.0.1" || normalized === "::1";
}

function isPrivateIpv4(value, { allowLoopback = false } = {}) {
  const parts = String(value || "").split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  if (allowLoopback && parts[0] === 127) return true;
  if (parts[0] === 10) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  if (parts[0] === 169 && parts[1] === 254) return true;
  return false;
}

function sameOrigin(request, origin) {
  return String(request.headers.origin || "") === origin;
}

function constantTimeEqual(left, right) {
  const leftBuffer = Buffer.from(String(left || ""));
  const rightBuffer = Buffer.from(String(right || ""));
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function parseCookies(header) {
  return Object.fromEntries(String(header || "").split(";").flatMap((part) => {
    const separator = part.indexOf("=");
    if (separator < 1) return [];
    return [[part.slice(0, separator).trim(), decodeURIComponent(part.slice(separator + 1).trim())]];
  }));
}

function jsonBody(request, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error("Request body is too large."), { statusCode: 413 }));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(Object.assign(new Error("Invalid JSON."), { statusCode: 400 }));
      }
    });
    request.on("error", reject);
  });
}

function securityHeaders(contentType = "application/json; charset=utf-8") {
  return {
    "Cache-Control": "no-store",
    "Content-Type": contentType,
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(self), geolocation=(), display-capture=(), screen-wake-lock=(self)",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
  };
}

function safeErrorMessage(error) {
  if (error?.code && !error?.statusCode) return "The request could not be completed.";
  return String(error?.message || "Unexpected error.")
    .replace(/\b[A-Za-z]:[\\/][^\s"']+/g, "[local path]")
    .replace(/\/(?:home|Users|mnt)\/[^\s"']+/g, "[local path]")
    .slice(0, 300);
}

function sanitizedDeviceName(value, userAgent = "") {
  const explicit = String(value || "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  if (explicit) return explicit;
  const ua = String(userAgent || "");
  if (/iPhone/i.test(ua)) return "iPhone";
  if (/iPad/i.test(ua)) return "iPad";
  if (/Android/i.test(ua)) return /Mobile/i.test(ua) ? "Android phone" : "Android tablet";
  if (/Macintosh/i.test(ua)) return "Mac";
  if (/Windows/i.test(ua)) return "Windows PC";
  return "Web browser";
}

class RemoteCompanionServer {
  constructor({
    rootDir,
    address,
    port = DEFAULT_PORT,
    sessionMinutes = 60,
    callbacks = {},
    trustedDevices = [],
    push,
    allowLoopbackForTests = false,
    now = () => Date.now(),
  } = {}) {
    this.rootDir = path.resolve(rootDir || path.join(__dirname, "..", "remote"));
    this.address = normalizeAddress(address);
    const parsedPort = Number(port);
    this.port = Number.isInteger(parsedPort) && parsedPort >= 0 && parsedPort <= 65535 ? parsedPort : DEFAULT_PORT;
    this.sessionMinutes = Math.max(15, Math.min(480, Number(sessionMinutes) || 60));
    this.callbacks = callbacks;
    this.push = push;
    this.notificationState = {};
    this.allowLoopbackForTests = Boolean(allowLoopbackForTests);
    this.now = now;
    this.server = null;
    this.sessions = new Map();
    this.trustedDevices = new Map((Array.isArray(trustedDevices) ? trustedDevices : []).flatMap((device) => {
      const tokenHash = /^[a-f0-9]{64}$/.test(String(device?.tokenHash || "")) ? String(device.tokenHash) : "";
      const csrf = /^[A-Za-z0-9_-]{24,128}$/.test(String(device?.csrf || "")) ? String(device.csrf) : "";
      const id = /^[A-Za-z0-9_-]{12,64}$/.test(String(device?.id || "")) ? String(device.id) : "";
      if (!tokenHash || !csrf || !id || Number(device?.expiresAt) <= this.now()) return [];
      return [[tokenHash, {
        id,
        tokenHash,
        csrf,
        push: subscription(device.push),
        name: sanitizedDeviceName(device.name),
        address: normalizeAddress(device.address),
        pairedAt: Number(device.pairedAt) || this.now(),
        lastSeenAt: Number(device.lastSeenAt) || Number(device.pairedAt) || this.now(),
        expiresAt: Number(device.expiresAt),
      }]];
    }));
    this.eventClients = new Set();
    this.rateLimits = new Map();
    this.pairingToken = "";
    this.pairingCode = "";
    this.pairingExpiresAt = 0;
    this.cleanupTimer = null;
    this.lastTrustedPersistAt = 0;
    this.rotatePairingToken();
  }

  origin() {
    return this.server ? `http://${this.address}:${this.server.address().port}` : "";
  }

  pairingUrl() {
    return this.origin() && this.pairingToken ? `${this.origin()}/#token=${encodeURIComponent(this.pairingToken)}` : "";
  }

  status() {
    const connectedTokenHashes = new Set([...this.eventClients].map((client) => client.tokenHash));
    const devices = [...this.trustedDevices.entries()].map(([tokenHash, device]) => ({
      id: device.id,
      name: device.name,
      address: device.address,
      pairedAt: new Date(device.pairedAt).toISOString(),
      lastSeenAt: new Date(device.lastSeenAt).toISOString(),
      expiresAt: new Date(device.expiresAt).toISOString(),
      connected: connectedTokenHashes.has(tokenHash),
    })).sort((left, right) => Number(right.connected) - Number(left.connected) || right.lastSeenAt.localeCompare(left.lastSeenAt));
    return {
      active: Boolean(this.server),
      address: this.server ? this.address : "",
      port: this.server ? this.server.address().port : this.port,
      url: this.origin(),
      pairingUrl: this.pairingUrl(),
      pairingExpiresAt: this.pairingExpiresAt ? new Date(this.pairingExpiresAt).toISOString() : "",
      pairingCode: this.pairingCode,
      clients: this.trustedDevices.size,
      connectedClients: this.eventClients.size,
      devices,
      sessionMinutes: this.sessionMinutes,
    };
  }

  rotatePairingToken() {
    this.pairingToken = crypto.randomBytes(32).toString("base64url");
    this.pairingCode = crypto.randomBytes(5).toString("hex").slice(0, 8).toUpperCase();
    this.pairingExpiresAt = this.now() + 10 * 60_000;
    this.callbacks.onStatus?.(this.status());
    return this.status();
  }

  revokeAll() {
    this.sessions.clear();
    this.trustedDevices.clear();
    for (const client of this.eventClients) client.response.end();
    this.eventClients.clear();
    this.rotatePairingToken();
    this.persistTrustedDevices(true);
    this.callbacks.onStatus?.(this.status());
    return this.status();
  }

  revokeSession(sessionId) {
    const id = String(sessionId || "");
    const match = [...this.trustedDevices.entries()].find(([, device]) => device.id === id);
    if (!match) return false;
    const [tokenHash] = match;
    this.sessions.delete(tokenHash);
    this.trustedDevices.delete(tokenHash);
    for (const client of [...this.eventClients]) {
      if (client.tokenHash !== tokenHash) continue;
      client.response.end();
      this.eventClients.delete(client);
    }
    this.persistTrustedDevices(true);
    this.callbacks.onStatus?.(this.status());
    return true;
  }

  async start() {
    if (this.server) return this.status();
    if (!isPrivateIpv4(this.address, { allowLoopback: this.allowLoopbackForTests })) {
      throw new Error("A private LAN IPv4 address must be selected.");
    }
    this.server = http.createServer((request, response) => {
      this.handleRequest(request, response).catch((error) => this.sendError(response, error));
    });
    this.server.on("clientError", (_error, socket) => socket.end("HTTP/1.1 400 Bad Request\r\n\r\n"));
    await new Promise((resolve, reject) => {
      this.server.once("error", reject);
      // Listen on loopback too so an optional Tailscale Serve HTTPS proxy can
      // reach the same authenticated service without replacing LAN access.
      this.server.listen(this.port, "0.0.0.0", () => {
        this.server.off("error", reject);
        resolve();
      });
    });
    this.cleanupTimer = setInterval(() => this.cleanup(), 30_000);
    this.cleanupTimer.unref?.();
    this.callbacks.onStatus?.(this.status());
    return this.status();
  }

  async stop() {
    clearInterval(this.cleanupTimer);
    this.cleanupTimer = null;
    for (const client of this.eventClients) client.response.end();
    this.eventClients.clear();
    this.sessions.clear();
    const server = this.server;
    this.server = null;
    if (server) await new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    });
    this.callbacks.onStatus?.(this.status());
  }

  cleanup() {
    const now = this.now();
    let changed = false;
    for (const [tokenHash, session] of this.sessions) {
      if (session.expiresAt <= now) {
        this.sessions.delete(tokenHash);
        changed = true;
      }
    }
    for (const [tokenHash, device] of this.trustedDevices) {
      if (device.expiresAt <= now) {
        this.trustedDevices.delete(tokenHash);
        this.sessions.delete(tokenHash);
        changed = true;
      }
    }
    for (const client of this.eventClients) {
      if (!this.sessions.has(client.tokenHash)) {
        client.response.end();
        this.eventClients.delete(client);
        changed = true;
      } else {
        client.response.write(": keepalive\n\n");
      }
    }
    if (changed) {
      this.persistTrustedDevices(true);
      this.callbacks.onStatus?.(this.status());
    }
  }

  persistTrustedDevices(force = false) {
    const now = this.now();
    if (!force && now - this.lastTrustedPersistAt < 30_000) return;
    this.lastTrustedPersistAt = now;
    this.callbacks.onTrustedDevices?.([...this.trustedDevices.values()].map((device) => ({ ...device })));
  }

  async sendToDevice(deviceId, notice) {
    const device = [...this.trustedDevices.values()].find(d => d.id === deviceId);
    if (!this.push || !device?.push || device.expiresAt <= this.now()) return "missing";
    const sub = device.push;
    try {
      await this.push.send(sub, notice);
      return "accepted";
    } catch (error) {
      if ([404, 410].includes(error.statusCode) && device.push === sub) {
        delete device.push;
        this.persistTrustedDevices(true);
        return "expired";
      }
      return "failed";
    }
  }

  notify(notice, owner) {
    if (!this.push) return;
    for (const device of this.trustedDevices.values()) {
      if (owner && device.tokenHash !== owner) continue;
      const sub = device.push;
      if (!sub || device.expiresAt <= this.now()) continue;
      this.push.send(sub, notice).catch(error => {
        if ([404, 410].includes(error.statusCode) && device.push === sub) {
          delete device.push;
          this.persistTrustedDevices(true);
        }
      });
    }
  }

  publish(type, payload) {
    if (this.push && payload && ["state", "history"].includes(type)) {
      for (const notice of noticeTransitions(this.notificationState, type, payload)) {
        if (this.callbacks.routeNotice?.(notice)) continue;
        this.notify(notice);
      }
    }
    for (const client of this.eventClients) {
      const deviceId = this.trustedDevices.get(client.tokenHash)?.id;
      const filtered = this.callbacks.filterEvent ? this.callbacks.filterEvent(type,payload,deviceId) : payload;
      if(filtered===null) continue;
      const data=JSON.stringify(filtered ?? null).replace(/[\u2028\u2029]/g, "");
      this.writeEvent(client, `event: ${String(type || "message").replace(/[^a-z0-9:_-]/gi, "")}\ndata: ${data}\n\n`);
    }
  }

  publishTo(tokenHash, type, payload) {
    const target = String(tokenHash || "");
    if (!target) return false;
    const data = JSON.stringify(payload ?? null).replace(/[\u2028\u2029]/g, "");
    let delivered = false;
    for (const client of this.eventClients) {
      if (client.tokenHash !== target) continue;
      delivered = this.writeEvent(client, `event: ${String(type || "message").replace(/[^a-z0-9:_-]/gi, "")}\ndata: ${data}\n\n`) || delivered;
    }
    return delivered;
  }

  writeEvent(client, frame) {
    if (!client || !this.eventClients.has(client)) return false;
    const bytes = Buffer.byteLength(frame);
    if (client.waitingForDrain) {
      client.pendingFrames ||= [];
      client.pendingBytes ||= 0;
      // A stalled phone must not grow the desktop process without bound.
      // Two MiB is several seconds of converted Live audio and leaves ample
      // room for a short network hiccup.
      if (client.pendingBytes + bytes > 2 * 1024 * 1024) {
        client.response.end();
        this.eventClients.delete(client);
        return false;
      }
      client.pendingFrames.push(frame);
      client.pendingBytes += bytes;
      return true;
    }
    try {
      if (client.response.write(frame)) return true;
      // response.write(false) means the frame was accepted but Node's output
      // buffer is full. Wait for drain instead of treating it as disconnect.
      client.waitingForDrain = true;
      this.armEventDrain(client);
      return true;
    } catch {
      client.response.end();
      this.eventClients.delete(client);
      return false;
    }
  }

  armEventDrain(client) {
    if (client.drainArmed || !client.response?.once) return;
    client.drainArmed = true;
    client.response.once("drain", () => {
      client.drainArmed = false;
      client.waitingForDrain = false;
      while (this.eventClients.has(client) && client.pendingFrames?.length && !client.waitingForDrain) {
        const frame = client.pendingFrames.shift();
        client.pendingBytes = Math.max(0, (client.pendingBytes || 0) - Buffer.byteLength(frame));
        this.writeEvent(client, frame);
      }
    });
  }

  clientAddress(request) {
    return normalizeAddress(request.socket.remoteAddress);
  }

  enforceRateLimit(request, bucket, limit) {
    const key = `${bucket}:${this.clientAddress(request)}`;
    const now = this.now();
    const current = this.rateLimits.get(key);
    if (!current || current.resetAt <= now) {
      this.rateLimits.set(key, { count: 1, resetAt: now + 60_000 });
      return;
    }
    current.count += 1;
    if (current.count > limit) throw Object.assign(new Error("Too many requests."), { statusCode: 429 });
  }

  requestOrigin(request) {
    if (!this.isTrustedTailscaleRequest(request)) return this.origin();
    const suppliedOrigin = String(request.headers.origin || "");
    if (/^https:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.ts\.net(?::\d+)?$/i.test(suppliedOrigin)) return suppliedOrigin;
    const forwardedHost = String(request.headers["x-forwarded-host"] || request.headers.host || "");
    return `https://${forwardedHost}`;
  }

  isTrustedTailscaleRequest(request) {
    const host = String(request.headers.host || "");
    const forwardedHost = String(request.headers["x-forwarded-host"] || "");
    const expectedHost = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.ts\.net(?::\d+)?$/i;
    return isLoopbackAddress(this.clientAddress(request))
      && Boolean(String(request.headers["tailscale-user-login"] || "").trim())
      && (expectedHost.test(host) || expectedHost.test(forwardedHost) || /^(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(host));
  }

  validateHost(request) {
    if (String(request.headers.host || "") !== new URL(this.origin()).host && !this.isTrustedTailscaleRequest(request)) {
      throw Object.assign(new Error("Invalid host."), { statusCode: 400 });
    }
  }

  authenticate(request, { csrf = false } = {}) {
    const rawToken = parseCookies(request.headers.cookie)[SESSION_COOKIE] || "";
    const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
    let session = this.sessions.get(tokenHash);
    const trusted = this.trustedDevices.get(tokenHash);
    const now = this.now();
    if (!trusted || trusted.expiresAt <= now) {
      if (trusted) {
        this.trustedDevices.delete(tokenHash);
        this.persistTrustedDevices(true);
      }
      this.sessions.delete(tokenHash);
      throw Object.assign(new Error("Pair this device again."), { statusCode: 401 });
    }
    if (!session || session.expiresAt <= now || session.address !== this.clientAddress(request)) {
      session = {
        ...trusted,
        address: this.clientAddress(request),
        expiresAt: now + this.sessionMinutes * 60_000,
      };
      this.sessions.set(tokenHash, session);
    }
    if (csrf && (!sameOrigin(request, this.requestOrigin(request)) || !constantTimeEqual(request.headers["x-charadock-csrf"], session.csrf))) {
      throw Object.assign(new Error("Invalid request token."), { statusCode: 403 });
    }
    session.lastSeenAt = now;
    trusted.lastSeenAt = now;
    trusted.address = session.address;
    this.persistTrustedDevices();
    return { session, tokenHash };
  }

  sendJson(response, statusCode, value, extraHeaders = {}) {
    if(value?.state?.workHistory && this.callbacks.filterEvent)
      value={...value,state:this.callbacks.filterEvent("state",value.state,response.linkDeviceId)};
    response.writeHead(statusCode, { ...securityHeaders(), ...extraHeaders });
    response.end(JSON.stringify(value));
  }

  sendError(response, error) {
    if (response.headersSent) {
      response.end();
      return;
    }
    this.sendJson(response, Number(error?.statusCode) || 500, { error: safeErrorMessage(error) });
  }

  sendStatic(response, filename, contentType) {
    const target = path.join(this.rootDir, filename);
    const body = fs.readFileSync(target);
    response.writeHead(200, {
      ...securityHeaders(contentType),
      "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self' blob:; media-src 'self' data: blob:; font-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'",
    });
    response.end(body);
  }

  async handlePair(request, response) {
    this.enforceRateLimit(request, "pair", 8);
    if (!sameOrigin(request, this.requestOrigin(request))) throw Object.assign(new Error("Invalid origin."), { statusCode: 403 });
    const body = await jsonBody(request);
    const submittedToken = String(body.token || "").trim();
    const validToken = constantTimeEqual(submittedToken, this.pairingToken)
      || constantTimeEqual(submittedToken.toUpperCase().replace(/[^A-Z0-9]/g, ""), this.pairingCode);
    if (this.pairingExpiresAt <= this.now() || !validToken) {
      throw Object.assign(new Error("The pairing code has expired."), { statusCode: 401 });
    }
    const sessionToken = crypto.randomBytes(32).toString("base64url");
    const tokenHash = crypto.createHash("sha256").update(sessionToken).digest("hex");
    const trustedDevice = {
      id: crypto.randomBytes(12).toString("base64url"),
      tokenHash,
      name: sanitizedDeviceName(body.deviceName, request.headers["user-agent"]),
      address: this.clientAddress(request),
      csrf: crypto.randomBytes(24).toString("base64url"),
      pairedAt: this.now(),
      lastSeenAt: this.now(),
      expiresAt: this.now() + TRUSTED_DEVICE_DAYS * 24 * 60 * 60_000,
    };
    while (this.trustedDevices.size >= 8) {
      const oldest = this.trustedDevices.keys().next().value;
      this.trustedDevices.delete(oldest);
      this.sessions.delete(oldest);
    }
    const session = { ...trustedDevice, expiresAt: this.now() + this.sessionMinutes * 60_000 };
    this.trustedDevices.set(tokenHash, trustedDevice);
    this.sessions.set(tokenHash, session);
    this.persistTrustedDevices(true);
    this.rotatePairingToken();
    this.callbacks.onStatus?.(this.status());
    response.linkDeviceId=trustedDevice.id;
    this.sendJson(response, 200, { csrfToken: session.csrf, state: await this.callbacks.getState?.({ tokenHash, deviceId: trustedDevice.id, initial: true }) }, {
      "Set-Cookie": `${SESSION_COOKIE}=${encodeURIComponent(sessionToken)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${TRUSTED_DEVICE_DAYS * 24 * 60 * 60}${this.isTrustedTailscaleRequest(request) ? "; Secure" : ""}`,
    });
  }

  async handleRequest(request, response) {
    this.validateHost(request);
    const url = new URL(request.url, this.origin());
    const liveAudioRequest = request.method === "POST" && url.pathname === "/api/live/beatrice/audio";
    const streamingSpeechChunkRequest = request.method === "POST" && url.pathname === "/api/streaming-speech/append";
    const avatarSettingsRequest=request.method==='POST'&&url.pathname==='/api/livliv/settings';
    const keshinPart = request.method === 'GET' && /^\/api\/keshin\/[a-f0-9-]{36}\/parts\/\d{1,3}\.png$/.test(url.pathname);
    if (keshinPart) this.authenticate(request);
    if (keshinPart) this.enforceRateLimit(request, 'keshin-part', 2048);
    else this.enforceRateLimit(request, avatarSettingsRequest ? 'avatar-settings' : liveAudioRequest ? "live-audio" : streamingSpeechChunkRequest ? "streaming-speech" : "all", avatarSettingsRequest || liveAudioRequest || streamingSpeechChunkRequest ? 1200 : 180);
    if (request.method === "GET" && url.pathname === "/") return this.sendStatic(response, "index.html", "text/html; charset=utf-8");
    if(request.method==="POST" && url.pathname==="/api/home-signal"){
      this.enforceRateLimit(request,"home-signal",12);
      if (!this.isTrustedTailscaleRequest(request)) throw Object.assign(Error("Tailscale HTTPS required"), {statusCode:403});
      const body=await jsonBody(request,512);
      const key=String(request.headers.authorization||"").match(/^Bearer ([a-f0-9-]{36})$/)?.[1];
      if(!key || !this.callbacks.homeSignal?.(key,body.state,body.time)) throw Object.assign(Error("Unavailable"),{statusCode:403});
      return this.sendJson(response,200,{ok:true});
    }
    if(request.method==="GET" && url.pathname==="/follow.js") return this.sendStatic(response,"follow.js","text/javascript; charset=utf-8");
    if(request.method==="GET" && url.pathname==="/follow.css") return this.sendStatic(response,"follow.css","text/css; charset=utf-8");
    if (request.method === "GET" && url.pathname === "/remote.css") return this.sendStatic(response, "remote.css", "text/css; charset=utf-8");
    if (request.method === "GET" && url.pathname === "/remote-speech-caption.js") return this.sendStatic(response, "remote-speech-caption.js", "text/javascript; charset=utf-8");
    if (request.method === "GET" && url.pathname === "/remote.js") return this.sendStatic(response, "remote.js", "text/javascript; charset=utf-8");
    if (request.method === "GET" && url.pathname === "/live-capture-worklet.js") return this.sendStatic(response, "live-capture-worklet.js", "text/javascript; charset=utf-8");
    if (request.method === "GET") {
      const script = ["/desktop/keshin-avatar-runtime.js", "/vendor/keshin2d/player.js", "/vendor/keshin2d/keyshape.js", "/vendor/keshin2d/speech.js"].includes(url.pathname);
      const asset = /^\/assets\/([a-z]+-avatar)\/keshin2d\/([a-z-]+)\/(?:model\.json|parts\/[\w-]+\.png)$/.exec(url.pathname);
      const model = asset && isKeshinSelection(asset[1], "keshin2d-" + asset[2]);
      if (script || model) {
        if (model) this.authenticate(request);
        const type = script ? "text/javascript; charset=utf-8" : url.pathname.endsWith(".png") ? "image/png" : "application/json";
        const file = path.resolve(this.rootDir, "../..", "." + url.pathname);
        let body;
        try { body = await fs.promises.readFile(file); }
        catch (error) {
          if (error.code === "ENOENT") return this.sendJson(response, 404, { error: "Avatar asset not found" });
          throw error;
        }
        response.writeHead(200, securityHeaders(type));
        response.end(body);
        return;
      }
    }
    if (request.method === "GET" && url.pathname === "/remote-mesh-avatar.js") return this.sendStatic(response, "remote-mesh-avatar.js", "text/javascript; charset=utf-8");
    if (request.method === "GET" && url.pathname === "/remote-authored-avatar.js") return this.sendStatic(response, "remote-authored-avatar.js", "text/javascript; charset=utf-8");
    if (request.method === "GET" && ["/vrm.js", "/livliv.js", "/livliv-avatar-runtime.js", "/livliv-controls.js", "/livliv-controls-ui.js", "/livliv-controls.css"].includes(url.pathname)) {
      const file = url.pathname === "/vrm.js" ? "vendor/livliv-player/vrm.js" : url.pathname === "/livliv.js" ? "vendor/livliv-player/livliv.js" : "desktop" + url.pathname;
      const body = fs.readFileSync(path.resolve(this.rootDir,"..","..",file));
      response.writeHead(200,{...securityHeaders(url.pathname.endsWith(".css")?"text/css; charset=utf-8":"text/javascript; charset=utf-8"),"Content-Security-Policy":"default-src 'none'"});response.end(body);return;
    }
    if (request.method === "GET" && ["/mesh-avatar.js", "/mesh-avatar-runtime.js"].includes(url.pathname)) {
      const file = url.pathname === "/mesh-avatar.js" ? "vendor/mesh-avatar-studio/mesh-avatar.js" : "desktop/mesh-avatar-runtime.js";
      const body = fs.readFileSync(path.resolve(this.rootDir, "..", "..", file));
      response.writeHead(200,{...securityHeaders("text/javascript; charset=utf-8"),"Content-Security-Policy":"default-src 'none'"}); response.end(body); return;
    }
    if (request.method === "GET" && url.pathname === "/drawn-pose-runtime.js") {
      const body = fs.readFileSync(path.resolve(this.rootDir, '..', '..', 'drawn-pose-runtime.js'));
      response.writeHead(200, { ...securityHeaders('text/javascript; charset=utf-8'), 'Content-Security-Policy': "default-src 'none'" });
      response.end(body);
      return;
    }
    if (request.method === "GET" && url.pathname === "/mcp-app-host.js") {
      const body = fs.readFileSync(path.resolve(this.rootDir, "..", "mcp-app-host.js"));
      response.writeHead(200, { ...securityHeaders(url.pathname.endsWith(".css")?"text/css; charset=utf-8":"text/javascript; charset=utf-8"), "Content-Security-Policy": "default-src 'none'" });
      response.end(body);
      return;
    }
    if (request.method === "GET" && ["/audio-envelope.js", "/pcm-speech-player.js"].includes(url.pathname)) {
      const body = fs.readFileSync(path.resolve(this.rootDir, "..", url.pathname.slice(1)));
      response.writeHead(200, {
        ...securityHeaders("text/javascript; charset=utf-8"),
        "Content-Security-Policy": "default-src 'none'",
      });
      response.end(body);
      return;
    }
    if (request.method === "GET" && ["/realtime-turn-detection.js", "/speech-endpoint.js"].includes(url.pathname)) {
      const body = fs.readFileSync(path.resolve(this.rootDir, "..", url.pathname.slice(1)));
      response.writeHead(200, {
        ...securityHeaders("text/javascript; charset=utf-8"),
        "Content-Security-Policy": "default-src 'none'",
      });
      response.end(body);
      return;
    }
    if (request.method === "GET" && url.pathname === "/manifest.webmanifest") return this.sendStatic(response, "manifest.webmanifest", "application/manifest+json; charset=utf-8");
    if (request.method === "GET" && url.pathname === "/service-worker.js") {
      const body = fs.readFileSync(path.join(this.rootDir, "service-worker.js"));
      response.writeHead(200, {
        ...securityHeaders("text/javascript; charset=utf-8"),
        "Service-Worker-Allowed": "/",
        "Content-Security-Policy": "default-src 'none'; connect-src 'self'",
      });
      response.end(body);
      return;
    }
    if (request.method === "GET" && url.pathname === "/app-icon.png") {
      const body = fs.readFileSync(path.resolve(this.rootDir, "..", "..", "app-icon.png"));
      response.writeHead(200, { ...securityHeaders("image/png"), "Content-Security-Policy": "default-src 'none'" });
      response.end(body);
      return;
    }
    if (request.method === "GET" && /^\/icons\/(?:voice|history|send|stop|settings|microphone)\.svg$/.test(url.pathname)) {
      const body = fs.readFileSync(path.resolve(this.rootDir, "..", "..", "assets", "ui", url.pathname.slice(1)));
      response.writeHead(200, { ...securityHeaders("image/svg+xml"), "Content-Security-Policy": "default-src 'none'" });
      response.end(body);
      return;
    }
    if (request.method === "GET" && url.pathname === "/noto-sans-jp.ttf") {
      const body = fs.readFileSync(path.resolve(this.rootDir, "..", "..", "assets", "fonts", "NotoSansJP-VF.ttf"));
      response.writeHead(200, { ...securityHeaders("font/ttf"), "Content-Security-Policy": "default-src 'none'" });
      response.end(body);
      return;
    }
    if (request.method === "POST" && url.pathname === "/api/pair") return this.handlePair(request, response);

    if (request.method === "GET" && url.pathname === "/api/events") {
      const auth = this.authenticate(request);
      response.writeHead(200, {
        ...securityHeaders("text/event-stream; charset=utf-8"),
        Connection: "keep-alive",
        "Content-Security-Policy": "default-src 'none'",
      });
      const initial=await this.callbacks.getState?.({tokenHash:auth.tokenHash,deviceId:auth.session?.id||"",initial:true});
      const state=this.callbacks.filterEvent?this.callbacks.filterEvent("state",initial,auth.session?.id):initial;
      response.write("event: state\ndata: "+JSON.stringify(state)+"\n\n");
      const client = { response, tokenHash: auth.tokenHash };
      this.eventClients.add(client);
      request.on("close", () => {
        this.eventClients.delete(client);
        this.callbacks.onStatus?.(this.status());
      });
      this.callbacks.onStatus?.(this.status());
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/state") {
      const { session, tokenHash } = this.authenticate(request);
      response.linkDeviceId=session.id;
      return this.sendJson(response, 200, { csrfToken: session.csrf, state: await this.callbacks.getState?.({ tokenHash, deviceId: session.id, initial: true }) });
    }

    if (request.method === "GET" && url.pathname.startsWith("/api/avatar/")) {
      this.authenticate(request);
      const key = decodeURIComponent(url.pathname.slice("/api/avatar/".length));
      const asset = await this.callbacks.getAvatarAsset?.(key);
      if (!asset?.body) throw Object.assign(new Error("Avatar asset not found."), { statusCode: 404 });
      response.writeHead(200, { ...securityHeaders(asset.contentType || "image/png"), "Content-Security-Policy": "default-src 'none'" });
      response.end(asset.body);
      return;
    }

    if (request.method === "GET" && url.pathname.startsWith("/api/livliv/")) {
      this.authenticate(request);
      const match = url.pathname.match(/^\/api\/livliv\/(kohaku|[a-f0-9-]{36})\/([a-zA-Z0-9_][a-zA-Z0-9_./-]*\.(?:json|png|webp|vrm))$/);
      const asset = match ? await this.callbacks.getLivlivAsset?.(match[1], match[2]) : null;
      if (!asset?.body) throw Object.assign(new Error("Avatar asset not found."),{statusCode:404});
      response.writeHead(200,{...securityHeaders(asset.contentType),"Content-Security-Policy":"default-src 'none'"});response.end(asset.body);return;
    }
    if (request.method === "GET" && url.pathname.startsWith("/api/keshin/")) {
      this.authenticate(request);
      const match = url.pathname.match(/^\/api\/keshin\/([a-f0-9-]{36})\/(model\.json|parts\/\d{1,3}\.png)$/);
      const asset = match && this.callbacks.getKeshinAsset?.(match[1], match[2]);
      if (!asset) return this.sendJson(response, 404, {error: "Avatar asset not found"});
      response.writeHead(200, securityHeaders(asset.contentType));
      response.end(asset.body);
      return;
    }
    if (request.method === "GET" && url.pathname.startsWith("/api/mesh/")) {
      this.authenticate(request);
      const parts = decodeURIComponent(url.pathname).match(/^\/api\/mesh\/([a-f0-9-]{36})\/(rig\.json|built\/[a-zA-Z0-9_/-]+\.(?:json|png))$/);
      const asset = parts && !parts[2].includes("..") ? await this.callbacks.getMeshAsset?.(parts[1],parts[2]) : null;
      if (!asset?.body) throw Object.assign(new Error("Mesh asset not found."),{statusCode:404});
      response.writeHead(200,{...securityHeaders(asset.contentType),"Content-Security-Policy":"default-src 'none'"}); response.end(asset.body); return;
    }
    if (request.method === 'GET' && url.pathname.startsWith('/api/authored/')) {
      this.authenticate(request);
      const file = decodeURIComponent(url.pathname.slice('/api/authored/'.length));
      if (!/^[a-zA-Z0-9_./-]+\.(png|json)$/.test(file) || file.includes('..') || file.startsWith('/')) {
        throw Object.assign(new Error('Authored asset not found.'), { statusCode: 404 });
      }
      const asset = await this.callbacks.getAuthoredAsset?.(file);
      if (!asset?.body) throw Object.assign(new Error('Authored asset not found.'), { statusCode: 404 });
      response.writeHead(200, { ...securityHeaders(asset.contentType), 'Content-Security-Policy': "default-src 'none'" });
      response.end(asset.body);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/artifact") {
      const auth=this.authenticate(request);
      if(this.callbacks.allowRun && !this.callbacks.allowRun(url.searchParams.get("runId"),auth.session.id))
        throw Object.assign(Error("Unavailable"),{statusCode:404});
      const asset = await this.callbacks.getArtifact?.(url.searchParams.get("runId"), url.searchParams.get("path"));
      if (!asset?.body) throw Object.assign(new Error("Artifact not found."), { statusCode: 404 });
      response.writeHead(200, {
        ...securityHeaders(asset.contentType || "application/octet-stream"),
        "X-Frame-Options": "SAMEORIGIN",
        "Content-Disposition": `${asset.inline === false ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(asset.fileName || "artifact")}`,
        "Content-Security-Policy": asset.contentSecurityPolicy || "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox",
      });
      response.end(asset.body);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/mcp-app") {
      this.authenticate(request);
      const asset = await this.callbacks.getMcpApp?.(url.searchParams.get("id"));
      if (!asset?.body) throw Object.assign(new Error("MCP App not found."), { statusCode: 404 });
      response.writeHead(200, {
        ...securityHeaders(asset.contentType || "text/html;profile=mcp-app; charset=utf-8"),
        "X-Frame-Options": "SAMEORIGIN",
        "Cross-Origin-Resource-Policy": "cross-origin",
        "Content-Security-Policy": asset.contentSecurityPolicy || "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; object-src 'none'; form-action 'none'",
      });
      response.end(asset.body);
      return;
    }

    if(request.method==='POST'&&['/api/livliv/import','/api/keshin/import'].includes(url.pathname)){
      const keshin = url.pathname === '/api/keshin/import';
      this.authenticate(request,{csrf:true});this.enforceRateLimit(request,keshin ? 'keshin-import' : 'livliv-import',3);
      const characterId=url.searchParams.get('characterId');let bytes=0;const chunks=[];
      for await(const chunk of request){bytes+=chunk.length;if(bytes>(keshin?80:128)*1024*1024)throw Object.assign(Error(keshin?'ZIPは80MB以下にしてください。':'モデルは128MB以下にしてください。'),{statusCode:413});chunks.push(chunk);}
      if (keshin) return this.sendJson(response,200,{state:await this.callbacks.importKeshin(Buffer.concat(chunks),characterId,url.searchParams.get('name'))});
      return this.sendJson(response,200,{state:await this.callbacks.importLivliv?.(Buffer.concat(chunks),characterId)});
    }
    if (request.method === "POST" && ["/api/livliv/settings", "/api/livliv/command", "/api/livliv/remove", "/api/appearance", "/api/message", "/api/pet", "/api/interrupt", "/api/settings", "/api/approval", "/api/takeover", "/api/follow-up", "/api/push", "/api/control-handoff", "/api/manual-browser", "/api/command-output", "/api/secure-handoff", "/api/live/start", "/api/live/stop", "/api/live/beatrice/audio", "/api/live/beatrice/stop", "/api/streaming-speech/start", "/api/streaming-speech/append", "/api/streaming-speech/finish", "/api/streaming-speech/cancel", "/api/tts", "/api/tts/next", "/api/tts/cancel", "/api/mcp-app/bridge", "/api/disconnect"].includes(url.pathname)) {
      const { session, tokenHash } = this.authenticate(request, { csrf: true });
      response.linkDeviceId=session.id;
      const withFiles = url.pathname === "/api/message" && url.searchParams.get("files") === "1";
      if (withFiles) this.enforceRateLimit(request, "attachments", 12);
      const body = await jsonBody(request, withFiles ? 23 * 1024 * 1024 : liveAudioRequest ? 300_000 : MAX_BODY_BYTES);
      if (url.pathname === "/api/takeover") return this.sendJson(response, 200, await this.callbacks.takeover(body.id, tokenHash));
      if (url.pathname === "/api/follow-up") {
        if (!this.isTrustedTailscaleRequest(request) || !this.callbacks.followUp) {
          throw Object.assign(Error("Tailscale HTTPS で開いてください。"), { statusCode: 403 });
        }
        return this.sendJson(response, 200, await this.callbacks.followUp(body, session.id));
      }
      if (url.pathname === "/api/push") {
        const device = this.trustedDevices.get(tokenHash);
        if (!device || !this.push) throw Error("Push notifications are unavailable.");
        if (body.action === "key") return this.sendJson(response, 200, { key: this.push.publicKey() });
        if (body.action === "test") {
          this.enforceRateLimit(request, "push-test", 5);
          const tag=this.isTrustedTailscaleRequest(request) && device.push && this.callbacks.testNotification?.(device.id);
          const status = await this.sendToDevice(device.id, { kind: "test", tag:tag||"test-"+this.now(), en: body.en===true });
          if(tag) this.callbacks.testResult?.(tag,status);
          return this.sendJson(response, 200, { status });
        }
        const sub = subscription(body.subscription);
        if (body.action !== "remove" && (body.action !== "subscribe" || !sub)) throw Error("Invalid push subscription.");
        device.push = body.action === "remove" ? null : sub;
        this.persistTrustedDevices(true);
        return this.sendJson(response, 200, { ok: true });
      }
      if (url.pathname === '/api/livliv/remove') return this.sendJson(response, 200, { state: await this.callbacks.removeVrm(body) });
      if(url.pathname==='/api/livliv/settings')return this.sendJson(response,200,{state:await this.callbacks.setLivlivControls?.(body)});
      if(url.pathname==='/api/livliv/command')return this.sendJson(response,200,await this.callbacks.livlivCommand?.(body));
      if(url.pathname==='/api/appearance')return this.sendJson(response,200,{state:await this.callbacks.selectAppearance?.(body)});
      if (url.pathname === "/api/message") {
        if (withFiles && (body.followUp || !Array.isArray(body.attachments) || !body.attachments.length)) {
          throw Object.assign(Error("添付は新しい依頼として送ってください。 / Send files with a new request."), { statusCode: 400 });
        }
        const result = await this.callbacks.sendMessage?.({
          message: body.message,
          mode: body.mode,
          followUp: body.followUp === true,
          ...(withFiles ? { attachments: body.attachments } : {}),
          ...(typeof body.liveSessionId === "string" ? { liveSessionId: body.liveSessionId.slice(0, 200) } : {}),
          ...(typeof body.turnId === "string" ? { turnId: body.turnId.slice(0, 200) } : {}),
          ...(body.needsLiveTransport === true ? { needsLiveTransport: true } : {}),
          secureActionsAllowed: this.isTrustedTailscaleRequest(request),
        }, tokenHash);
        return this.sendJson(response, 200, { ok: true, result });
      }
      if (url.pathname === "/api/pet") {
        this.enforceRateLimit(request, "pet", 30);
        const parsedYRatio = Number(body.yRatio);
        return this.sendJson(response, 200, await this.callbacks.pet?.({
          zone: body.zone === "head" ? "head" : "body",
          yRatio: Number.isFinite(parsedYRatio) ? Math.max(0, Math.min(1, parsedYRatio)) : undefined,
        }));
      }
      if (url.pathname === "/api/interrupt") return this.sendJson(response, 200, await this.callbacks.interrupt?.());
      if (url.pathname === "/api/settings") return this.sendJson(response, 200, { state: await this.callbacks.setSettings?.(body) });
      if (["/api/manual-browser", "/api/command-output"].includes(url.pathname)) {
        if (!this.isTrustedTailscaleRequest(request) && !(isLoopbackAddress(this.clientAddress(request)) && /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(request.headers.origin || ""))) {
          throw Object.assign(Error("Use HTTPS or the local PC for browser input."), { statusCode: 403 });
        }
        if (url.pathname === "/api/command-output") return this.sendJson(response, 200, await this.callbacks.commandOutput(body, tokenHash));
        if (!this.callbacks.manualBrowser) throw Object.assign(Error("No browser handoff."), { statusCode: 409 });
        return this.sendJson(response, 200, await this.callbacks.manualBrowser(body, tokenHash));
      }
      if (url.pathname === "/api/control-handoff") {
        return this.sendJson(response, 200, await this.callbacks.resolveControlHandoff?.({ id: body.id, action: body.action }, tokenHash));
      }
      if (url.pathname === "/api/approval") {
        if (!this.isTrustedTailscaleRequest(request)) {
          throw Object.assign(new Error("Approval responses require a verified Tailscale HTTPS connection."), { statusCode: 403 });
        }
        return this.sendJson(response, 200, await this.callbacks.resolveApproval?.({ id: body.id, action: body.action }));
      }
      if (url.pathname === "/api/secure-handoff") {
        const handoff = await this.callbacks.secureHandoff?.();
        if (!handoff?.url) throw Object.assign(new Error("Secure microphone access is not available."), { statusCode: 409 });
        return this.sendJson(response, 200, handoff);
      }
      if (url.pathname === "/api/live/start") return this.sendJson(response, 200, await this.callbacks.startLive?.({ ...body, remoteTokenHash: tokenHash }));
      if (url.pathname === "/api/live/stop") return this.sendJson(response, 200, await this.callbacks.stopLive?.({ liveSessionId: body.liveSessionId, remoteTokenHash: tokenHash }));
      if (url.pathname === "/api/live/beatrice/audio") {
        return this.sendJson(response, 200, await this.callbacks.processLiveBeatriceAudio?.({ audio: body.audio, format: body.format, sessionId: body.sessionId, remoteTokenHash: tokenHash }));
      }
      if (url.pathname === "/api/live/beatrice/stop") {
        return this.sendJson(response, 200, await this.callbacks.stopLiveBeatrice?.({ sessionId: body.sessionId, remoteTokenHash: tokenHash }));
      }
      if (url.pathname === "/api/streaming-speech/start") {
        return this.sendJson(response, 200, await this.callbacks.startStreamingSpeech?.({ ...body, remoteTokenHash: tokenHash }));
      }
      if (url.pathname === "/api/streaming-speech/append") {
        return this.sendJson(response, 200, await this.callbacks.appendStreamingSpeech?.({ ...body, remoteTokenHash: tokenHash }));
      }
      if (url.pathname === "/api/streaming-speech/finish") {
        return this.sendJson(response, 200, await this.callbacks.finishStreamingSpeech?.({ ...body, remoteTokenHash: tokenHash }));
      }
      if (url.pathname === "/api/streaming-speech/cancel") {
        return this.sendJson(response, 200, await this.callbacks.cancelStreamingSpeech?.({ ...body, remoteTokenHash: tokenHash }));
      }
      if (url.pathname === "/api/tts") return this.sendJson(response, 200, await this.callbacks.synthesizeTts?.(body.text));
      if (url.pathname === "/api/tts/next") return this.sendJson(response, 200, await this.callbacks.nextTtsChunk?.(body.streamId));
      if (url.pathname === "/api/tts/cancel") return this.sendJson(response, 200, await this.callbacks.cancelTts?.(body.streamId));
      if (url.pathname === "/api/mcp-app/bridge") {
        return this.sendJson(response, 200, await this.callbacks.bridgeMcpApp?.(body, { tokenHash, deviceId: session.id }));
      }
      this.sessions.delete(tokenHash);
      this.trustedDevices.delete(tokenHash);
      this.persistTrustedDevices(true);
      this.callbacks.onStatus?.(this.status());
      return this.sendJson(response, 200, { ok: true }, { "Set-Cookie": `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` });
    }
    throw Object.assign(new Error("Not found."), { statusCode: 404 });
  }
}

module.exports = { DEFAULT_PORT, RemoteCompanionServer, isPrivateIpv4, normalizeAddress, safeErrorMessage, sanitizedDeviceName };
