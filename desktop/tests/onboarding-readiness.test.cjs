// SPDX-License-Identifier: Apache-2.0
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const renderer = fs.readFileSync(path.join(__dirname, "../control.js"), "utf8");
function functionBody(start, end) {
  return renderer.slice(renderer.indexOf("  function " + start + "("), renderer.indexOf("  function " + end + "("));
}

test("first launch offers the next action for the actual Codex account state", () => {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {classList: {toggle() {}}, setAttribute() {}, value: ""});
    return elements.get(id);
  };
  const context = vm.createContext({
    $: element, currentCharacter: () => ({name: "コハク", thumbnailUrl: "preview.png"}),
    localized: ja => ja, syncOnboardingDelivery() {}, syncMissingVoiceNotice() {}, canStartFirstChat: () => true,
    document: {body: {}}, state: {codexAvailable: false},
    accountChecked: false, accountCheckError: "", onboardingLoginPending: false, onboardingLoginStarting: false, codexAccount: null,
    onboardingStep: 0, onboardingMissionStarting: false,
  });
  vm.runInContext(functionBody("syncOnboardingStepAvailability", "syncOnboardingDelivery")
    + functionBody("syncOnboardingReadiness", "syncSupportSummary"), context);
  const refresh = () => context.syncOnboardingReadiness();
  refresh();
  assert.equal(element("#onboardingInstallChoices").hidden, true);
  assert.equal(element("#onboardingLoginButton").hidden, true);
  assert.equal(element("#onboardingNextButton").hidden, true);

  context.accountChecked = true;
  refresh();
  assert.equal(element("#onboardingInstallChoices").hidden, false);
  assert.equal(element("#onboardingLoginButton").textContent, "インストールを再確認");

  context.state.codexAvailable = true;
  refresh();
  assert.equal(element("#onboardingInstallChoices").hidden, true);
  assert.equal(element("#onboardingLoginButton").textContent, "Codexでログイン");
  assert.equal(element("#onboardingSkipButton").hidden, false);
  context.onboardingLoginPending = true;
  refresh();
  assert.equal(element("#onboardingLoginButton").disabled, false);
  assert.equal(element("#onboardingLoginButton").textContent, "ログインに戻る");

  context.onboardingLoginPending = false;
  context.accountCheckError = "offline";
  refresh();
  assert.equal(element("#onboardingCodexDetail").textContent, "offline");
  assert.equal(element("#onboardingLoginButton").disabled, false);
  assert.equal(element("#onboardingLoginButton").textContent, "再確認");

  context.accountCheckError = "";
  context.codexAccount = {signedIn: true};
  refresh();
  assert.equal(element("#onboardingLoginButton").hidden, true);
  assert.equal(element("#onboardingNextButton").disabled, false);
  assert.equal(element("#onboardingNextButton").hidden, false);
  assert.equal(element("#onboardingCustomizeButton").hidden, false);
  assert.equal(element("#onboardingChatForm").hidden, false);
  assert.equal(element("#onboardingNextButton").textContent, "Chatを開く");
  assert.equal(element("#onboardingSkipButton").hidden, true);
});

test("a first message uses the Chat form once, survives a failed setup save, and respects existing drafts", async () => {
  let settle;
  let writes = 0;
  const submissions = [];
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, { value: "", reset() {}, dispatchEvent() {} });
    return elements.get(id);
  };
  const input = element("#chatInput");
  element("#onboardingChatForm").reset = () => { element("#onboardingMessage").value = ""; };
  input.form = {requestSubmit() { submissions.push(input.value); input.value = ""; }};
  const state = {interactionMode: "chat", speechInputProvider: "browser"};
  const ctx = vm.createContext({
    $: element, state, codexAccount: {signedIn: true}, chatBusy: false, localChatSendPending: false,
    realtimeStarting: false, realtimePeerConnection: null, selectedControlWindow: null, chatAttachments: [],
    chatSelectedSkillIds: [], chatSelectedMcpServerIds: [], onboardingFinishing: false,
    localized: ja => ja, syncOnboardingReadiness() {}, syncUi() {}, showPage() {}, setChatHistoryView() {},
    requestAnimationFrame() {}, Event, api: {completeOnboarding() {
      writes++;
      return new Promise((resolve, reject) => { settle = {resolve, reject}; });
    }},
  });
  vm.runInContext(renderer.slice(renderer.indexOf("  function canStartFirstChat("), renderer.indexOf("  async function startOnboardingFirstWork(")), ctx);
  element("#onboardingMessage").value = "はじめまして";
  const attempt = ctx.finishOnboarding("chat", "はじめまして");
  await ctx.finishOnboarding("chat", "はじめまして");
  assert.equal(writes, 1);
  settle.reject(new Error("save failed"));
  await attempt;
  assert.equal(input.value, "");
  assert.equal(element("#onboardingMessage").value, "はじめまして");
  assert.deepEqual(submissions, []);
  const retry = ctx.finishOnboarding("chat", "はじめまして");
  settle.resolve(state);
  await retry;
  assert.deepEqual(submissions, ["はじめまして"]);
  input.value = "書きかけの相談";
  await ctx.finishOnboarding("chat", "違う相談");
  assert.equal(input.value, "書きかけの相談");
  assert.equal(writes, 2);
  input.value = "";
  element("#onboardingMessage").value = "下書きのまま開く";
  const browse = ctx.finishOnboarding("chat");
  settle.resolve(state);
  await browse;
  assert.equal(input.value, "下書きのまま開く");
  assert.equal(submissions.length, 1);
  input.value = "";
  state.speechInputProvider = "realtime";
  assert.equal(ctx.canStartFirstChat(), false);
  state.speechInputProvider = "browser";
  state.interactionMode = "work";
  assert.equal(ctx.canStartFirstChat(), false);
});

