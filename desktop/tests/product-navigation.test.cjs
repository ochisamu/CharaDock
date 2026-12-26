// SPDX-License-Identifier: Apache-2.0
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { Preferences } = require("../lib/preferences.cjs");
const { scopedWorkHistory } = require("../lib/conversation-context.cjs");

const read = name => fs.readFileSync(path.join(__dirname, "..", name), "utf8");
const html = read("control.html");
const main = read("main.cjs");
const control = read("control.js");

test("six settings destinations cover every page and all search targets", () => {
  const pages = [...html.matchAll(/data-page-panel="([^"]+)"/g)].map(match => match[1]);
  const targets = [...html.matchAll(/data-page="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual([...html.matchAll(/class="nav-tab(?: is-active)?"[^>]*data-page="([^"]+)"/g)].map(match => match[1]),
    ["chat", "character", "voice", "work", "remote", "support"]);
  assert.deepEqual(new Set(targets), new Set(pages));
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length);
  const search = control.slice(control.indexOf("const settingsSearchItems"), control.indexOf("let settingsSearchMatches"));
  for (const [,id] of search.matchAll(/(?:target|fallback): "#([\w-]+)"/g)) assert.ok(ids.includes(id), id);
  assert.match(html, /data-page-panel="voice"(?:(?!data-page-panel)[\s\S])*id="voiceInputCard"/);
  assert.match(html, /data-page-panel="character"(?:(?!data-page-panel)[\s\S])*id="characterDisplayCard"/);
});

test("the standard recognizer survives repeated Live saves and an app restart", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "charadock-route-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "preferences.json");
  for (const provider of ["sherpa-onnx","streaming-local","browser"]) {
    const prefs = new Preferences(file);
    prefs.patch({speechInputProvider:provider, controlShellEnabled:false, computerBrowserControlEnabled:true});
    prefs.patch({speechInputProvider:"realtime"});
    prefs.patch({speechInputProvider:"realtime", standardSpeechInputProvider:"bad"});
    const reloaded = new Preferences(file);
    const restored = reloaded.publicState().standardSpeechInputProvider;
    assert.equal(restored, provider);
    reloaded.patch({speechInputProvider:restored});
    assert.equal(reloaded.data.speechInputProvider, provider);
    assert.equal(reloaded.data.controlShellEnabled, false);
    assert.equal(reloaded.data.computerBrowserControlEnabled, true);
  }
});

test("filtering and resuming work use the active character and exact folder, even with duplicate names", async () => {
  const handlers = {};
  const runs = [
    {id:"a", characterId:"one",workspaceKey:"A", workDirectoryName:"docs"},
    {id:"b", characterId:"one",workspaceKey:"B", workDirectoryName:"docs"},
    {id:"other",characterId:"two",workspaceKey:"B",workDirectoryName:"docs"},
  ];
  const calls = [];
  const ctx = {
    ipcMain:{handle:(name,fn)=>{handlers[name]=fn;}}, assertTrustedSender:event=>assert.equal(event,"control"),
    activeWorkRunId:null,activeRealtimeStarting:false,codexClient:null,workCodexClient:null,activeControlSession:null,
    codexCompanion:{state:{enabled:false}}, mainText:(_ja,en)=>en, HOME_PROJECT_ID:"home",
    activeCharacterHomeDirectory:()=>"H",activeCharacterWorkspace:()=>({projects:[{id:"a",path:"A"},{id:"b",path:"B"}]}),
    workDirectoryKey:d=>d, publicWorkHistory:(key="A")=>scopedWorkHistory(runs,{characterId:"one",workspaceKey:key}),
    activateWorkProject:id=>calls.push(id),activeWorkspaceProject:()=>({id:"a"}),validWorkDirectory:()=>"A",
    setInteractionMode:mode=>calls.push(mode),
  };
  vm.runInNewContext(main.slice(main.indexOf("  function historyForProject("), main.indexOf('  ipcMain.handle("work:chooseDirectory"')),ctx);
  const get = id => handlers["work:getHistory"]("control",id).runs;
  assert.deepEqual(get("b").map(r=>r.id),["b"]);
  assert.equal(get("arbitrary-path").length,0);
  const resume = handlers["work:continue"];
  await assert.rejects(resume("control","b","a"),/Cannot resume/);
  await assert.rejects(resume("control","b","other"),/Cannot resume/);
  await assert.rejects(resume("untrusted","a","a"));
  assert.deepEqual(calls,[]);
  await resume("control","a","a");
  await resume("control","b","b");
  ctx.activeWorkRunId="a";
  await assert.rejects(handlers["work:leave"]("control"),/Finish/);
  await assert.rejects(resume("control","b","b"),/Finish/);
  assert.deepEqual(calls,["work","b"]);
});

