// SPDX-License-Identifier: Apache-2.0
const test = require("node:test");
const assert = require("node:assert/strict");
const os = require("node:os");
const fs = require("node:fs/promises");
const path = require("node:path");
const { controlRoute, existingTabRequest, tabReferenceFollowUp } = require("../lib/control-route.cjs");
const { useManualBrowser } = require("../lib/manual-browser.cjs");
const { documentName, saveDocument, fetchDocument } = require("../lib/control-files.cjs");
const { extractBrowserTarget, requestedBrowserHosts, sessionAllowsUrl } = require("../lib/browser-permission.cjs");

test("closing part of a task and protecting its input are routed without cancelling the task", async () => {
  const { browserContinuationAction } = require("../lib/browser-permission.cjs");
  for (const message of ["このタブだけ閉じて", "ダイアログを閉じて、元の作業を続けて", "Close that tab"]) {
    assert.equal(browserContinuationAction(message), "continue");
  }
  assert.equal(browserContinuationAction("操作はここまで"), "stop");
  assert.equal(await controlRoute("このタブだけ閉じて"), "browser");
  assert.equal(await controlRoute("コマンドラインで変換して。スクリプトは変更しないで。"), "command");
  assert.equal(await controlRoute("コマンドラインで実行しないで"), "");
});

test("a paused work bookmark reloads receipts without restoring live window authority", async t => {
  const { saveCheckpoint, loadCheckpoint, observeCommand } = require("../lib/control-checkpoint.cjs");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),"qa-bookmark-"));
  t.after(() => fs.rm(dir,{recursive:true,force:true}));
  const file = path.join(dir,"pause.json"), prefs = {characterId:"a", interactionMode:"work",workDirectory:dir,computerBrowserControlEnabled:true};
  const session = { id:"task", goal:"issue receipt", characterId:"a", mode:"work",workspace:dir, threadId:"thread", handoff:{id:"pause"}, manualWindow:{id:"old"}, active:true };
  const item = {id:"job",type:"commandExecution"};
  observeCommand(session,{method:"item/started",params:{item}});
  observeCommand(session,{method:"item/commandExecution/outputDelta",params:{itemId:"job",delta:"private console output"}});
  const completed = {method:"item/completed",params:{item:{...item,exitCode:1,status:"failed"}}};
  assert.ok(observeCommand(session,completed));
  assert.equal(observeCommand(session,completed),false);
  saveCheckpoint(file,session);
  const restored = loadCheckpoint(file,prefs);
  assert.equal(restored.threadId,"thread");
  assert.equal(restored.active,false);
  assert.equal(restored.manualWindow,undefined);
  assert.deepEqual(restored.receipts,[{commandId:"job",status:"failed",exitCode:1}]);
  assert.ok(!(await fs.readFile(file,"utf8")).includes("private console output"));
  assert.equal(loadCheckpoint(file,{...prefs,characterId:"other"}),null);
  assert.equal(loadCheckpoint(file,{...prefs,workDirectory:"temporarily-unavailable"}),null);
  assert.equal(loadCheckpoint(file,prefs).id,"task");
});

test("login reuse follows the site across tasks, respects expiry and keeps partitioned cookies isolated", async t => {
  const { browserLogin } = require("../lib/browser-login.cjs");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),"qa-browser-login-"));
  t.after(() => fs.rm(dir,{recursive:true,force:true}));
  const storage = { isEncryptionAvailable:()=>true, encryptString:s=>Buffer.from(s), decryptString:b=>b.toString() };
  const login = hosts => browserLogin(dir,new Set(hosts),storage);
  const cookie = { name:"login",value:"receipt",domain:"example.test",httpOnly:true,secure:true };
  login(["example.test","sso.test"]).save([cookie,{...cookie,name:"partition",partitionKey:"other"},{...cookie,name:"expired",expires:1}]);
  assert.equal(login(["example.test"]).commands().length,1);
  assert.ok(login(["example.test"]).commands()[0].includes("--http-only"));
  assert.deepEqual(login(["other.test"]).commands(),[]);
  login(["example.test"]).save([]);
  assert.deepEqual(login(["example.test"]).commands(),[]);
});

test("natural work instructions, questions, negation and decision abstentions", async () => {
  for (const [prompt, expected] of [
    ["Excelで今開いている表を日付順に並べ替えて", "computer"], ["このタブの表をCSVにして", "browser"], ["さっきの注文ページを見て", "browser"], ["このページの送料は？", "browser"], ["What is the price on that page?", "browser"], ["今開いているページを操作する方法は？", ""],
    ["このPDFの宛名をブラウザの入力欄に転記して", "browser"], ["開いている2つのタブの料金を比べて", "browser"],
    ["コマンドラインで表を読んで、PCのウィンドウ「受注」の番号欄に入力して", "command"], ["Excelを開かないで", ""], ["Excelで並べ替える方法を説明して", ""], ["Can I sort the Excel window?", ""],
    ["ブラウザを開いてほしくない", ""], ["タブを比べてって言っただけ", ""],
  ]) assert.equal(await controlRoute(prompt), expected, prompt);
  const judge = p => async () => ({ route: { type: "choice", choice: "computer", probabilities: { computer: p } } });
  assert.equal(await controlRoute("Excelの表、古い日付からお願い", judge(.95)), "computer");
  assert.equal(await controlRoute("Excelの表、古い日付からお願い", judge(.5)), "");
  assert.equal(await controlRoute("このタブの表をCSVにして", () => Promise.reject(Error())), "browser");
});

