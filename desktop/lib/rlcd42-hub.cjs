// SPDX-License-Identifier: Apache-2.0
const { Rlcd42SerialGateway } = require("./rlcd42-serial.cjs");
const { Rlcd42WifiGateway } = require("./rlcd42-wifi.cjs");

class Rlcd42Hub {
  constructor({
    GatewayClass = Rlcd42SerialGateway,
    expectedBoard,
    selectUsbPort,
    wifiDiscovery,
    onInput,
    onPttStart,
    onPcmChunk,
    onPttEnd,
    onInterrupt,
    onWifiStatus,
    onCaptureStatus,
    onReady,
    onStatus = () => {},
    logger = null,
  } = {}) {
    this.enabled = false;
    this.transportPreference = "auto";
    this.captureMode = "push-to-talk";
    this.vadThreshold = 120;
    this.microphoneEnabled = true;
    this.inputSource = "";
    this.inputCapture = null;
    this.wifiSetupStatus = {};
    this.lastError = "";
    this.onStatus = onStatus;
    this.onReady = onReady;
    this.logger = logger;
    this.readySource = "";
    this.readyGeneration = 0;
    this.onInterrupt = onInterrupt;

    const active = (source) => this.inputSource === source || (!this.inputSource && this.activeSource() === source);
    const callbacks = (source) => ({
      onInput: async (event) => this.activeSource() === source ? onInput?.(event) : undefined,
      onPttStart: async (options) => {
        if (!this.enabled || !this.microphoneEnabled || this.activeSource() !== source) return false;
        const previous = this.inputCapture;
        if (previous && !previous.endPending) throw new Error("RLCD 4.2 is already capturing audio.");
        const capture = { source, endPending: false, finished: false };
        this.inputCapture = capture;
        this.inputSource = source;
        const restorePrevious = () => {
          // Main may reject a follow-up while the previous STT is finishing.
          // Preserve that response's interrupt owner unless it completed or
          // this attempted start was itself interrupted/replaced.
          if (this.releaseInput(capture) && previous && !previous.finished) {
            this.inputCapture = previous;
            this.inputSource = previous.source;
          }
        };
        try {
          const accepted = await onPttStart?.(options);
          if (accepted === false) restorePrevious();
          return accepted;
        } catch (error) {
          restorePrevious();
          throw error;
        }
      },
      onPcmChunk: async (chunk) => {
        const capture = this.inputCapture;
        if (capture?.source !== source || capture.endPending) return;
        try { return await onPcmChunk?.(chunk); }
        catch (error) {
          // The transport invalidates this queue on error and may never call
          // PTT_END. Release ownership now so the next utterance can start.
          this.releaseInput(capture);
          throw error;
        }
      },
      onPttEnd: async () => {
        const capture = this.inputCapture;
        if (!capture || capture.source !== source || capture.endPending) return;
        capture.endPending = true;
        try { return await onPttEnd?.(); }
        finally { this.releaseInput(capture); }
      },
      onInterrupt: async (options) => {
        // A pending response can outlive a transport preference change. The
        // currently preferred device must still be able to interrupt it.
        if (!active(source) && !(this.inputCapture?.endPending && this.activeSource() === source)) return;
        this.releaseInput(this.inputCapture);
        return onInterrupt?.(options);
      },
      onCaptureStatus: async (status) => {
        if (active(source)) return onCaptureStatus?.({ ...status, source });
        // Preserve standby diagnostics without letting them change the active
        // microphone UI or admit a second conversation input.
        logger?.("info", "rlcd42-standby-capture-status", { ...status, source });
      },
      onStatus: () => {
        if (source === "wifi" && this.serialPolicyConfigured && !this.configuring) {
          this.syncSerialPolicy().catch((error) => logger?.("warn", "rlcd42-usb-policy-failed", { error: error.message }));
        }
        const sourceStatus = source === "wifi" ? this.wifi?.status() : this.serial?.status();
        if (this.inputCapture?.source === source && sourceStatus && !sourceStatus.connected) {
          this.interruptInput().catch((error) => {
            logger?.("warn", `RLCD ${source} capture disconnect cleanup failed: ${error.message}`);
          });
        }
        this.notifyStatus();
      },
      logger,
    });

    this.serial = new GatewayClass({
      ...callbacks("usb"),
      selectUsbPort,
      onWifiStatus: async (status) => {
        this.wifiSetupStatus = status && typeof status === "object" ? { ...status } : {};
        this.notifyStatus();
        return onWifiStatus?.(this.wifiSetupStatus);
      },
    });
    this.wifi = new Rlcd42WifiGateway({
      ...callbacks("wifi"), GatewayClass, expectedBoard,
      ...(wifiDiscovery ? { discovery: wifiDiscovery, audioPort: 0 } : {}),
    });
  }

