// SPDX-License-Identifier: Apache-2.0
const { wireCharacterDevices } = require("./character-device-harness.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const routes = require("../lib/conversation-submit.cjs");
const { StreamingReplyPhrases } = require("../lib/speech-stream.cjs");
const { JevAddressGate } = require("../lib/jev-address-gate.cjs");
const { stackchanVoiceMotion } = require("../lib/stackchan-voice-motion.cjs");

const main = fs.readFileSync(path.join(__dirname, "../main.cjs"), "utf8");

test("a board's mute report only stops its own conversation or speaker", async () => {
  const actions = [];
  const ctx = wireCharacterDevices(vm.createContext({
    diagnosticLog: null, clearTimeout,
    Rlcd42Hub: class { constructor(options) { this.options = options; } },
    rlcd42Profile: () => ({}), stackchanProfile: () => false,
    activeRealtimeTarget: "", broadcastAppState() {}, scheduleRlcd42SceneSync() {},
    esp32InputGate: () => ({ cancel() {} }),
    esp32Interrupt: async () => actions.push(["interrupt", ctx.characterDevice().id]),
    stopRlcd42Speech: async () => actions.push(["stop", ctx.characterDevice().id]),
  }), main);
  vm.runInContext(main.slice(main.indexOf("function createRlcd42Gateway()"),
    main.indexOf("async function configureRlcd42(")), ctx);
  const rlcd = ctx.characterDevice("rlcd42-default");
  const stackchan = ctx.characterDevice("stackchan-default");
  const hub = ctx.withCharacterDevice(rlcd.id, ctx.createRlcd42Gateway);
  stackchan.speechActive = true; // PC preview playback need not own a microphone admission.
  await hub.options.onInput({ event: 7 });
  assert.equal(rlcd.privacyMuted, true);
  assert.deepEqual(actions, []);
  await hub.options.onInput({ event: 8 });
  assert.equal(rlcd.privacyMuted, false);
  assert.deepEqual(actions, []);

  rlcd.speechActive = true;
  await hub.options.onInput({ event: 7 });
  await hub.options.onInput({ event: 7 }); // Firmware periodically repeats its mute state.
  assert.deepEqual(actions, [["stop", rlcd.id]]);
  await hub.options.onInput({ event: 8 });
  const owner = ctx.withCharacterDevice(rlcd.id, () => ctx.admitEsp32Capture("rlcd42"));
  await hub.options.onInput({ event: 7 });
  assert.deepEqual(actions, [["stop", rlcd.id], ["interrupt", rlcd.id]]);
  ctx.releaseEsp32Capture(owner);
});
// Exercise the production wiring with actual client references (including
// null after reset), rather than only precomputed active/conflict booleans.
function routingHarness(overrides = {}) {
  const context = vm.createContext({
    ...routes,
    macComputerSkillClient: null, computerCodexClient: null,
    browserCodexClient: null, workCodexClient: null, codexClient: null,
    openAIClient: null,
    retainedControlSession: null, activeControlSession: null, activeWorkRunId: null, activeRealtimeStarting: false,
    activeRealtimeTarget: "", remoteRealtimeStartReservation: "",
    currentRealtimeClient: () => null,
    turnCoordinator: { snapshot: () => ({ status: "complete" }) },
    diagnosticLog: null,
    ...overrides,
  });
  vm.runInContext(main.slice(main.indexOf("function activeCodexInteractionClient("),
    main.indexOf("function rememberActiveInteractionFollowUp(")), context);
  return context;
}

test("idle Chat stays available before and after resetting the Work client", () => {
  const ctx = routingHarness({ workCodexClient: undefined });
  assert.equal(ctx.normalConversationSubmitRouteForMode("chat"), "new-turn");
  ctx.workCodexClient = { hasActiveTurn: () => false };
  assert.equal(ctx.normalConversationSubmitRouteForMode("chat"), "new-turn");
  ctx.workCodexClient = null;
  assert.equal(ctx.activeNormalInteractionMode(null), "");
  assert.equal(ctx.normalConversationSubmitRouteForMode("chat"), "new-turn");
  assert.equal(ctx.normalConversationSubmitRouteForMode("chat", { capturedSubmitRoute: "new-turn" }), "new-turn");
});

test("retired API conversation does not own or block the conversation route", () => {
  const ctx = routingHarness({ openAIClient: { hasActiveTurn: () => true } });
  assert.equal(ctx.normalConversationSubmitRouteForMode("chat"), "new-turn");
});

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function speechHarness(overrides = {}) {
  const states = [], cancelled = [], spoken = [];
  const gateway = {
    status: () => ({ connected: true, transport: "wifi" }),
    setDeviceState: async (state) => { states.push(state); },
  };
  const ctx = vm.createContext({
    codexCompanion: { state: { enabled: false } },
    companionTransitioning: false,
    ...require("../lib/atom-echo-conversation-route.cjs"),
    StreamingReplyPhrases,
    atomEchoCapture: null, atomEchoRecognizingCapture: null,
    atomEchoTurnGeneration: 0, atomEchoReplyGeneration: 0,
    rlcd42SpeechPhrases: null, stackchanLiveReplyWait: null, rlcd42SpeakerSelected: () => true,
    rlcd42LastDisplayText: "", rlcd42VoiceStage: "", rlcd42LastSceneSignature: "",
    preferences: { data: { interactionMode: "chat", streamingSpeechModelId: "test" } },
    esp32VoiceGateway: () => gateway, esp32VoiceLabel: () => "RLCD", esp32SpeechOutput: () => {},
    stackchanProfile: () => false, rlcd42Profile: () => ({}), stackchanPrivacyMuted: false,
    mainText: (ja) => ja, scheduleRlcd42SceneSync: () => {},
    atomEchoUsesRealtime: () => false,
    normalConversationSubmitRouteForMode: () => "new-turn",
    streamingSpeechRecognition: { status: () => ({ installed: true }), cancel: (id) => cancelled.push(id) },
    startStreamingSpeechSession: async () => ({}),
    stopRlcd42Speech: async () => {},
    finishStreamingSpeechSession: async () => ({ text: "こんにちは" }),
    retainedControlSession: null, handoffReply: require("../lib/control-handoff.cjs").handoffReply,
    jevAddressGate: { check: async () => ({ accepted: true, reason: "bypass" }) },
    handleMascotConversation: async () => ({ text: "返事です" }),
    diagnosticLog: null, setTimeout, clearTimeout, rlcd42SpeechActive: false,
    playRlcd42Speech: async (text) => { spoken.push(text); },
    ...overrides,
  });
  wireCharacterDevices(ctx, main);
  vm.runInContext(main.slice(main.indexOf("function sendEsp32Transcript("), main.indexOf("async function esp32PcmChunk("))
    + main.slice(main.indexOf("function cancelStackchanLiveReplyWait("), main.indexOf("async function esp32Interrupt(")), ctx);
  return { ctx, gateway, states, cancelled, spoken };
}

test("failed recognition startup releases the session and permits retry", async () => {
  const h = speechHarness({ startStreamingSpeechSession: async () => { throw new Error("worker failed"); } });
  await assert.rejects(h.ctx.esp32PttStart("rlcd42"), /worker failed/);
  assert.equal(h.ctx.atomEchoCapture, null);
  assert.equal(h.cancelled.length, 1);
  h.ctx.startStreamingSpeechSession = async () => ({});
  await h.ctx.esp32PttStart("rlcd42");
  assert.equal(h.ctx.rlcd42VoiceStage, "listening");
});

test("StackChan and RLCD take turns without stealing the microphone or reply", async () => {
  const pending = deferred();
  const submitted = deferred();
  const outputs = [];
  const stackchan = "stackchan-default";
  const rlcd = "rlcd42-default";
  const { ctx } = speechHarness({
    handleMascotConversation: () => { submitted.resolve(); return pending.promise; },
    playRlcd42Speech: async () => outputs.push(ctx.characterDevice().id),
    liveCharacterDeviceId: "",
  });
  const start = (id) => ctx.withCharacterDevice(id, () => ctx.esp32PttStart("rlcd42"));
  const end = (id) => ctx.withCharacterDevice(id, () => ctx.esp32PttEnd("rlcd42"));
  await start(stackchan);
  assert.equal(await start(rlcd), false);
  await end(rlcd);
  assert.equal(ctx.atomEchoCapture.admission.deviceId, stackchan);
  const playing = end(stackchan);
  await submitted.promise;
  assert.equal(await start(rlcd), false);
  pending.resolve({ text: "端末向けの返事です" });
  await playing;
  assert.deepEqual(outputs, [stackchan]);
  await start(rlcd);
  await end(rlcd);
  assert.deepEqual(outputs, [stackchan, rlcd]);
});

test("an explicit voice reply to a pending handoff survives the ambient address filter", async () => {
  const requests = [];
  let classifierCalls = 0;
  const { ctx } = speechHarness({
    retainedControlSession: { handoffReady: true },
    finishStreamingSpeechSession: async () => ({ text: "続けて。" }),
    jevAddressGate: { check: async () => { classifierCalls++; return { accepted:false }; } },
    handleMascotConversation: async message => { requests.push(message); return { text: "再開しました" }; },
  });
  for (const pending of [true, false]) {
    ctx.retainedControlSession.handoffReady = pending;
    await ctx.esp32PttStart("rlcd42", { handsfree:true });
    await ctx.esp32PttEnd("rlcd42");
  }
  assert.deepEqual(requests, ["続けて。"]);
  assert.equal(classifierCalls, 1);
});

test("hands-free address detection receives the individual display profile", async () => {
  const sources = [];
  const { ctx } = speechHarness({
    jevAddressGate: { check: async (_text, options) => {
      sources.push([options.source, options.handsfree]);
      return { accepted: false, reason: "uncertain" };
    } },
  });
  for (const id of ["stackchan-default", "rlcd42-default"]) {
    await ctx.withCharacterDevice(id, async () => {
      await ctx.esp32PttStart("rlcd42", { handsfree: true });
      await ctx.esp32PttEnd("rlcd42");
    });
  }
  assert.deepEqual(sources, [["stackchan-default", true], ["rlcd42-default", true]]);
});

test("face-started StackChan captures in living mode accept exact head commands", async () => {
  const classified = [], submitted = [];
  let text, mode = "living", captureMode = "camera-hands-free", conversationGate = true;
  const gate = new JevAddressGate({
    mode: () => mode, enabled: () => true, context: () => "Kohaku",
    classify: async (utterance) => {
      classified.push(utterance);
      return utterance === "こんにちは" ? "greeting" : "uncertain";
    },
  });
  const { ctx, gateway } = speechHarness({
    stackchanProfile: () => true,
    rlcd42Profile: () => ({ captureMode }),
    rlcd42CaptureModeForDevice: (profile) => profile.captureMode,
    rlcd42SpeakerSelected: () => false,
    stackchanGestures: { beginTurn() {}, waitForReply() {} },
    finishStreamingSpeechSession: async () => ({ text }),
    jevAddressGate: gate, stackchanVoiceMotion,
    handleMascotConversation: async (utterance, options) => {
      submitted.push([utterance, stackchanVoiceMotion(utterance, { directed: options.stackchanVoice })?.id]);
      return { text: "了解" };
    },
  });
  gateway.status = () => ({
    connected: true, transport: "wifi",
    capabilities: { camera: { conversationGate }, audio: { handsFree: true } },
  });
  const say = (utterance, options = {}) => ctx.withCharacterDevice("stackchan-default", async () => {
    text = utterance;
    await ctx.esp32PttStart("rlcd42", { handsfree: true, ...options });
    await ctx.esp32PttEnd("rlcd42");
  });
  await say("右向いて");
  await say("回って");
  await say("みぎむいて");
  await say("まわって");
  await say("こんにちは");
  await say("右向いてと言って");
  await say("回って", { voiceInterruption: true });
  captureMode = "hands-free";
  await say("右向いて");
  captureMode = "camera-hands-free";
  conversationGate = false;
  await say("回って");
  conversationGate = true;
  mode = "strict";
  await say("右向いて");
  assert.deepEqual(submitted, [
    ["右向いて", 8], ["回って", 11], ["みぎむいて", 8], ["まわって", 11], ["こんにちは", undefined],
  ]);
  assert.deepEqual(classified, ["こんにちは", "右向いてと言って", "回って", "右向いて", "回って", "右向いて"]);
});

test("playback failure returns to idle and permits the next utterance", async () => {
  let recover;
  const h = speechHarness({
    setTimeout: (fn) => { recover = fn; return {}; }, clearTimeout: () => {},
    playRlcd42Speech: async () => { throw new Error("AUDIO_CHUNK timeout"); },
  });
  await h.ctx.esp32PttStart("rlcd42");
  await assert.rejects(h.ctx.esp32PttEnd("rlcd42"), /AUDIO_CHUNK/);
  assert.equal(h.ctx.rlcd42VoiceStage, "playback-error");
  recover();
  assert.equal(h.ctx.rlcd42VoiceStage, "");
  assert.equal(h.states.at(-1), "idle");
  await h.ctx.esp32PttStart("rlcd42");
  recover();
  assert.equal(h.ctx.rlcd42VoiceStage, "listening");
});

test("interrupt during startup cannot resurrect a recording", async () => {
  const start = deferred();
  const h = speechHarness({ startStreamingSpeechSession: () => start.promise });
  const pending = h.ctx.esp32PttStart("rlcd42");
  h.ctx.invalidateEsp32SpeechInput();
  start.resolve({});
  await pending;
  assert.equal(h.ctx.atomEchoCapture, null);
  assert.equal(h.states.includes("listening"), false);
  assert.ok(h.cancelled.length);
});

test("thinking-state transport failure still cleans up recognition", async () => {
  const h = speechHarness();
  await h.ctx.esp32PttStart("rlcd42");
  h.gateway.setDeviceState = async () => { throw new Error("disconnected"); };
  await assert.rejects(h.ctx.esp32PttEnd("rlcd42"), /disconnected/);
  assert.equal(h.ctx.atomEchoCapture, null);
  assert.equal(h.ctx.atomEchoRecognizingCapture, null);
  assert.equal(h.cancelled.length, 1);
});

test("late cancelled STT failure cannot overwrite a newer recording", async () => {
  const recognition = deferred();
  const h = speechHarness({ finishStreamingSpeechSession: () => recognition.promise });
  await h.ctx.esp32PttStart("rlcd42");
  const pending = h.ctx.esp32PttEnd("rlcd42");
  await Promise.resolve();
  assert.ok(h.ctx.atomEchoRecognizingCapture);
  h.ctx.invalidateEsp32SpeechInput();
  await h.ctx.esp32PttStart("rlcd42");
  recognition.reject(new Error("cancelled old worker"));
  await pending;
  assert.equal(h.ctx.rlcd42VoiceStage, "listening");
  assert.ok(h.ctx.atomEchoCapture);
  assert.equal(h.states.includes("error"), false);
});

test("duplicate PTT cannot orphan the active session", async () => {
  const h = speechHarness();
  await h.ctx.esp32PttStart("rlcd42");
  const capture = h.ctx.atomEchoCapture;
  await assert.rejects(h.ctx.esp32PttStart("rlcd42"));
  assert.equal(h.ctx.atomEchoCapture, capture);
});

test("follow-up recording preserves the original device answer owner", async () => {
  const answer = deferred();
  const submitted = deferred();
  const h = speechHarness({ handleMascotConversation: () => { submitted.resolve(); return answer.promise; } });
  await h.ctx.esp32PttStart("rlcd42");
  const pending = h.ctx.esp32PttEnd("rlcd42");
  // Let state update and recognition finish before the next PTT press.
  await submitted.promise;
  h.ctx.normalConversationSubmitRouteForMode = () => "follow-up";
  h.ctx.handleMascotConversation = async () => ({ followUp: true });
  await h.ctx.esp32PttStart("rlcd42");
  await h.ctx.esp32PttEnd("rlcd42");
  answer.resolve({ text: "追加入力込みの返事" });
  await pending;
  assert.deepEqual(h.spoken, ["追加入力込みの返事"]);
  assert.equal(h.ctx.rlcd42VoiceStage, "");
});

test("production routing respects real Chat, Work and Live owners", () => {
  const ctx = routingHarness({ workCodexClient: { hasActiveTurn: () => true } });
  assert.equal(ctx.normalConversationSubmitRouteForMode("chat"), "busy");
  assert.equal(ctx.normalConversationSubmitRouteForMode("work"), "follow-up");
  ctx.workCodexClient = null;
  ctx.codexClient = { hasActiveTurn: () => true };
  assert.equal(ctx.normalConversationSubmitRouteForMode("work"), "busy");
  assert.equal(ctx.normalConversationSubmitRouteForMode("chat"), "follow-up");
  ctx.activeRealtimeTarget = "rlcd42";
  assert.equal(ctx.normalConversationSubmitRouteForMode("chat"), "active-live");
});

test("interrupt targets the active client, not an idle browser/computer client", async () => {
  const interrupted = [];
  const ctx = routingHarness({
    macComputerSkillClient: { hasActiveTurn: () => false, interruptActiveTurn: async () => { interrupted.push("idle"); return false; } },
    codexClient: { hasActiveTurn: () => true, interruptActiveTurn: async () => { interrupted.push("chat"); return true; } },
    preferences: { data: { backend: "codex" } },
  });
  vm.runInContext(main.slice(main.indexOf("async function interruptActiveInteraction("), main.indexOf("function activeCodexInteractionClient(")), ctx);
  assert.equal((await ctx.interruptActiveInteraction()).interrupted, true);
  assert.deepEqual(interrupted, ["chat"]);
});

test("MCP prewarm never replaces the client of an active conversation", async () => {
  let callback, replacements = 0;
  const ctx = vm.createContext({
    codexCompanion: { state: { enabled: false } }, companionTransitioning: false,
    mcpPrewarmTimer: null, clearTimeout: () => {}, setTimeout: (fn) => { callback = fn; },
    preferences: { data: { backend: "codex", interactionMode: "chat" } }, codexCommand: "codex",
    effectiveMcpServerIds: () => ["test"], quitting: false, activeWorkRunId: null,
    activeCodexInteractionClient: () => ({}), activeRealtimeStarting: false, currentRealtimeClient: () => null,
    ensureConversationCodexClient: () => { replacements++; return { ensureMcpServersReady: async () => [] }; },
    diagnosticLog: null,
  });
  vm.runInContext(main.slice(main.indexOf("function scheduleMcpPrewarm("), main.indexOf("async function refreshCodexInstallation(")), ctx);
  ctx.scheduleMcpPrewarm();
  await callback();
  assert.equal(replacements, 0);
  ctx.activeCodexInteractionClient = () => null;
  ctx.scheduleMcpPrewarm();
  await callback();
  assert.equal(replacements, 1);
  ctx.codexCompanion.state.enabled = true;
  await callback();
  assert.equal(replacements, 1, "Companion must not prewarm a second client");
});

test("playback failure is distinct from recognition failure and retains the reply", async () => {
  const h = speechHarness({ playRlcd42Speech: async () => { throw new Error("speaker disconnected"); } });
  await h.ctx.esp32PttStart("rlcd42");
  await assert.rejects(h.ctx.esp32PttEnd("rlcd42"), /speaker disconnected/);
  assert.equal(h.ctx.rlcd42VoiceStage, "playback-error");
  assert.equal(h.ctx.rlcd42LastDisplayText, "返事です");
  assert.equal(h.ctx.atomEchoRecognizingCapture, null);
});

test("a cancelled device turn returns to idle without showing a recovery error", async () => {
  const h = speechHarness({ handleMascotConversation: async () => {
    throw Object.assign(new Error("Stopped"), { code: "CODEX_TURN_INTERRUPTED" });
  } });
  await h.ctx.esp32PttStart("rlcd42");
  await h.ctx.esp32PttEnd("rlcd42");
  assert.equal(h.ctx.rlcd42VoiceStage, "");
  assert.equal(h.ctx.atomEchoRecognizingCapture, null);
  assert.equal(h.spoken.length, 0);
});

test("repeated recognition failures and successful retries leave no capture owner", async () => {
  const h = speechHarness();
  for (let index = 0; index < 50; index++) {
    h.ctx.finishStreamingSpeechSession = async () => ({ text: index % 2 ? "こんにちは" : "" });
    await h.ctx.esp32PttStart("rlcd42");
    if (index % 2) await h.ctx.esp32PttEnd("rlcd42");
    else await assert.rejects(h.ctx.esp32PttEnd("rlcd42"), /聞き取れません/);
    assert.equal(h.ctx.atomEchoCapture, null);
    assert.equal(h.ctx.atomEchoRecognizingCapture, null);
  }
  assert.equal(h.spoken.length, 25);
  assert.equal(h.cancelled.length, 25);
});

test("interrupted device reply never starts late playback", async () => {
  const answer = deferred(), submitted = deferred();
  const h = speechHarness({ handleMascotConversation: () => { submitted.resolve(); return answer.promise; } });
  await h.ctx.esp32PttStart("rlcd42");
  const pending = h.ctx.esp32PttEnd("rlcd42");
  await submitted.promise;
  h.ctx.invalidateEsp32SpeechInput();
  answer.resolve({ text: "古い返事" });
  await pending;
  assert.equal(h.spoken.length, 0);
});

for (const board of ["StackChan", "RLCD 4.2"]) {
  test(`${board} starts a completed Chat phrase early and never replays the full reply`, async () => {
    const first = deferred(), answer = deferred();
    const heard = [];
    let starts = 0;
    const h = speechHarness({
      stackchanProfile: () => board === "StackChan",
      stackchanGestures: { beginTurn() {}, waitForReply() {}, reset() {} },
      RLCD42_TTS_OWNER_ID: "stackchan",
      handleMascotConversation: async (_text, { onReplyText }) => {
        onReplyText("川沿いを散歩");
        assert.equal(starts, 0);
        onReplyText("川沿いを散歩したよ。");
        await answer.promise;
        const text = "川沿いを散歩したよ。また一緒に行こうね";
        onReplyText(text, { final: true });
        return { text };
      },
      playRlcd42Speech: async (_text, _owner, { phrases }) => {
        starts++;
        for await (const phrase of phrases) {
          heard.push(phrase);
          first.resolve();
        }
        return { spoken: true };
      },
    });
    await h.ctx.esp32PttStart("rlcd42");
    const spoken = h.ctx.esp32PttEnd("rlcd42");
    await first.promise;
    assert.deepEqual(heard, ["川沿いを散歩したよ。"]);
    answer.resolve();
    await spoken;
    assert.equal(starts, 1);
    assert.deepEqual(heard, ["川沿いを散歩したよ。", "また一緒に行こうね"]);
  });

  test(`${board} routes a waiting filler and the answer through one speaker queue`, async () => {
    const fillerPlayed = deferred();
    const supplyAnswer = deferred();
    const heard = [];
    let starts = 0;
    const h = speechHarness({
      stackchanProfile: () => board === "StackChan",
      stackchanGestures: { beginTurn() {}, waitForReply() {} },
      RLCD42_TTS_OWNER_ID: "device",
      handleMascotConversation: async (_text, { onDeviceFiller, onReplyText }) => {
        assert.equal(onDeviceFiller("ちょっと考えるね。"), true);
        await supplyAnswer.promise;
        onReplyText("この道をまっすぐだよ。", { final: true });
        assert.equal(onDeviceFiller("もう少し考えるね。", { progress: true }), false);
        return { text: "この道をまっすぐだよ。" };
      },
      playRlcd42Speech: async (_text, _owner, { phrases }) => {
        starts++;
        for await (const entry of phrases) {
          heard.push(entry.filler ? entry.value : entry);
          if (entry.filler) {
            await phrases.prepareFiller(async () => ({}));
            fillerPlayed.resolve();
          }
        }
        return { spoken: true };
      },
    });
    await h.ctx.esp32PttStart("rlcd42");
    const pending = h.ctx.esp32PttEnd("rlcd42");
    await fillerPlayed.promise;
    supplyAnswer.resolve();
    await pending;
    assert.equal(starts, 1);
    assert.deepEqual(heard, ["ちょっと考えるね。", "この道をまっすぐだよ。"]);
  });
}

test("late synthesis cannot replace the active RLCD stream cancellation handle", async () => {
  const oldSynthesis = deferred(), oldStarted = deferred(), playback = deferred(), playing = deferred();
  const cancelled = [];
  const ctx = vm.createContext({
    esp32SpeechOutput: () => {},
    speechCpp: { cancelOwner() {} },
    RLCD42_TTS_OWNER_ID: "rlcd", rlcd42SpeechGeneration: 0, atomEchoReplyGeneration: 0,
    rlcd42PlaybackCaption: "", syncRlcd42Scene: async () => {},
    stackchanProfile: () => false, rlcd42Profile: () => ({}),
    publishSpeechCaption: () => {}, scheduleRlcd42SceneSync: () => {},
    rlcd42SpeechActive: false, rlcd42SpeechStream: null, rlcd42SpeechPhrases: null,
    configuredSpeechText: (text) => text, rlcd42SpeakerSelected: () => true,
    characterTtsSettings: () => ({ provider: "local" }), activeCharacter: () => ({ id: "test" }),
    synthesizeConfiguredTts: (text) => {
      if (text === "old") { oldStarted.resolve(); return oldSynthesis.promise; }
      return { audioDataUrls: ["new-audio"], streamId: "new-stream" };
    },
    cancelIrodoriTtsStream: (id) => cancelled.push(id),
    rlcd42Gateway: {
      status: () => ({ connected: true, capabilities: { audio: { playback: true } } }),
      stopPlayback: async () => {},
      playPcm16: () => { playing.resolve(); return playback.promise; },
    },
    decodePcmWaveDataUrl: () => ({ samples: [1], sampleRate: 16000 }),
    resamplePcm16: (samples) => samples, processAtomEchoPcm16: (samples) => samples,
    rlcd42OutputProfile: () => ({}), mainText: (ja) => ja, diagnosticLog: null,
    waitForEsp32PlaybackSlot: async (isCurrent) => isCurrent(),
  });
  wireCharacterDevices(ctx, main);
  vm.runInContext(main.slice(main.indexOf("async function stopRlcd42Speech("), main.indexOf("async function esp32PttEnd(")), ctx);
  const old = ctx.playRlcd42Speech("old");
  await oldStarted.promise;
  const current = ctx.playRlcd42Speech("new");
  await playing.promise;
  oldSynthesis.resolve({ audioDataUrls: ["old-audio"], streamId: "old-stream" });
  assert.equal((await old).interrupted, true);
  assert.equal(ctx.rlcd42SpeechStream.id, "new-stream");
  await ctx.stopRlcd42Speech();
  assert.ok(cancelled.includes("new-stream"));
  playback.resolve({ interrupted: true });
  await current;
});

test("speaker waits for input and abandons speech on cancellation or timeout", async () => {
  let current = true, tick;
  const ctx = vm.createContext({
    atomEchoCapture: {}, atomEchoRecognizingCapture: null,
    setTimeout: (fn) => { tick = fn; }, Date,
  });
  vm.runInContext(main.slice(main.indexOf("async function waitForEsp32PlaybackSlot("), main.indexOf("async function playAtomEchoSpeech(")), ctx);
  const waiting = ctx.waitForEsp32PlaybackSlot(() => current);
  ctx.atomEchoCapture = null;
  tick();
  assert.equal(await waiting, true);
  ctx.atomEchoRecognizingCapture = {};
  const cancelled = ctx.waitForEsp32PlaybackSlot(() => current);
  current = false;
  tick();
  assert.equal(await cancelled, false);
  assert.equal(await ctx.waitForEsp32PlaybackSlot(() => true, 0), false);
});

test("overlong StackChan audio clears the listening state and tells the device to stop capture", async () => {
  const trace = [];
  const ctx = vm.createContext({
    atomEchoTurnGeneration: 1,
    atomEchoCapture: { deviceKind: "rlcd42", admission: { deviceId: "rlcd42-default" }, generation: 1, samples: 480000, mode: "standard", sessionId: "noise",
      gateway: {
        abortCurrentCapture: async () => trace.push("abort-device"),
        setDeviceState: async (state) => trace.push(state),
      },
    },
    esp32InputGate: () => ({ cancel: () => trace.push("gate") }),
    clearTimeout,
    streamingSpeechRecognition: { cancel: (id) => trace.push(id) },
    rlcd42VoiceStage: "listening", rlcd42LastSceneSignature: "prior",
    scheduleRlcd42SceneSync: () => trace.push("scene"), mainText: ja => ja,
    pcm16Samples: () => [0],
  });
  wireCharacterDevices(ctx, main);
  vm.runInContext(main.slice(main.indexOf("async function releaseOverlongDeviceCapture("),
    main.indexOf("async function waitForEsp32PlaybackSlot(")), ctx);
  await assert.rejects(ctx.esp32PcmChunk(Buffer.alloc(2)), /30/);
  assert.equal(ctx.atomEchoCapture, null);
  assert.equal(ctx.rlcd42VoiceStage, "");
  assert.deepEqual(trace, ["gate", "noise", "scene", "abort-device", "idle"]);
});

test("follow-up promoted to a new turn supersedes the old device answer", async () => {
  const oldAnswer = deferred(), submitted = deferred();
  const h = speechHarness({ handleMascotConversation: () => { submitted.resolve(); return oldAnswer.promise; } });
  await h.ctx.esp32PttStart("rlcd42");
  const old = h.ctx.esp32PttEnd("rlcd42");
  await submitted.promise;
  h.ctx.normalConversationSubmitRouteForMode = () => "follow-up";
  await h.ctx.esp32PttStart("rlcd42");
  h.ctx.normalConversationSubmitRouteForMode = () => "new-turn";
  h.ctx.handleMascotConversation = async () => ({ text: "次の返事" });
  await h.ctx.esp32PttEnd("rlcd42");
  oldAnswer.resolve({ text: "古い返事" });
  await old;
  assert.deepEqual(h.spoken, ["次の返事"]);
});

test("StackChan listens promptly after confirmed speaker drain and retains echo protection on failure", () => {
  let now = 1000;
  const ctx = vm.createContext({
    Date: { now: () => now }, stackchanProfile: () => true, rlcd42Profile: () => ({}),
    codexCompanion: { state: { enabled: false } },
  });
  wireCharacterDevices(ctx, main);
  vm.runInContext(main.slice(main.indexOf("function esp32SpeechOutput("), main.indexOf("function esp32InputGate(")), ctx);
  ctx.esp32SpeechOutput(true);
  assert.equal(ctx.esp32SpeechSuppressed("rlcd42"), true);
  ctx.esp32SpeechOutput(false, { stackchanDrain: true });
  now += 170;
  assert.equal(ctx.esp32SpeechSuppressed("rlcd42"), false);
  assert.equal(ctx.esp32SpeechSuppressed("atom-echo"), true);
  ctx.esp32SpeechOutput(true);
  ctx.esp32SpeechOutput(false);
  now += 170;
  assert.equal(ctx.esp32SpeechSuppressed("rlcd42"), true);
});

test("StackChan arms the local end detector for hands-free standard TTS and Live", async () => {
  const begun = [];
  const negotiations = [];
  const audio = { captureFinalize: true, captureHostEndpoint: true };
  const ctx = vm.createContext({
    preferences: { data: { maaiVapEnabled: true } },
    maaiVap: { status: () => ({ installed: true }) },
    rlcd42Profile: () => ({ microphoneEnabled: true }),
    stackchanProfile: () => true,
    rlcd42CaptureModeForDevice: () => "hands-free",
    stackchanPrivacyMuted: false,
    rlcd42LiveAudioRoute: { active: () => false },
    rlcd42Gateway: {
      status: () => ({ capabilities: { audio } }),
      activeGateway: () => ({ useHostCaptureEndpoint(sequence) { negotiations.push(sequence); return true; } }),
    },
    atomEchoUsesRealtime: () => false,
    warmCharacterDeviceStandardVoice() {},
    esp32InputGate: () => ({ begin: (options) => begun.push(options) }),
  });
  wireCharacterDevices(ctx, main);
  vm.runInContext(main.slice(main.indexOf("async function esp32InputStart("), main.indexOf("function pcm16Samples(")), ctx);
  await ctx.esp32InputStart("rlcd42", { sequence: 1024 });
  ctx.atomEchoUsesRealtime = () => true;
  await ctx.esp32InputStart("rlcd42");
  await ctx.esp32InputStart("rlcd42", { manual: true });
  ctx.atomEchoUsesRealtime = () => false;
  audio.captureHostEndpoint = false;
  await ctx.esp32InputStart("rlcd42", { sequence: 8 });
  assert.deepEqual(begun.map(({ bypass, handsfree, localEndpoint, adaptiveEndpoint }) => [bypass, handsfree, localEndpoint, adaptiveEndpoint]),
    [[false, true, true, true], [false, true, true, false], [true, false, false, false], [false, true, true, false]]);
  assert.equal(await begun[0].negotiateEndpoint(), true);
  assert.deepEqual(negotiations, [1024]);
  assert.equal(begun[0].turnEngine, ctx.maaiVap);
  assert.ok(begun.slice(1).every(options => !options.turnEngine));
  audio.tapHostVad = true;
  ctx.diagnosticLog = null;
  await ctx.esp32InputStart("rlcd42", { tap: true, manual: true });
  assert.equal(begun.at(-1).turnEngine, ctx.maaiVap);
  ctx.stackchanProfile = () => false;
  const commands = [];
  await ctx.esp32InputStart("rlcd42", { captureControl: async op => commands.push(op) });
  assert.equal(begun.at(-1).turnEngine, ctx.maaiVap);
  await begun.at(-1).negotiateEndpoint();
  assert.deepEqual(commands, [2]);
});

test("a missed StackChan display state ACK does not abort an accepted capture", async () => {
  const h = speechHarness({
    stackchanProfile: () => true,
    stackchanGestures: { beginTurn() {}, waitForReply() {} },
  });
  h.gateway.setDeviceState = async () => { throw new Error("display ACK missing"); };
  await h.ctx.esp32PttStart("rlcd42");
  assert.equal(h.ctx.atomEchoCapture?.mode, "standard");
  await h.ctx.esp32PttEnd("rlcd42");
  assert.deepEqual(h.spoken, ["返事です"]);
});
