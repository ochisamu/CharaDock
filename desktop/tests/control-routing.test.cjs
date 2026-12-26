// SPDX-License-Identifier: Apache-2.0
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const browser = require("../lib/browser-permission.cjs");
const computer = require("../lib/computer-use-intent.cjs");
const { commandControlRequest, explicitControlInstruction } = require("../lib/english-control-intent.cjs");

const source = fs.readFileSync(path.join(__dirname, "../main.cjs"), "utf8");
function functionSource(name) {
  const match = source.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, "m"));
  assert.ok(match, name);
  return match[0];
}

// Exercise the application's conversation coordinator without starting a model
// or sending input to the developer's foreground window.
function coordinator(computerBrowserControlEnabled, mode) {
  const nothing = () => {};
  const context = vm.createContext({
    stackchanInfrared: {actions: []},
    ...require("../lib/control-handoff.cjs"), ...require("../lib/control-route.cjs"),
    desktopExecutable: () => null, DESKTOP_TOOLS: [],
    mainText: (ja) => ja, AbortController, clearTimeout, ...browser, ...computer, commandControlRequest, explicitControlInstruction, randomBytes: require("node:crypto").randomBytes,
    preferences: { data: { computerBrowserControlEnabled, backend: "codex", interactionMode: mode } },
    process: { platform: "win32" }, stackchanVoiceMotion: nothing, jevEnabled: () => false,
    normalizeTurnSkillIds: () => [], normalizeTurnMcpServerIds: () => [], messageExplicitlyRequestsMcp: () => false,
    currentScreenShareRequest: nothing, screenShareConversationAction: nothing, publicRemoteApproval: nothing,
    pendingScreenShare: null, activeControlSession: null, retainedControlSession: null,
    currentControlAuthorization: nothing, revokeControlAuthorization: nothing, retainControlSession: nothing,
    refreshControlIndicator: nothing, scheduleRlcd42SceneSync: nothing, publishRemoteState: nothing, interfaceLanguage: () => "ja",
    screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }), getDisplayNearestPoint: () => ({ id: 1 }) },
    TOOL_AUTHORIZATION_TTL_MS: 300000,
    sendChatMessage: (_message, options) => options.browserSession?.surface || "chat",
  });
  const names = ["configuredBrowserSites", "classifyControlRoute", "handleMascotConversation", "runControlTurn", "dispatchControlTool", "answerControlHandoff"];
  vm.runInContext(names.map(functionSource).join("\n"), context);
  return context;
}

for (const mode of ["chat", "work"]) {
  for (const [kind, message] of [["computer", "Windowsの設定画面を開いて"], ["browser", "ブラウザで https://example.com を開いて"]]) {
    test(`${mode} ${kind} requires the settings grant and never prompts at runtime`, async () => {
      await assert.rejects(coordinator(false, mode).handleMascotConversation(message), /設定/);
      assert.equal(await coordinator(true, mode).handleMascotConversation(message), kind);
      await assert.rejects(coordinator(true, mode).handleMascotConversation(message, { requireSecureApproval: true }), /HTTPS/);
    });
  }
}

test("spoken storefront requests start a fresh page without a URL or existing tab", async () => {
  for (const mode of ["chat", "work"]) {
    const session = coordinator(true, mode);
    session.sendChatMessage = (_, { browserSession }) => browserSession;
    for (const text of ["アマゾンを開いてシェーバーのセール製品をさがして", "楽天市場でセール商品を価格順に並べ替えて", "ブラウザーで今日のセールを検索して"]) {
      const result = await session.handleMascotConversation(text);
      assert.equal(result.surface, "browser", text);
      assert.equal(result.freshBrowserPage, true);
    }
    assert.equal((await session.handleMascotConversation("さっきの注文ページを見て")).freshBrowserPage, false);
  }
  for (const text of ["アマゾンの歴史を調べて", "アマゾンを開かずにセールを調べて"]) {
    assert.equal(await coordinator(true, "chat").handleMascotConversation(text), "chat");
  }
});