test("requested hosts include explicit SSO but exclude lookalikes and filename mentions", () => {
  assert.deepEqual(requestedBrowserHosts("https://portal.example.test と login.example.test で memo.csv を開いて"), ["portal.example.test","login.example.test"]);
  assert.deepEqual(requestedBrowserHosts("buyer@other.test と /tmp/a.test を記載して"), []);
  assert.equal(extractBrowserTarget("buyer@other.test の宛名"), null);
  assert.equal(extractBrowserTarget("https://portal.example.test/受付を開いて").pathname, encodeURI("/受付"));
  const session = { allowedHost:"portal.example.test", allowedHosts:["login.example.test"] };
  assert.ok(sessionAllowsUrl(session,"https://login.example.test/sign-in"));
  assert.equal(sessionAllowsUrl(session,"https://evil.login.example.test"),false);
  assert.equal(sessionAllowsUrl(session,"file:///login.example.test"),false);
});

test("manual input requires the owner and current frame, and invalidates frames on navigation, resume or timeout", async () => {
  let active = { handoffReady:true, handoff:{id:"p"}, authorizationExpiresAt:Date.now()+10000 }, currentPage="page1", clicks=0;
  const session = active, target = { identity:()=>currentPage, capture:()=>({image:"png",width:100,height:50}),
    click:(x,y)=>{assert.deepEqual([x,y],[50,25]); clicks++;} };
  const run=(args={},owner="phone")=>useManualBrowser(session,{id:"p",action:"view",...args},owner,target,()=>active);
  session.manualOwner = "phone"; await assert.rejects(run({},"other"));
  const first=await run(), click={ action:"click",frame:first.frame,x:.5,y:.5 };
  await assert.rejects(run(click,"other"));
  await assert.rejects(run({ ...click,id:"wrong" }));
  const second=await run(click);
  await assert.rejects(run(click));
  currentPage="other"; await assert.rejects(run({...click,frame:second.frame}));
  const third=await run(); await assert.rejects(run({...click,frame:third.frame,x:1.2}));
  assert.equal(clicks,1);
  active=null; await assert.rejects(run());
  active=session; session.authorizationExpiresAt=Date.now()-1; await assert.rejects(run());
});

test("a disconnect after dispatch cannot replay a mutating operation or return a cancelled frame", async () => {
  const session={handoffReady:true,handoff:{id:"p"},authorizationExpiresAt:Date.now()+10000};
  let calls=0, release, current=session;
  const target={ identity:()=>"tab",capture:()=>({image:"jpeg",width:10,height:10}),text:async()=>{calls++;await new Promise(resolve=>{release=resolve;});} };
  const run=args=>useManualBrowser(session,{id:"p",...args},"phone",target,()=>current);
  const {frame}=await run({action:"view"});
  const input={action:"text",text:"test",frame};
  const pending=run(input); await new Promise(resolve=>setImmediate(resolve));
  await assert.rejects(run(input)); current=null; release(); await assert.rejects(pending);
  assert.equal(calls,1);
});

test("file transfers preserve duplicates, reject traversal and remove interrupted or redirected partial files",async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"qa-control-file-"));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  for(const name of ["../../notes.csv","C:\\notes.csv","con.csv","data.csv:bad","setup.exe","..\\escape.pdf"]) assert.throws(()=>documentName(name));
  const writer=file=>fs.writeFile(file,"data");
  const [a,b]=await Promise.all([saveDocument(root,"同じ.csv",writer),saveDocument(root,"同じ.csv",writer)]);
  assert.notEqual(a.path,b.path);
  await assert.rejects(saveDocument(root,"a.csv",async file=>{await writer(file);throw Error("disconnect");}));
  await assert.rejects(saveDocument(root,"a.csv",file=>fetchDocument("https://ok.test/a",u=>new URL(u).hostname==="ok.test",()=>Promise.resolve(new Response(null,{status:302,headers:{location:"https://other.test/b"}})),file)));
  await assert.rejects(saveDocument(root,"a.pdf",file=>fetchDocument("https://ok.test/pdf",()=>true,async()=>new Response("sign in",{headers:{"content-type":"text/html;charset=utf-8"}}),file)), /sign-in/);
  const cancel = new AbortController();
  await assert.rejects(saveDocument(root,"b.csv",async file=>{await writer(file);cancel.abort();},cancel.signal));
  assert.equal((await fs.readdir(root)).length,2);
});

test("existing-tab context distinguishes explicit new browsing, follow-ups and negation", () => {
  assert.equal(existingTabRequest("新しいタブで https://example.test を開いて"),false);
  assert.equal(existingTabRequest("example.testのタブを見て"),true);
  assert.equal(tabReferenceFollowUp("じゃあそこの料金は？"),true);
  assert.equal(tabReferenceFollowUp("What's its total?"),true);
  assert.equal(tabReferenceFollowUp("そこを開かずに料金は？"),false);
});