test("visiting connection settings or the character generator keeps setup resumable", () => {
  const handlers = new Map();
  const context = vm.createContext({
    $: id => ({id, addEventListener: (_, fn) => handlers.set(id, fn)}),
    onboardingInSettings: false,
    syncOnboarding() {},
    jumpToSettingsTarget(target) { context.destination = target.id; },
  });
  const start = renderer.indexOf("    const visitSetupSetting =");
  vm.runInContext(renderer.slice(start, renderer.indexOf('    $("#onboardingFirstWorkGoal").addEventListener', start)), context);
  for (const [button, destination] of [
    ["#onboardingOpenConnectionButton", "#chatWorkSignInCard"],
    ["#onboardingOpenGeneratorButton", "#avatarGeneratorCard"],
  ]) {
    handlers.get(button)();
    assert.equal(context.destination, destination);
    assert.equal(context.onboardingInSettings, true);
    handlers.get("#resumeOnboardingButton")();
    assert.equal(context.onboardingInSettings, false);
  }
});

test("returning from browser sign-in allows a retry and ignores the previous poll", async () => {
  let click;
  let starts = 0;
  const polls = [], elements = new Map();
  const context = vm.createContext({
    $: id => {
      if (!elements.has(id)) elements.set(id, {addEventListener: (_, fn) => { click = fn; }});
      return elements.get(id);
    },
    state: {codexAvailable:true}, accountCheckError:"", codexAccount:null,
    onboardingLoginStarting:false, onboardingLoginPending:false, loginPollEpoch:0,
    syncOnboardingReadiness() {}, refreshCodexAccount: async () => false,
    api: {startCodexLogin: async () => { starts++; }},
    waitForCodexLogin() { context.loginPollEpoch++; return new Promise(resolve => polls.push(resolve)); },
  });
  const start = renderer.indexOf('    $("#onboardingLoginButton").addEventListener');
  vm.runInContext(renderer.slice(start, renderer.indexOf('    $("#onboardingInstallDesktopButton").addEventListener', start)), context);
  const first = click();
  await new Promise(setImmediate);
  assert.equal(context.onboardingLoginPending, true);
  await click();
  assert.equal(context.onboardingLoginPending, false);
  const retry = click();
  await new Promise(setImmediate);
  polls[0]();
  await first;
  assert.equal(context.onboardingLoginPending, true);
  polls[1]();
  await retry;
  assert.equal(context.onboardingLoginPending, false);
  assert.equal(starts, 2);
});

test("local dictation opt-in requires a ready model, an idle session and the original input mode", () => {
  const main = fs.readFileSync(path.join(__dirname, "../main.cjs"), "utf8");
  const start = main.indexOf('  ipcMain.handle("settings:enableLocalInput"');
  let installed = false;
  const writes = [];
  const ctx = vm.createContext({
    ipcMain: { handle: (_,fn) => { ctx.enable = fn; } },
    assertTrustedSender: sender => assert.equal(sender, "control"),
    mainText: (_,en) => en, activeWorkRunId: "", remoteBusy: false, currentRealtimeClient: () => null,
    streamingSpeechRecognition: { status: () => ({ installed }) },
    preferences: { data: { speechInputProvider: "browser" }, patch: data => writes.push(data) },
    broadcastAppState: () => "changed",
  });
  vm.runInContext(main.slice(start,main.indexOf('  ipcMain.handle("settings:useSystemVoice"',start)),ctx);
  assert.throws(() => ctx.enable("control"), /voice input/);
  installed = true;
  ctx.remoteBusy = true;
  assert.throws(() => ctx.enable("control"), /voice input/);
  ctx.remoteBusy = false;
  ctx.preferences.data.speechInputProvider = "realtime";
  assert.throws(() => ctx.enable("control"), /voice input/);
  ctx.preferences.data.speechInputProvider = "browser";
  assert.equal(ctx.enable("control"), "changed");
  assert.deepEqual(JSON.parse(JSON.stringify(writes)), [{ speechInputProvider: "streaming-local" }]);
});

test("closing the guide while mic permission is pending discards the late stream and preserves text", async () => {
  let grant;
  let stopped = 0;
  const nodes = new Map();
  const $ = id => {
    if (!nodes.has(id)) nodes.set(id, { open: true, hidden: false, dataset:{}, value: "下書き" });
    return nodes.get(id);
  };
  const ctx = vm.createContext({
    $, localized: ja => ja, onboardingStep: 0, previewButton: null, clearTimeout,
    state: { speechInputProvider: "streaming-local", streamingSpeechModel: { installed:true } },
    navigator: { mediaDevices: { getUserMedia: () => new Promise(resolve => { grant = resolve; }) } },
    setStatus: (el, text) => { el.textContent = text; },
  });
  vm.runInContext(renderer.slice(renderer.indexOf("  let firstRecording ="), renderer.indexOf("  function syncMissingVoiceNotice(")),ctx);
  const pending = ctx.toggleFirstMic();
  assert.equal($("#onboardingChatForm").inert,true);
  $("#onboarding").hidden = true;
  ctx.syncFirstVoice();
  grant({ getTracks: () => [{stop() { stopped++; }}] });
  await pending;
  assert.equal(stopped,1);
  assert.equal($("#onboardingMessage").value,"下書き");
  assert.equal($("#onboardingChatForm").inert,false);
});