test("public research uses the ordinary search-capable turn even after a browser task", async () => {
  for (const mode of ["chat", "work"]) {
    for (const enabled of [true, false]) {
      const session = coordinator(enabled, mode);
      if (enabled) session.currentControlAuthorization = () => ({surface:"browser",lastPersonalTab:"one"});
      for (const text of ["アマゾンのセールを調べて", "楽天市場のクーポンを見て", "Amazonと楽天市場のシェーバーの価格を比較して",
        "複数サイトで価格を調べて", "続けてWeb検索して公式サイトの発表を調べて", "今日の名古屋のニュースを調べて", "ゲーミングPCのセールを探して", "Amazon.co.jpのセールを調べて",
        "Search the web for deals on amazon.co.jp", "さっきのページの評判をウェブで調べて"]) {
        assert.equal(await session.handleMascotConversation(text), "chat", text);
      }
    }
  }
});

test("conversations about control do not start operating the PC", async () => {
  const session = coordinator(false, "chat");
  for (const message of ["ブラウザ操作できなくなった", "Windowsの操作方法を教えて", "ブラウザを開いてほしくない", "How do I open a browser?"]) {
    assert.equal(await session.handleMascotConversation(message), "chat", message);
  }
});

test("a follow-up from plain LAN cannot reuse a completed computer turn", async () => {
  const session = coordinator(true, "work");
  session.currentControlAuthorization = () => ({ id: "previous", surface: "computer", active: false });
  await assert.rejects(session.handleMascotConversation("続けてそのボタンを押して", { requireSecureApproval: true }), /HTTPS/);
});

test("an active browser turn keeps its owner through a follow-up and can be stopped", async () => {
  const session = coordinator(false, "chat");
  const browserSession = { active: true };
  session.activeControlSession = browserSession;
  let interruptions = 0;
  session.mainText = (japanese) => japanese;
  session.activeCodexInteractionClient = () => ({ interruptActiveTurn: () => ++interruptions });
  session.revokeControlAuthorization = () => { session.activeControlSession = null; };
  await session.handleMascotConversation("続けてそのリンクを開いて");
  assert.equal(session.activeControlSession, browserSession);
  await session.handleMascotConversation("ブラウザ操作は終わり");
  assert.equal(session.activeControlSession, null);
  assert.equal(interruptions, 1);
});

test("one turn moves between browser and computer in both directions, re-observing each surface", async () => {
  const context = coordinator(true, "chat");
  const calls = [];
  context.handleComputerToolCall = (session, params) => { calls.push(params.tool); assert.equal(session.snapshot, null); };
  context.handleBrowserToolCall = (session, params) => { calls.push(params.tool); assert.equal(session.browserRefsInvalid, true); };
  context.sendChatMessage = (_, { browserSession }) => {
    context.dispatchControlTool(browserSession, { tool: "computer_view" });
    context.dispatchControlTool(browserSession, { tool: "browser_read_page" });
    context.preferences.data.computerBrowserControlEnabled = false;
    assert.throws(() => context.dispatchControlTool(browserSession, { tool: "computer_click" }), /終了/);
  };
  await context.handleMascotConversation("ブラウザでリンクを開いて、結果をメモ帳に転記して");
  assert.deepEqual(calls, ["computer_view", "browser_read_page"]);
});

test("command-line requests require the two settings grants and recognize instructions in either language", async () => {
  const session = coordinator(true, "chat");
  for (const instruction of ["コマンドラインで prices.csv を確認して", "コマンドラインで売上を集計して", "Run a PowerShell command to calculate the total"]) {
    session.preferences.data.controlShellEnabled = false;
    await assert.rejects(session.handleMascotConversation(instruction), /コマンドライン/);
    session.preferences.data.controlShellEnabled = true;
    assert.equal(await session.handleMascotConversation(instruction), "command");
    await assert.rejects(session.handleMascotConversation(instruction, { requireSecureApproval: true }), /HTTPS/);
  }
  assert.equal(await session.handleMascotConversation("コマンドラインの使い方について"), "chat");
  assert.equal(await session.handleMascotConversation("How do I run a PowerShell command?"), "chat");
});

test("a paired LAN client can use the settings grant and cannot enable it through a message", async () => {
  const options = { pairedControl: true, requireSecureApproval: true };
  const text = "PCのウィンドウを開いて";
  await assert.rejects(coordinator(false, "chat").handleMascotConversation(text, options), /設定/);
  assert.equal(await coordinator(true, "chat").handleMascotConversation(text, options), "computer");
});