  notifyStatus() {
    const status = this.status();
    const source = status.enabled ? status.transport : "";
    if (source !== this.readySource) {
      this.readySource = source;
      const generation = ++this.readyGeneration;
      const isCurrent = () => this.readyGeneration === generation && this.enabled && this.activeSource() === source;
      if (source && this.onReady) {
        // A connected standby link can take ownership without handshaking again.
        Promise.resolve().then(() => isCurrent() && this.onReady({ ...status, source, isCurrent })).catch(error => {
          if (isCurrent()) this.logger?.("warn", "rlcd42-active-session-setup-failed", { source, error: error.message });
        });
      }
    }
    this.onStatus(status);
  }

  releaseInput(capture) {
    // Completion of an older utterance must not release a newer owner, even
    // when both utterances used the same transport.
    if (!capture) return false;
    capture.finished = true;
    if (this.inputCapture !== capture) return false;
    this.inputCapture = null;
    this.inputSource = "";
    return true;
  }

  async interruptInput() {
    if (!this.releaseInput(this.inputCapture)) return;
    await this.onInterrupt?.();
  }

  activeSource() {
    if (this.transportPreference === "usb") return this.serial.status().connected ? "usb" : "";
    if (this.transportPreference === "wifi") return this.wifi.status().connected ? "wifi" : "";
    if (this.serial.status().connected) return "usb";
    if (this.wifi.status().connected) return "wifi";
    return "";
  }

  activeGateway() {
    return this.activeSource() === "wifi" ? this.wifi : this.activeSource() === "usb" ? this.serial : null;
  }

  status() {
    const wifi = this.wifi.status();
    const usb = this.serial.status();
    const source = this.activeSource();
    const active = source === "wifi" ? wifi : source === "usb" ? usb : null;
    let connectionState = "off";
    if (this.enabled) {
      if (active?.connected) connectionState = "ready";
      else if (wifi.connectionState === "setup-required" && this.transportPreference !== "usb") connectionState = "setup-required";
      else connectionState = "connecting";
    }
    return {
      enabled: this.enabled,
      requestedPort: usb.requestedPort,
      port: source === "wifi" ? wifi.remoteAddress : usb.port,
      connectionState,
      connected: Boolean(active?.connected),
      wirelessConnected: Boolean(wifi.connected),
      transport: source,
      transportPreference: this.transportPreference,
      device: active?.device || usb.device || wifi.device || null,
      capabilities: active?.capabilities || usb.capabilities || wifi.capabilities || null,
      sensors: active?.sensors || usb.sensors || wifi.sensors || null,
      captureMode: this.captureMode,
      vadThreshold: this.vadThreshold,
      microphoneEnabled: this.microphoneEnabled,
      // A deliberately inactive fallback (for example a disconnected USB
      // cable while Wi-Fi is healthy) must not make the active route look
      // broken in Settings.
      error: this.lastError || (active ? active.error : (wifi.error || usb.error)) || "",
      wifi,
      usb,
      wifiSetup: { ...this.wifiSetupStatus },
    };
  }

  async configure({
    enabled,
    transport = this.transportPreference,
    port = "",
    deviceId = "",
    token = "",
    captureMode = this.captureMode,
    vadThreshold = this.vadThreshold,
    microphoneEnabled = this.microphoneEnabled,
  } = {}) {
    this.enabled = enabled === true;
    this.transportPreference = ["usb", "wifi"].includes(transport) ? transport : "auto";
    this.captureMode = ["hands-free", "camera-hands-free"].includes(captureMode) ? captureMode : "push-to-talk";
    this.vadThreshold = Math.max(80, Math.min(800, Math.round(Number(vadThreshold) || 120)));
    this.microphoneEnabled = microphoneEnabled !== false;
    if (!this.enabled) {
      await this.disconnect();
      this.notifyStatus();
      return this.status();
    }

    const wifiEnabled = this.transportPreference !== "usb";
    this.serialPolicyConfigured = true;
    this.configuring = true;
    this.serialOptions = { port, captureMode: this.captureMode, vadThreshold: this.vadThreshold, microphoneEnabled: this.microphoneEnabled };
    this.hasPairing = Boolean(deviceId && token);
    const serialMicrophone = this.transportPreference !== "wifi" && this.microphoneEnabled;
    if (!this.shouldEnableSerial() && this.serial.status().connected) {
      await this.serial.releaseUsbToWifi?.()?.catch(error => {
        this.logger?.("warn", "rlcd42-usb-release-failed", { error: error.message });
      });
    }
    const results = await Promise.allSettled([
      this.serial.configure({
        enabled: this.shouldEnableSerial(),
        port,
        captureMode: this.captureMode,
        vadThreshold: this.vadThreshold,
        microphoneEnabled: serialMicrophone,
      }),
      this.wifi.configure({
        enabled: wifiEnabled,
        deviceId,
        token,
        captureMode: this.captureMode,
        vadThreshold: this.vadThreshold,
        microphoneEnabled: this.microphoneEnabled,
      }),
    ]);
    this.configuring = false;
    await this.syncSerialPolicy();
    if (results.every((result) => result.status === "rejected")) throw results[0].reason;
    this.notifyStatus();
    return this.status();
  }