test("Work retains workspace continuity without injecting unrelated conversation text", () => {
  const ctx = {
    preferences:{data:{interactionMode:"work"}}, conversationHistory:[{text:"private-chat"}],
    activeCharacter:()=>({id:"one"}), workHistory:[{request:"specific-work"}],workDirectoryKey:()=>"A",
    currentContinuationScope:()=>({type:"home"}),currentContinuationSummary:()=>null,continuationEligibility:()=>({}),
    interfaceLanguage:()=>"ja",mainText:ja=>ja,unfinishedWorkContext:()=>"",
    sharedContinuityContext:value=>JSON.stringify(value),
  };
  vm.runInNewContext(main.slice(main.indexOf("function currentSharedContinuityContext("),main.indexOf("function broadcastWorkHistory(")),ctx);
  assert.doesNotMatch(ctx.currentSharedContinuityContext(),/private-chat/);
  assert.match(ctx.currentSharedContinuityContext(),/specific-work/);
  assert.match(ctx.currentSharedContinuityContext(2800,true),/private-chat/);
});

test("composer drafts isolate characters, Chat and each workspace without restoring stale window targets", () => {
  const input = { value: "" };
  const ctx = vm.createContext({
    $: id => { assert.ok(["#chatInput", "#chatStatus"].includes(id)); return input; },
    chatAttachments: [], chatSelectedSkillIds: [], chatSelectedMcpServerIds: [],
    draftOwner: "", composerDrafts: new Map(), pendingChatFollowUp: null,
    setStatus() {}, setControlWindow: value => { ctx.target = value; }, closeChatAddPopover() {},
    renderChatAttachments() {}, renderChatSelectedSkills() {},
  });
  vm.runInContext(control.slice(control.indexOf("  function switchComposerDraft("),
    control.indexOf("  function syncHistoryDestination(")), ctx);
  ctx.switchComposerDraft("one/chat");
  input.value = "chat";
  ctx.target = "window";
  ctx.chatAttachments.push({ path: "private.txt" });
  ctx.chatSelectedSkillIds.push("skill");
  ctx.chatSelectedMcpServerIds.push("server");
  ctx.switchComposerDraft("one/chat");
  assert.equal(ctx.target, "window");
  for (const next of ["one/home", "one/project", "two/chat"]) {
    ctx.switchComposerDraft(next);
    assert.equal(input.value, "");
    assert.equal(ctx.target, null);
    assert.equal(ctx.chatAttachments.length + ctx.chatSelectedSkillIds.length + ctx.chatSelectedMcpServerIds.length, 0);
    input.value = next;
  }
  ctx.switchComposerDraft("one/chat");
  assert.equal(input.value, "chat");
  assert.equal(ctx.chatAttachments[0].path, "private.txt");
  assert.equal(ctx.chatSelectedSkillIds[0], "skill");
  assert.equal(ctx.chatSelectedMcpServerIds[0], "server");
  assert.equal(ctx.target, null);
  for (const next of ["one/project", "two/chat", "one/home"]) {
    ctx.switchComposerDraft(next);
    assert.equal(input.value, next);
  }
});

test("chat recovery points at the affected setting and clears on the next status", () => {
  const nodes = new Map();
  const $ = id => {
    if (!nodes.has(id)) nodes.set(id, {id:id.slice(1), classList:{toggle(){}}, focus() { target = id; }});
    return nodes.get(id);
  };
  let target;
  const ctx = vm.createContext({ $, localized: ja => ja, jumpToSettingsTarget: el => { target = "#" + el.id; } });
  vm.runInContext(control.slice(control.indexOf("  function setStatus("),control.indexOf("  function friendlyTtsErrorMessage("))
    + control.slice(control.indexOf("  function showConversationError("),control.indexOf("  function mcpSettingsBusy(")), ctx);
  for (const [message,destination] of [
    ["MCP authentication error","#mcpServersCard"], ["401 unauthorized","#chatWorkSignInCard"],
    ["chdir ENOENT","#chatWorkProjectSelect"], ["Live connection failed","#voiceRoute"],
    ["fetch failed","#chatWorkSignInCard"], ["unknown","#chatInput"],
  ]) {
    ctx.showConversationError(new Error(message));
    const action = $("#chatRecovery");
    assert.equal(action.hidden,false);
    action.onclick();
    assert.equal(target,destination);
    ctx.setStatus($("#chatStatus"),"ok");
    assert.equal(action.hidden,true);
    assert.equal(action.onclick,null);
  }
});