test("resume consumes one specific pause, preserves its goal, and starts with fresh refs", async () => {
  const ctx = coordinator(true, "chat");
  let invalidations = 0;
  const old = { id: "original", goal: "save the reference", surface: "computer", active: false, handoffReady: true,
    handoff: { id: "paused", question: "Open the target", progress: "Number already read" },
    nativeDesktop: { invalidateRefs() { invalidations++; } } };
  ctx.retainedControlSession = old;
  ctx.currentControlAuthorization = () => ctx.retainedControlSession;
  ctx.sendChatMessage = (_, { browserSession }) => {
    assert.equal(browserSession, old);
    assert.equal(browserSession.resumeNote.goal, "save the reference");
    assert.equal(browserSession.resumeNote.progress, "Number already read");
    return { text: "saved" };
  };
  await assert.rejects(ctx.answerControlHandoff("stale", "approve", {}), /終了/);
  assert.equal((await ctx.handleMascotConversation("ちょっと待って")).permissionRequest.id, "paused");
  assert.equal((await ctx.handleMascotConversation("終わった、続けてください")).text, "saved");
  assert.equal(invalidations, 1);
  await assert.rejects(ctx.answerControlHandoff("paused", "approve", {}), /終了/);
});

test("retry can rebind a closed window while preserving the goal, MCP selection and attachments", async () => {
  const ctx = coordinator(true, "work");
  const file = { name: "invoice.pdf", path: "invoice.pdf" };
  const selectedWindow = { title: "Reopened", id: "new" };
  const old = { id: "task", goal: "file the invoice", surface: "computer", active: false, handoffReady: true,
    selectionObserved: true, selectedWindow: { id: "closed" }, handoff: { id: "pause", progress:"checked" },
    turnInputs: { localAttachments:[file], selectedMcpServerIds:["rates"] } };
  ctx.retainedControlSession = old; ctx.currentControlAuthorization = () => old;
  ctx.sendChatMessage = (_, options) => {
    assert.equal(options.browserSession.selectedWindow, selectedWindow);
    assert.equal(options.browserSession.selectionObserved, false);
    assert.equal(options.browserSession.resumeNote.goal, "file the invoice");
    assert.equal(options.localAttachments[0], file); assert.equal(options.selectedMcpServerIds[0], "rates");
    return { text: "done" };
  };
  assert.equal((await ctx.answerControlHandoff("pause","approve",{ selectedWindow, localAttachments:[], selectedMcpServerIds:[] })).text,"done");
});

test("an interrupted control session does not offer a retry, while unreachable sites do", async () => {
  const ctx = coordinator(true, "chat");
  ctx.sendChatMessage = async (_, { browserSession }) => { browserSession.active = false; throw new Error("net::ERR_CONNECTION_REFUSED"); };
  const paused = await ctx.handleMascotConversation("ブラウザで https://example.com を開いて");
  assert.equal(paused.permissionRequest.reason, "failure");
  const stopped = coordinator(true, "chat");
  stopped.sendChatMessage = async () => { throw new Error("turn interrupted"); };
  await assert.rejects(stopped.handleMascotConversation("PCのアプリを開いて"), /interrupted/);
});

test("explicit continuation reuses the second permitted site but starts fresh on a new site", async () => {
  const runtime = coordinator(true, "work");
  runtime.sendChatMessage = (_, { browserSession }) => browserSession.id;
  const run = (url, previous) => runtime.runControlTurn(url, "browser", {}, previous);
  const id = await run("Open https://portal.test and https://support.test");
  const previous = runtime.retainedControlSession;
  assert.equal(await run("Continue on https://support.test", previous), id);
  assert.notEqual(await run("Continue on https://separate.test", previous), id);
});