  shouldEnableSerial() {
    if (!this.enabled) return false;
    if (this.transportPreference === "usb") return true;
    // Unpaired devices still need USB for initial Wi-Fi provisioning.
    return this.transportPreference === "auto" || !this.hasPairing;
  }

  async syncSerialPolicy() {
    const enabled = this.shouldEnableSerial();
    if (this.serial.enabled === enabled) return;
    await this.serial.configure({ ...this.serialOptions, enabled,
      captureMode: this.captureMode, vadThreshold: this.vadThreshold,
      microphoneEnabled: this.microphoneEnabled });
  }

  async setPairing({ deviceId, token } = {}) {
    // Keep the provisioning USB session until Wi-Fi actually connects.
    return this.wifi.configure({
      enabled: this.enabled && this.transportPreference !== "usb",
      deviceId,
      token,
      captureMode: this.captureMode,
      vadThreshold: this.vadThreshold,
      microphoneEnabled: this.microphoneEnabled,
    });
  }

  async setCaptureMode(mode, vadThreshold = this.vadThreshold, microphoneEnabled = this.microphoneEnabled) {
    this.captureMode = ["hands-free", "camera-hands-free"].includes(mode) ? mode : "push-to-talk";
    this.vadThreshold = Math.max(80, Math.min(800, Math.round(Number(vadThreshold) || 120)));
    this.microphoneEnabled = microphoneEnabled !== false;
    await Promise.all([
      this.serial.setCaptureMode(
        this.captureMode,
        this.vadThreshold,
        this.transportPreference !== "wifi" && this.microphoneEnabled,
      ),
      this.wifi.setCaptureMode(this.captureMode, this.vadThreshold, this.microphoneEnabled),
    ]);
    return this.captureMode;
  }

  provisionWifi(options) { return this.serial.provisionWifi(options); }
  listPorts() { return this.serial.listPorts(); }

  clearError() {
    if (!this.lastError) return;
    this.lastError = "";
    this.notifyStatus();
  }

  reportError(error) {
    this.lastError = String(error?.message || error || "").slice(0, 500);
    this.notifyStatus();
  }

  requireGateway() {
    const gateway = this.activeGateway();
    if (!gateway) throw new Error("RLCD 4.2が接続されていません。");
    return gateway;
  }

  sendPortrait(...args) { return this.requireGateway().sendPortrait(...args); }
  sendPortraitFrame(...args) { return this.requireGateway().sendPortraitFrame(...args); }
  sendScene(...args) { return this.requireGateway().sendScene(...args); }
  async setDeviceState(...args) { return this.requireGateway().setDeviceState(...args); }
  playPcm16(...args) { return this.requireGateway().playPcm16(...args); }

  async stagePcm16(pcm, playback) {
    const gateway = this.requireGateway();
    const staged = await gateway.stagePcm16?.(pcm, playback);
    return staged && { gateway, staged };
  }

  playStagedPcm16(handle, options) {
    if (handle.gateway !== this.activeGateway()) return { interrupted: true };
    return handle.gateway.playStagedPcm16(handle.staged, options);
  }

  async stopPlayback(options) {
    const gateways = [this.wifi, this.serial].filter((gateway) => gateway.status().connected);
    await Promise.all(gateways.map((gateway) => gateway.stopPlayback(options).catch(() => {})));
    return { interrupted: Boolean(gateways.length) };
  }

  finishCurrentCapture() { return this.activeGateway()?.finishCurrentCapture?.(); }
  abortCurrentCapture() { return this.activeGateway()?.abortCurrentCapture?.(); }

  async beginPcm16Playback(sampleRate) {
    const gateway = this.requireGateway();
    const generation = await gateway.beginPcm16Playback(sampleRate);
    return { gateway, generation };
  }

  async writePcm16PlaybackChunk(pcm, session) {
    if (!session?.gateway || session.gateway !== this.activeGateway()) return { interrupted: true };
    return session.gateway.writePcm16PlaybackChunk(pcm, session.generation);
  }

  async writePcm16PlaybackBatch(chunks, session) {
    if (!session?.gateway || session.gateway !== this.activeGateway()) return { interrupted: true };
    return session.gateway.writePcm16PlaybackBatch(chunks, session.generation);
  }

  async endPcm16Playback(session) {
    if (!session?.gateway || session.gateway !== this.activeGateway()) return { interrupted: true };
    return session.gateway.endPcm16Playback(session.generation);
  }

  async disconnect() {
    this.enabled = false;
    await Promise.all([
      this.interruptInput(),
      this.serial.configure({ enabled: false }),
      this.wifi.configure({ enabled: false }),
    ]);
  }
}

module.exports = { Rlcd42Hub };