test("Link binds additional instructions to the observed mode and turn", async () => {
  const work = { activeTurnId: "job-A" }, runtime = vm.createContext({
    workCodexClient: work, browserCodexClient: null, activeControlSession: null, retainedControlSession: null,
    preferences: { data: { remoteWorkEnabled: false, backend:"codex" } }, activeCodexInteractionClient: () => work,
    currentRealtimeClient: () => null, validWorkDirectory: () => "/work", mainText: (_, en) => en,
    steerActiveInteraction: (_, options) => options.expectedTurnId,
  });
  vm.runInContext([functionSource("remoteFollowUpTarget"), functionSource("sendRemoteMessage")].join("\n"), runtime);
  const send = (mode, turnId) => runtime.sendRemoteMessage({ message:"Continue", secureActionsAllowed:true, followUp:true, mode, turnId });
  assert.equal(runtime.remoteFollowUpTarget(), null);
  await assert.rejects(send("chat", "job-A"), /changed/);
  runtime.preferences.data.remoteWorkEnabled = true;
  assert.equal(await send("work", "job-A"), "job-A");
  work.activeTurnId = "job-B";
  await assert.rejects(send("work", "job-A"), /changed/);
  await assert.rejects(send("chat", "job-B"), /changed/);
});

test("a failed checkpoint write leaves the handoff visible and resumable", async t => {
  const runtime = coordinator(true, "work");
  const temp = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "checkpoint-write-"));
  t.after(() => fs.rmSync(temp, { recursive:true, force:true }));
  const file = path.join(temp, "task.json");
  fs.mkdirSync(file + ".new");
  Object.assign(runtime, { fs, diagnosticLog:null, controlCheckpointFile:()=>file, ...require("../lib/control-checkpoint.cjs") });
  vm.runInContext(functionSource("saveControlProgress") + "\n" + functionSource("retainControlSession"), runtime);
  runtime.sendChatMessage = (_, { browserSession }) => {
    browserSession.handoff = { id:"waiting", question:"Select a file.", detail:"" };
    return {};
  };
  const result = await runtime.runControlTurn("Open file", "computer", {});
  assert.equal(runtime.retainedControlSession.handoffReady, true);
  assert.equal(result.permissionRequest.id, "waiting");
  assert.match(result.text, /保存/);
});

test("Link refreshes the final output when completion races an older read", async () => {
  const remote = fs.readFileSync(path.join(__dirname, "../remote/remote.js"), "utf8");
  const part = remote.slice(remote.indexOf("  let shownCommand,"), remote.indexOf("  function applyState(nextState)"));
  const reads = [], nodes = new Map();
  const $ = name => { if (!nodes.has(name)) nodes.set(name, { open:true }); return nodes.get(name); };
  const runtime = vm.createContext({ $, window:{isSecureContext:true}, text:(_,en)=>en, request:()=>new Promise(resolve=>reads.push(resolve)) });
  vm.runInContext(part, runtime);
  const show = job => { runtime.next = job; vm.runInContext("shownCommand=next; renderCommand()", runtime); };
  show({ id:"job", startedAt:1 });
  show({ id:"job", startedAt:1, endedAt:5, status:"failed" });
  reads[0]({ output:"starting" });
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(reads.length, 2);
  reads[1]({ output:"conversion failed" });
  await new Promise(resolve=>setImmediate(resolve));
  assert.match($("#commandSummary").textContent, /failed/);
  assert.equal($("#commandOutput").textContent, "conversion failed");
});

test("two workspaces keep independent bookmarks and an existing profile can resume its legacy file", t => {
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "checkpoint-context-"));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  const lib = require("../lib/control-checkpoint.cjs");
  const data = { characterId:"a", interactionMode:"work", workDirectory:"A", computerBrowserControlEnabled:true };
  const runtime = vm.createContext({ preferences:{ data }, retainedControlSession:null, fs, path, app:{ getPath:()=>dir },
    createHash:require("node:crypto").createHash, ...lib });
  vm.runInContext(functionSource("controlCheckpointFile"), runtime);
  const task = dir => ({ id:"task-"+dir, characterId:"a", mode:"work", workspace:dir, goal:"test", handoff:{id:"card"} });
  const legacy = path.join(dir, "paused-control-task.json");
  lib.saveCheckpoint(legacy, task("A"));
  assert.equal(runtime.controlCheckpointFile(), legacy);
  data.workDirectory = "B";
  const other = runtime.controlCheckpointFile();
  assert.notEqual(other, legacy);
  lib.saveCheckpoint(other, task("B"));
  assert.equal(lib.loadCheckpoint(other, data).id, "task-B");
  data.workDirectory = "A";
  assert.equal(lib.loadCheckpoint(runtime.controlCheckpointFile(), data).id, "task-A");
});
