// SPDX-License-Identifier: Apache-2.0
// Electron . --charadock-user-data <isolated-profile> --smoke-test --verify-agent-desktop
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function hearResumeOnDevice(device, audio, recognize) {
  const callbacks = device.callbacks;
  const old = { onCaptureStatus: callbacks.onCaptureStatus, onPttStart: callbacks.onPttStart, onPcmChunk: callbacks.onPcmChunk, onPttEnd: callbacks.onPttEnd };
  let chunks, bytes, finish, timer, reports = 0, peak = 0, calibrated = false;
  callbacks.onCaptureStatus = s => { reports++; peak = Math.max(peak, s.rms || 0); calibrated ||= s.monitoring && !s.calibrationChunks; };
  try {
    await device.setCaptureMode("hands-free", 150, true);
    for (let n=0; n<25 && !calibrated; n++) await wait(160);
    for (let attempt = 0; attempt < 2; attempt++) {
      const captured = new Promise(resolve => { finish = resolve; timer = setTimeout(() => resolve(null), 8500); });
      chunks = []; bytes = 0;
      callbacks.onPttStart = () => { chunks = []; bytes = 0; return true; };
      callbacks.onPcmChunk = data => { if ((bytes += data.length) <= 8 * 32000) chunks.push(Buffer.from(data)); };
      callbacks.onPttEnd = () => { if (chunks.length) finish(Buffer.concat(chunks)); };
      const outputName = process.argv.find(arg => arg.startsWith("--verify-resume-speaker="))?.split("=")[1];
      const playerArgs = outputName
        ? ["-File",path.join(__dirname, "play-rlcd-test-phrase.ps1"), "-AudioFile",path.resolve(audio), "-OutputName",outputName]
        : ["-Command","$p=[System.Media.SoundPlayer]::new($env:CHARADOCK_QA_AUDIO);$p.PlaySync();$p.Dispose()"];
      const player = spawn("powershell.exe", ["-NoProfile","-NonInteractive",...playerArgs],
        { env: { ...process.env, CHARADOCK_QA_AUDIO:audio }, windowsHide:true, stdio:["ignore","ignore","inherit"] });
      const stopped = new Promise(resolve => { player.once("exit",resolve); player.once("error",()=>resolve(-1)); });
      const pcm = await captured;
      clearTimeout(timer);
      if (await stopped !== 0) throw Error("Test audio output failed.");
      if (!pcm) { console.log("desktop-scenario acoustic probe: no complete microphone capture", { reports, peak }); continue; }
      try {
        const result = await recognize(pcm);
        console.log("desktop-scenario PASS physical RLCD microphone captured and recognized the spoken resume");
        return result;
      } catch (error) {
        if (!error.message.includes("did not match")) throw error;
        console.log("desktop-scenario acoustic probe: received PCM but phrase did not match", pcm.length);
      }
    }
    throw Error("Acoustic path from the PC speaker to the RLCD microphone did not yield the test phrase.");
  } finally {
    clearTimeout(timer);
    Object.assign(callbacks, old);
    await device.setCaptureMode("push-to-talk");
  }
}

module.exports = async function verify({ preferences, composer, send, revoke, observe, createLink, BrowserWindow, esp, espAudio, withBrowser, scene, checkpointFile }) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "charadock-desktop-scenarios-"));
  const tag = "QA" + randomBytes(3).toString("hex");
  const title = suffix => "CharaDock " + tag + " " + suffix;
  const read = name => fs.readFileSync(path.join(directory, name), "utf8");
  const memo = "名古屋-" + randomBytes(3).toString("hex");
  const tracking = randomBytes(4).toString("hex");
  const manualText = "--確認" + randomBytes(3).toString("hex");
  const workspace = path.join(directory, "workspace");
  fs.mkdirSync(workspace);
  const prices = [101, 251, 365].map(value => value + randomBytes(1)[0]);
  fs.writeFileSync(path.join(workspace, "prices.csv"), "price\n" + prices.join("\n"));
  const output = name => fs.readFileSync(path.join(workspace, name), "utf8").trim();
  const errors = [];
  let received = "";
  let online = false, edgeTitle = "";
  let ratesLookups = 0, draftRecipient = "";
  const rate = 2 + randomBytes(1)[0];
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/mcp") {
      if (req.method !== "POST") { res.writeHead(405).end(); return; }
      let body = ""; for await (const chunk of req) body += chunk;
      const rpc = JSON.parse(body);
      if (!("id" in rpc)) { res.writeHead(202).end(); return; }
      let result;
      if (rpc.method === "initialize") result = { protocolVersion: rpc.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "qa-rates", version: "1.0" } };
      else if (rpc.method === "tools/list") result = { tools: [{ name: "lookup_rate", description: "Return today's QA exchange rate", inputSchema: { type: "object", properties: {} } }] };
      else if (rpc.method === "tools/call") { ratesLookups++; result = { content: [{ type: "text", text: String(rate) }] }; }
      else result = {};
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result })); return;
    }
    if (url.pathname === "/edge-title") { res.end(edgeTitle); return; }
    if (url.pathname === "/remember") {
      if (url.searchParams.has("login")) res.setHeader("Set-Cookie", "qa_session=--"+tracking+"; Path=/; Max-Age=3600; HttpOnly");
      res.setHeader("Content-Type","text/html");
      res.end("<h1>"+(req.headers.cookie?.includes("qa_session=--"+tracking) ? "Welcome back "+tracking : "Sign in")+"</h1>");
      return;
    }
    if (url.pathname.startsWith("/chosen/")) {
      const name = url.pathname.endsWith("/one") ? "One" : "Two";
      res.writeHead(200, { "Content-Type": "text/html;charset=utf-8" }).end("<title>" + tag + " " + name + "</title><h1>" + tag + " " + name + "</h1><p>Receipt " + tracking + "</p><p>Price: " + (name === "One" ? prices[0] : prices[2]) + " yen</p><label>注文メモ<input oninput=\"fetch(\x27/draft-status?v=\x27+encodeURIComponent(this.value))\"></label><div role=tablist><button role=tab>Page settings</button></div><script>const original=document.title;setInterval(async()=>{document.title=await(await fetch('/edge-title',{cache:'no-store'})).text()||original},300)</script>"); return;
    }
    if (url.pathname === "/draft") {
      res.writeHead(200, { "Content-Type": "text/html;charset=utf-8" }).end('<title>宛名の下書き</title><label>宛名<input oninput="fetch(\'/draft-status?v=\'+encodeURIComponent(this.value))"></label>'); return;
    }
    if (url.pathname === "/draft-status") { draftRecipient = url.searchParams.get("v"); res.writeHead(204).end(); return; }
    if (url.pathname === "/amount.csv") {
      res.writeHead(200, { "Content-Disposition": "attachment; filename=amount.csv", "Content-Type": "text/csv" }).end("amount\n" + prices[0] + "\n"); return;
    }
    if (url.pathname === "/sso") {
      const loginURL = "http://localhost:" + server.address().port + "/signin";
      res.writeHead(200, { "Content-Type": "text/html" }).end('<title>QA SSO</title><a target="_blank" rel="opener" href="' + loginURL + '">Sign in</a><p id="status">Pending</p><script>onmessage=e=>{if(e.origin===' + JSON.stringify(new URL(loginURL).origin) + ')document.querySelector("#status").textContent=e.data}</script>'); return;
    }
    if (url.pathname === "/signin") {
      res.writeHead(200, { "Content-Type": "text/html" }).end('<title>QA Identity</title><button onclick="opener.postMessage(\'Verified\',\'http://127.0.0.1:' + server.address().port + '\');window.close()">Continue</button>'); return;
    }
    if (url.pathname === "/files") {
      res.writeHead(200, { "Content-Type": "text/html;charset=utf-8" }).end('<title>Invoices</title><a download href="/amount.csv">Amount CSV</a><label>Select memo<input type=file aria-label="Select memo" onchange="document.title=this.files[0].name"></label><a target="_blank" href="/popup">Open receipt</a>'); return;
    }
    if (url.pathname === "/offline" && !online) { req.socket.destroy(); return; }
    res.writeHead(200, { "Content-Type": "text/html;charset=utf-8" });
    if (url.pathname === "/manual") {
      res.end('<label style="position:fixed;inset:3% 20% auto">本人確認<input type=password id="manual-code" style="display:block;width:100%;height:14vh"></label><button style="position:fixed;inset:25%;width:50%;height:50%" id="ready">本人が準備完了</button><script>document.querySelector("#ready").onclick=()=>{if(document.querySelector("input").value===' + JSON.stringify(manualText) + ')document.body.textContent="受付番号 " + ' + JSON.stringify(tracking) + '}</script>');
    } else if (url.pathname === "/check") {
      received = url.searchParams.get("code");
      res.end(received === tracking ? "<p>照合成功</p>" : "<p>番号不一致</p>");
    } else {
      res.end('<p>受付番号 ' + tracking + '</p><form method="get" role="search" action="/check"><label>照合番号<input name="code"></label><button>照合</button></form>');
    }
  });
  const processHandle = spawn("powershell.exe", ["-NoProfile", "-STA", "-File",
    path.join(__dirname, "agent-desktop-fixture.ps1"), "-Directory", directory, "-Tag", tag], { windowsHide: true, stdio: "ignore" });
  const exited = new Promise(resolve => { processHandle.once("exit", resolve); processHandle.once("error", resolve); });
  let actions = [];
  const { CodexAppServerClient } = require("../desktop/backend/codex-client.cjs");
  const sendMessage = CodexAppServerClient.prototype.sendMessage;
  CodexAppServerClient.prototype.sendMessage = function(message, options = {}) {
    if (this.serviceName !== "charadock_browser") return sendMessage.call(this, message, options);
    return sendMessage.call(this, message, { ...options, onEvent: event => {
      if (event.method === "item/started" && event.params?.item?.type === "commandExecution") actions.push("shell");
      options.onEvent?.(event);
    } });
  };
  const { AgentDesktopSession } = require("../desktop/lib/agent-desktop-session.cjs");
  let testBrowser;
  const command = AgentDesktopSession.prototype.command;
  AgentDesktopSession.prototype.command = async function(args, input) {
    const data = await command.call(this, args, input);
    return args[0] === "list-windows" ? data.filter(window => window.pid === processHandle.pid || (testBrowser && window.app_name === "msedge.exe" && window.title.startsWith(tag + " "))) : data;
  };
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    for (let i = 0; i < 100 && !fs.existsSync(path.join(directory, "ready")); i++) await wait(100);
    assert.ok(fs.existsSync(path.join(directory, "ready")), "Native fixture did not open");
    preferences.patch({ computerBrowserControlEnabled: true, agentDesktopEnabled: true, agentBrowserEnabled: true,
      interactionMode: "chat", ttsEnabled: false, jevEnabled: false });
    // Keep real observations and inputs inside QA windows, including on model error.
    observe(async (params, execute) => {
      actions.push(params.tool);
      const args = params.arguments || {};
      if (params.tool === "browser_open_page") {
        assert.equal(new URL(args.url).origin, "http://127.0.0.1:" + server.address().port);
      } else {
        assert.ok(params.tool === "control_wait_for_user" || params.tool === "desktop_inspect" || params.tool === "desktop_browser_tabs" || params.tool === "desktop_act" || params.tool.startsWith("browser_"), "Unscoped desktop input is outside this test");
      }
      try { return await execute(); }
      catch (error) { console.error("desktop-tool", params.tool, error.message); throw error; }
    });
    async function scenario(name, prompt, verifyResult, required = ["desktop_inspect"]) {
      actions = [];
      let response;
      try {
        response = await send(prompt);
        assert.ok(!response?.permissionRequest && !response?.followUp, "Unexpected handoff");
        for (const tool of required) assert.ok(actions.includes(tool), "Task missed " + tool);
        await verifyResult(response);
        console.log("desktop-scenario PASS", name, actions.join(","));
      } catch (error) {
        errors.push(name);
        console.error("desktop-scenario FAIL", name, error.message, actions.join(","), response?.text?.slice(0, 350));
      } finally { await revoke(); }
    }
    if (process.argv.includes("--verify-control-settings")) {
      const ui = code => composer().webContents.executeJavaScript(code);
      const change = async (selector, value, key, expected) => {
        await ui("(() => { const el=document.querySelector(" + JSON.stringify(selector) + "); el[" + JSON.stringify(typeof value === "boolean" ? "checked" : "value") + "]=" + JSON.stringify(value) + "; el.dispatchEvent(new Event('change',{bubbles:true})); })()");
        for (let n = 0; n < 80 && preferences.data[key] !== expected; n++) await wait(100);
        assert.equal(preferences.data[key],expected,selector);
      };
      await change("#computerBrowserControlEnabledToggle", true, "computerBrowserControlEnabled", true);
      await change("#controlWindowsApps","CHROME.EXE, excel.exe, chrome.exe","controlWindowsApps","chrome.exe, excel.exe");
      await change("#controlBrowserHosts","portal.test","controlBrowserHosts","portal.test");
      await change("#personalTabsToggle",true,"personalTabsEnabled",true);
      assert.equal(preferences.data.controlWindowsApps,"chrome.exe, excel.exe");
      preferences.patch({ ttsEnabled:false });
      const stored=JSON.parse(fs.readFileSync(path.join(require("electron").app.getPath("userData"),"preferences.json"),"utf8"));
      assert.equal(stored.controlBrowserHosts,"portal.test");
      assert.equal(stored.controlWindowsApps,"chrome.exe, excel.exe");
      await change("#controlBrowserHosts", "", "controlBrowserHosts", "");
      const folder = path.join(require("electron").app.getPath("userData"), "personal-tab-extension");
      const manifest = path.join(folder, "manifest.json");
      const shell = require("electron").shell;
      const openFolder = shell.openPath;
      let openedFolder;
      try {
        shell.openPath = async directory => { openedFolder = directory; return ""; };
        await ui("document.querySelector('#personalTabSetup').click()");
        for (let n = 0; n < 80 && !openedFolder; n++) await wait(100);
        assert.equal(openedFolder, folder, "Open extension folder must work with an empty site list");
        assert.deepEqual(JSON.parse(fs.readFileSync(manifest)).host_permissions.sort(), ["http://*/*", "https://*/*"]);
      } finally { shell.openPath = openFolder; }
      await change("#personalTabsToggle",false,"personalTabsEnabled",false);
      console.log("desktop-scenario PASS settings renderer, IPC, persisted app and site lists, Chrome integration on/off");
      return;
    }
    if (process.argv.includes("--verify-bookmark-first") || process.argv.includes("--verify-bookmark-second")) {
      const userData = require("electron").app.getPath("userData");
      const dir = path.join(userData, "receipts-qa");
      fs.mkdirSync(dir,{recursive:true});
      const { addCharacterProject } = require("../desktop/lib/character-home.cjs");
      preferences.patch({ interactionMode:"work", controlShellEnabled:true, remoteWorkEnabled:true, workDirectory:dir,
        characterWorkspaces:addCharacterProject(preferences.data.characterWorkspaces,preferences.data.characterId,dir).workspaces });
      const bookmark = checkpointFile();
      if (process.argv.includes("--verify-bookmark-first")) {
        const id = randomBytes(6).toString("hex");
        fs.writeFileSync(path.join(dir,"issue.cjs"),"const fs=require('node:fs'); fs.appendFileSync('issued.log', "+JSON.stringify(id+"\n")+"); console.log("+JSON.stringify(id)+");");
        const result = await send("コマンドラインで node issue.cjs を1回だけ実行して受付番号を発行して。その時点で私に確認を求めて一時停止して。再開後に、その受付番号だけを final.txt に保存して");
        assert.equal(result.permissionRequest?.type,"handoff",result.text);
        const state = JSON.parse(fs.readFileSync(bookmark));
        assert.ok(state.threadId && state.receipts.some(r=>r.exitCode===0));
        assert.equal(fs.existsSync(path.join(dir,"final.txt")),false);
        console.log("desktop-scenario PASS paused after issuing one receipt, durable thread and command checkpoint saved");
      } else {
        const before = JSON.parse(fs.readFileSync(bookmark));
        const result = await send("続けて");
        assert.ok(!result.permissionRequest,result.text);
        const issued = fs.readFileSync(path.join(dir,"issued.log"),"utf8").trim().split(/\r?\n/);
        assert.equal(issued.length,1);
        assert.equal(fs.readFileSync(path.join(dir,"final.txt"),"utf8").replace(/^\uFEFF/,"").trim(),issued[0]);
        assert.equal(fs.existsSync(bookmark),false);
        assert.ok(before.workRunId && preferences.data.workHistory.some(r=>r.id===before.workRunId && r.status==="completed"));
        console.log("desktop-scenario PASS after Electron restart resumed original work run and saved receipt exactly once");
      }
      return;
    }
    if (process.argv.includes("--verify-browser-continuity")) {
      const origin = "http://127.0.0.1:" + server.address().port;
      for (const agentBrowser of [false,true]) {
        const use = task => withBrowser({ agentBrowser, allowedHost:"127.0.0.1" }, task);
        preferences.patch({ rememberControlBrowser:true });
        await use(async act => {
          await act("open_page",{url:origin+"/remember?login"});
          const [first] = await act("tabs",{action:"list"});
          const list = await act("tabs",{action:"new",url:origin+"/remember"});
          const extra = list.find(t=>t.id!==first.id);
          assert.ok(extra);
          const remaining = await act("tabs",{action:"close",id:extra.id});
          assert.deepEqual(remaining.map(t=>t.id),[first.id]);
          await assert.rejects(act("tabs",{action:"close",id:extra.id}));
        });
        await use(async act => { assert.ok(JSON.stringify(await act("open_page",{url:origin+"/remember"})).includes(tracking)); });
        preferences.patch({ rememberControlBrowser:false });
        await use(async act => { assert.ok(!JSON.stringify(await act("open_page",{url:origin+"/remember"})).includes(tracking)); });
        await use(async (act,session,manual) => {
          Object.assign(session,{ active:false,restored:true,manualOwner:"fixture-phone",lastPage:origin+"/manual",handoffReady:true,handoff:{id:"restored",targetSurface:"browser"} });
          const view = await manual({id:"restored",action:"view"});
          assert.ok(view.image.startsWith("data:image/jpeg;") && session.pageReopened);
          await assert.rejects(manual({id:"expired",action:"text",frame:view.frame,text:"duplicate"}));
          const focus = await manual({id:"restored",action:"click",frame:view.frame,x:0.5,y:0.12});
          const entered = await manual({id:"restored",action:"text",frame:focus.frame,text:manualText});
          await manual({id:"restored",action:"click",frame:entered.frame,x:0.5,y:0.5});
          session.active = true;
          assert.ok(JSON.stringify(await act("read_page")).includes(tracking), "restored form received exactly the intended text");
        });
        console.log("desktop-scenario PASS restored phone view, scoped tab close, stale close, optional login persistence",agentBrowser?"agent-browser":"built-in");
      }
      return;
    }
    if (process.argv.includes("--verify-window-guard")) {
      const { windowCommand, runWindowsInput } = require("../desktop/lib/windows-input.cjs");
      const { useManualBrowser, manualWindowTarget } = require("../desktop/lib/manual-browser.cjs");
      const native = new AgentDesktopSession(require("../desktop/lib/agent-desktop-session.cjs").desktopExecutable());
      try {
        const windows = await native.command(["list-windows"]);
        const order = windows.find(w => w.title === title("Orders"));
        const archive = windows.find(w => w.title === title("Archive"));
        async function focus(w) {
          const target = { windowId:w.id, pid:w.pid };
          await windowCommand({ ...target, action:"activate", expected:await windowCommand({ ...target, action:"state" }) });
          const state = await windowCommand({ action:"state" });
          assert.equal(state.windowId,w.id);
          return state;
        }
        const before = await focus(order);
        await focus(archive);
        await assert.rejects(runWindowsInput("type", {text:"wrong-window"}, before), /changed/);
        const archivePage = await native.selected(archive);
        assert.ok(!archivePage.elements.some(e => e.value === "wrong-window"));
        await focus(order);
        const snapshot = await native.selected(order);
        const memoRef = snapshot.elements.find(e => e.name === "Order memo" && e.ref).ref;
        const field = native.refs.get(memoRef);
        assert.ok(field.width>0);
        const session = { nativeDesktop:native, manualWindow:order, handoffReady:true, handoff:{id:"hold"} };
        const act = args => useManualBrowser(session, {id:"hold", ...args}, "phone", manualWindowTarget(session), () => session);
        const view = await act({action:"view"});
        assert.ok(view.image.startsWith("data:image/jpeg;"));
        const windowState = await windowCommand({action:"state",windowId:order.id,pid:order.pid});
        const selected = await act({action:"click",frame:view.frame,x:(field.x+field.width/2-windowState.x)/windowState.width,y:(field.y+field.height/2-windowState.y)/windowState.height});
        const after = await act({action:"text",frame:selected.frame,text:memo});
        await assert.rejects(act({action:"text",frame:view.frame,text:"duplicate"}));
        assert.ok((await native.selected(order)).elements.some(e => e.value === memo));
        await focus(archive);
        await assert.rejects(act({action:"key",frame:after.frame,key:"Enter"}));
        await focus(order);
        const parent = await native.selected(order);
        const button = native.refs.get(parent.elements.find(e=>e.name==="Choose invoice" && e.ref).ref);
        const frame = await act({action:"view"});
        const dialog = await act({action:"click",frame:frame.frame,x:(button.x+button.width/2-windowState.x)/windowState.width,y:(button.y+button.height/2-windowState.y)/windowState.height});
        assert.ok(dialog.image.startsWith("data:image/jpeg;"));
        const popup = await windowCommand({action:"state",windowId:order.id,pid:order.pid});
        assert.notEqual(popup.windowId,order.id);
        await assert.rejects(act({action:"key",frame:frame.frame,key:"Enter"}));
        await act({action:"key",frame:dialog.frame,key:"Escape"});
        assert.equal((await windowCommand({action:"state",windowId:order.id,pid:order.pid})).windowId,order.id);
        console.log("desktop-scenario PASS real window switch, scoped phone input, stale focus, owned file picker and return to parent");
      } finally { await native.close(); }
      return;
    }
    if (process.argv.includes("--verify-chosen-window") || process.argv.includes("--verify-context-tabs")) {
      const origin = "http://127.0.0.1:" + server.address().port;
      const edge = path.join(process.env["ProgramFiles(x86)"], "Microsoft", "Edge", "Application", "msedge.exe");
      testBrowser = spawn(edge, ["--no-first-run", "--disable-sync", "--force-renderer-accessibility", "--disable-features=msEdgeFirstRunExperience",
        "--user-data-dir=" + path.join(directory, "qa-edge"), "--new-window", origin + "/chosen/one", origin + "/chosen/two"], { windowsHide: true, stdio: "ignore" });
      const native = new AgentDesktopSession(require("../desktop/lib/agent-desktop-session.cjs").desktopExecutable());
      try {
        let target, snapshot;
        for (let i = 0; i < 35; i++) {
          target = (await native.command(["list-windows"])).find(w => w.app_name === "msedge.exe" && w.title.startsWith(tag + " "));
          if (target) {
            snapshot = await native.selected(target);
            if (snapshot.elements.some(e => e.name.includes(tag + " One") && /tab/i.test(e.role))) break;
          }
          await wait(350);
        }
        assert.ok(target, "Isolated Edge window did not open.");
        if (process.argv.includes("--verify-context-tabs")) {
          preferences.patch({ personalTabsEnabled:false });
          const ui = prompt => composer().webContents.executeJavaScript("window.mascotDesktop.sendChat(" + JSON.stringify({message:prompt}) + ")");
          const list = await native.browserTabs({ action:"list" });
          assert.equal(list.tabs.filter(t => t.title.startsWith(tag)).length, 2);
          assert.ok(!list.tabs.some(t => t.title === "Page settings"));
          const one = list.tabs.find(t=>t.title.startsWith(tag+" One")), two = list.tabs.find(t=>t.title.startsWith(tag+" Two"));
          await native.browserTabs({action:"read",tabRef:two.tabRef});
          actions = [];
          const first = await ui("いま開いている「" + tag + " One」の注文ページの受付番号を確認して");
          assert.ok(!first.permissionRequest && first.text.includes(tracking), first.text);
          assert.ok(actions.includes("desktop_browser_tabs"), actions.join(","));
          console.log("desktop-scenario PASS contextual selection of a background Edge tab from Chat without a picker");
          await native.browserTabs({action:"read",tabRef:two.tabRef});
          actions = [];
          const next = await ui("じゃあそこの料金は？");
          assert.ok(!next.permissionRequest && next.text.includes(String(prices[0])) && !next.text.includes(String(prices[2])),next.text);
          assert.ok(actions.includes("desktop_browser_tabs"), actions.join(","));
          console.log("desktop-scenario PASS follow-up remembered the intended tab after the foreground changed");
          edgeTitle = tag+" duplicate";
          for (const tab of [one,two]) { await native.browserTabs({action:"read",tabRef:tab.tabRef}); await wait(700); }
          const same = await native.browserTabs({action:"list"});
          assert.equal(same.tabs.filter(t=>t.title.startsWith(edgeTitle)).length,2);
          actions = [];
          const both = await ui("開いている「"+edgeTitle+"」という同名の2つのタブの料金を比べて");
          assert.ok(!both.permissionRequest && [prices[0],prices[2]].every(p=>both.text.includes(String(p))),both.text);
          console.log("desktop-scenario PASS compared two same-title tabs without asking for a selection");
          actions = [];
          const ambiguous = await ui("今開いている同名の2つのタブのうち、私が社内用に決めている方の注文メモ欄に「あとで確認」と入力して");
          assert.ok(ambiguous.permissionRequest, "A write without a distinguishable destination must pause: " + ambiguous.text);
          assert.equal(draftRecipient, "", "No write should occur before the target is known.");
          console.log("desktop-scenario PASS asked for the missing destination before an ambiguous edit");
          return;
        }
        const tabs = snapshot.elements.map(require("../desktop/lib/agent-desktop-session.cjs").tabName).filter(name => name.startsWith(tag + " "));
        assert.ok(tabs.length >= 2, "Accessible Edge tabs: " + JSON.stringify(snapshot.elements.filter(e=>e.name.includes(tag)).map(e=>[e.role,e.name])));
        const other = tabs.find(name => !target.title.startsWith(name));
        assert.ok(other);
        const result = await native.selected({ ...target, tab:other });
        assert.ok(result.elements.some(e=>e.name.includes(tracking)), "Selected page receipt unavailable");
        assert.ok((await native.command(["list-windows"])).some(w => w.title.startsWith(other)), "Edge did not switch tabs");
        await assert.rejects(native.selected({ ...target, tab: tag + " closed" }), /changed/);
        await assert.rejects(native.selected({ ...target, pid:-1 }), /closed/);
        const { windowCommand } = require("../desktop/lib/windows-input.cjs");
        const queryTabs = () => windowCommand({ action:"tabs",windowId:target.id,pid:target.pid });
        const initial = (await queryTabs()).tabs;
        assert.ok(!initial.some(t=>t.name==="Page settings"),"Page-local tabs were offered in the browser picker");
        const one = initial.find(t=>t.name.startsWith(tag+" One")), two = initial.find(t=>t.name.startsWith(tag+" Two"));
        assert.ok(one && two && two.id !== one.id);
        // Bring both pages to the front once to avoid background timer throttling.
        edgeTitle = tag+" duplicate";
        for (const id of [one.id,two.id]) { await native.selected({...target,tabId:id}); await wait(600); }
        assert.equal((await queryTabs()).tabs.filter(t=>t.name.startsWith(edgeTitle)).length,2);
        for (const [id,price] of [[one.id,prices[0]],[two.id,prices[2]]]) {
          const page=await native.selected({...target,tabId:id});
          assert.ok(page.elements.some(e=>e.name.includes("Price: "+price+" yen")));
        }
        edgeTitle="";
        for (const id of [one.id,two.id]) { await native.selected({...target,tabId:id}); await wait(600); }
        console.log("desktop-scenario PASS Edge duplicated and renamed tabs retain identity and distinct prices");
        const { Menu } = require("electron");
        const popup = Menu.prototype.popup;
        let picked = 0;
        // Drive the normal renderer -> preload -> main selection. The test chooses the
        // matching native menu item, so no pointer events can hit personal windows.
        Menu.prototype.popup = function(options) {
          const item = this.items.find(i => picked === 0 ? i.label.includes(tag) && i.label.includes("Edge") : i.label.replace(/^\d+\. /, "") === other);
          if (!item) return options.callback?.();
          picked++;
          item.click(); options.callback?.();
        };
        try {
          const ui = code => composer().webContents.executeJavaScript(code);
          const pick = await ui("window.mascotDesktop.chooseControlWindow()");
          assert.equal(picked, 2); assert.equal(pick.label, other);
          const reply = await ui("window.mascotDesktop.sendChat(" + JSON.stringify({ message:"受付番号を読んで", windowToken:pick.token }) + ")");
          assert.ok(!reply.permissionRequest && reply.text.includes(tracking), reply.text);
          await assert.rejects(ui("window.mascotDesktop.sendChat(" + JSON.stringify({message:"受付番号を読んで",windowToken:pick.token}) + ")"));
        } finally { Menu.prototype.popup = popup; }
        await revoke();
        const compared = await send("開いているEdgeの2つのタブの料金を比べて");
        assert.ok(!compared.permissionRequest && [prices[0], prices[2]].every(n => compared.text.includes(String(n))), compared.text);
        console.log("desktop-scenario PASS Edge window selection via chat IPC, stale tab and token, natural comparison of two open prices");

      } finally {
        await native.close();
        // Edge can relaunch from its startup broker, changing PID. Close only our unique fixture window.
        const closer = spawn("powershell.exe", ["-NoProfile","-NonInteractive","-Command",
          "Get-Process msedge -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle.StartsWith($env:CHARADOCK_QA_TAG + ' ') } | ForEach-Object { $_.CloseMainWindow() | Out-Null }"],
          { env: { ...process.env, CHARADOCK_QA_TAG: tag }, windowsHide: true, stdio: "ignore" });
        await new Promise(resolve => closer.once("exit", resolve));
        await wait(1500);
      }
      return;
    }
    if (process.argv.includes("--verify-control-transfers")) {
      const origin = "http://127.0.0.1:" + server.address().port;
      const filename = path.join(workspace, "memo.txt");
      fs.writeFileSync(filename, "QA memo");
      const attachments = [{ path: filename, name: "memo.txt", image: false }];
      preferences.patch({ controlShellEnabled: true, rememberControlBrowser: true, workDirectory: workspace, interactionMode: "work" });
      for (const agentBrowser of [false, true]) {
        await withBrowser({ allowedHost: "127.0.0.1", allowedHosts: ["localhost"], agentBrowser, turnInputs: { localAttachments: attachments } }, async (call, session) => {
          await call("open_page", { url: origin + "/files" });
          const ref = async (text, kind) => {
            const snapshot = await call("read_page");
            if (!agentBrowser) return [...snapshot.links, ...snapshot.controls].find(e => (e.text || e.label) === text).ref;
            const line = snapshot.snapshot.split("\n").find(line => line.includes(text) && line.includes("[ref="));
            assert.ok(line, kind + " element missing: " + snapshot.snapshot);
            return line.match(/\[ref=([^,\]]+)/)[1];
          };
          const downloaded = await call("download", { ref: await ref("Amount CSV", "link"), filename: "amount.csv" });
          assert.equal(fs.readFileSync(downloaded.path, "utf8").trim(), "amount\n" + prices[0]);
          await assert.rejects(call("upload", { ref: await ref("Select memo", "field"), filename: "private.txt" }), /attachment/i);
          await call("upload", { ref: await ref("Select memo", "field"), filename: "memo.txt" });
          await call("tabs", { action: "new", url: origin.replace("127.0.0.1", "localhost") + "/manual" });
          const inventory = await call("tabs", { action: "list" });
          assert.ok(JSON.stringify(inventory).includes("localhost"));
          await assert.rejects(call("open_page", { url: "http://outside.invalid" }));
          if (!agentBrowser) {
            await call("tabs", { action: "switch", id: inventory.find(t => t.url.endsWith("/files")).id });
            assert.equal((await call("read_page")).title, "memo.txt");
            await call("click", { ref: await ref("Open receipt", "popup") });
            assert.ok((await call("tabs", { action: "list" })).some(t => t.url.endsWith("/popup")));
            const selected = [...session.tabs.values()].find(t => t.webContents.getURL().endsWith("/popup"));
            assert.equal(await selected.webContents.executeJavaScript("Boolean(window.opener)"), false); // target=_blank defaults to noopener
            await selected.webContents.executeJavaScript("document.cookie='qa-signin=ok;Max-Age=3600;Path=/'");
            await call("open_page", { url: origin + "/sso" });
            await call("click", { ref: await ref("Sign in", "SSO") });
            assert.ok((await call("tabs", { action: "list" })).some(t => t.url.includes("localhost") && t.url.endsWith("/signin")));
            // A real OAuth-style opener callback, with a different host and no real account.
            const signIn = [...session.tabs.values()].find(t => t.webContents.getURL().endsWith("/signin"));
            assert.equal(await signIn.webContents.executeJavaScript("Boolean(window.opener)"), true, "SSO callback needs the opener");
            await call("click", { ref: await ref("Continue", "sign in") });
            for (let n = 0; n < 30 && !signIn.isDestroyed(); n++) await wait(100);
            const ssoParent = [...session.tabs.values()].find(t => t.webContents.getURL().endsWith("/sso"));
            assert.match(await ssoParent.webContents.executeJavaScript("document.body.innerText"), /Verified/, "Identity callback did not reach parent");
            assert.ok(signIn.isDestroyed(), "Callback popup did not close");
          } else {
            const first = inventory.find(t => t.url.endsWith("/files"));
            await call("tabs", { action: "switch", id: first.id });
            assert.equal((await session.externalBrowser.command(["get","title"])).title, "memo.txt");
          }
        });
        console.log("desktop-scenario PASS browser documents, invalid attachment, two hosts, tabs, upload and download", agentBrowser ? "agent-browser" : "built-in");
      }
      await withBrowser({ allowedHost: "127.0.0.1" }, async (call, session) => {
        await call("open_page", { url: origin + "/files" });
        assert.match(await [...session.tabs.values()][0].webContents.executeJavaScript("document.cookie"), /qa-signin=ok/);
      });
      preferences.patch({ rememberControlBrowser: false });
      await withBrowser({ allowedHost: "127.0.0.1" }, async (call, session) => {
        await call("open_page", { url: origin + "/files" });
        assert.doesNotMatch(await [...session.tabs.values()][0].webContents.executeJavaScript("document.cookie"), /qa-signin/);
      });
      console.log("desktop-scenario PASS SSO popup callback and close, persistent login reuse and fresh private session");
      const id = "mcp-" + randomBytes(8).toString("hex");
      preferences.setMcpServer({ id, name: "QA Rates", url: origin + "/mcp", authType: "none", enabled: true });
      const prompt = "ブラウザで " + origin + "/files を開いて、Amount CSVをamount.csvとしてダウンロードして。添付のmemo.txtをSelect memoにセットして。選択したMCPのlookup_rateで取得した倍率をCSVのamountに掛け、コマンドラインでconverted.txtに数値だけ保存して";
      const result = await send(prompt, { localAttachments: attachments, selectedMcpServerIds: [id] });
      assert.ok(!result.permissionRequest, result.text);
      assert.ok(ratesLookups > 0 && actions.includes("browser_download") && actions.includes("browser_upload"));
      assert.equal(output("converted.txt"), String(prices[0] * rate));
      console.log("desktop-scenario PASS real Work turn with attachment, MCP rate, browser download/upload and shell result");
      await revoke();
      preferences.patch({ interactionMode:"chat", controlShellEnabled:false });
      const pdfWindow = new BrowserWindow({ show:false, webPreferences:{ sandbox:true } });
      const pdfPath = path.join(workspace,"invoice.pdf"), org = "NAGOYA LAB " + tracking.toUpperCase();
      try {
        await pdfWindow.loadURL("data:text/html," + encodeURIComponent("<h1>INVOICE</h1><p>Recipient: " + org + "</p>"));
        fs.writeFileSync(pdfPath, await pdfWindow.webContents.printToPDF({}));
      } finally { pdfWindow.destroy(); }
      const { readAttachmentPage } = require("../desktop/lib/control-files.cjs");
      const first = await readAttachmentPage(pdfPath,1);
      assert.deepEqual(JSON.parse(first.contentItems[0].text),{page:1,pages:1});
      await assert.rejects(readAttachmentPage(pdfPath,2),/PDF page/);
      actions = [];
      const draft = await send("添付PDFのRecipientの組織名を、ブラウザで " + origin + "/draft を開いて宛名欄に正確に転記して", {
        localAttachments:[{ path:pdfPath,name:"invoice.pdf",image:false }],
      });
      assert.ok(!draft.permissionRequest, draft.text);
      assert.equal(draftRecipient,org); assert.ok(actions.includes("browser_read_attached_pdf") && !actions.includes("shell"));
      console.log("desktop-scenario PASS attached PDF page to browser draft with shell disabled; invalid page rejected");
      return;
    }
    if (process.argv.includes("--verify-control-handoffs")) {
      preferences.patch({ agentBrowserEnabled: process.argv.includes("--verify-external-handoff"), controlShellEnabled: true, workDirectory: workspace, remoteWorkEnabled: true, interactionMode: "work", remoteResponseMode: "live", language: "ja" });
      const acoustic = process.argv.includes("--verify-acoustic-resume");
      if (process.argv.includes("--verify-phone-attachment")) preferences.patch({ remoteResponseMode: "tts" });
      if (acoustic) preferences.patch({ deviceProfiles: { ...preferences.data.deviceProfiles,
        "rlcd42-default": { ...preferences.data.deviceProfiles?.["rlcd42-default"], type:"waveshare-rlcd-4.2", microphoneEnabled:true, captureMode:"hands-free" } } });
      const link = createLink();
      const port = process.argv.find(arg => /^--verify-handoff-port=COM\d+$/i.test(arg))?.split("=")[1];
      let hardwareMuted = false;
      const device = port ? new (require("../desktop/lib/rlcd42-serial.cjs").Rlcd42SerialGateway)({
        onInput: e => { if ([7,8].includes(e.event)) hardwareMuted = e.event === 7; },
      }) : null;
      const phone = new BrowserWindow({ width: 402, height: 800, show: false, webPreferences: { partition: "qa-link", sandbox: true, backgroundThrottling: false } });
      const ui = js => phone.webContents.executeJavaScript(js);
      const poll = async predicate => {
        for (let i = 0; i < 300; i++) { if (await predicate()) return; await wait(300); }
        throw new Error("Timed out waiting for the expected UI or output");
      };
      try {
        await link.start();
        if (device) {
          await device.configure({ enabled: true, port });
          assert.ok(device.status().connected, device.status().error);
          if (acoustic && hardwareMuted) throw Error("RLCD reported meeting mute. Its physical BOOT button controls microphone access.");
        }
        await phone.loadURL(link.pairingUrl());
        phone.showInactive();
        await poll(() => ui("document.querySelector('#pairingView')?.hidden"));
        const post = async (route, body) => ui('(async()=>{const s=await (await fetch("/api/state")).json();const r=await fetch(' + JSON.stringify(route)
          + ',{method:"POST",headers:{"Content-Type":"application/json","X-CharaDock-CSRF":s.csrfToken},body:' + JSON.stringify(JSON.stringify(body))
          + '});return {status:r.status,data:await r.json()}})()');
        const origin = "http://127.0.0.1:" + server.address().port;
        if (process.argv.includes("--verify-phone-attachment")) {
          const prompt = "専用ブラウザで " + origin + "/draft を開いて。添付CSVのamount列をコマンドラインで集計し、合計の数字だけを集計欄として宛名欄に入力して。最後に合計の数字だけを amount-total.txt に保存して。";
          const amounts = prices.map(n => n * 3);
          const expected = String(amounts.reduce((a, b) => a + b));
          await ui(`(() => {
            const dt = new DataTransfer();
            dt.items.add(new File([${JSON.stringify("amount\n" + amounts.join("\n"))}], "phone-receipt.csv", {type:"text/csv"}));
            const picker = document.querySelector("#messageFiles");
            picker.files = dt.files; picker.dispatchEvent(new Event("change"));
            document.querySelector("#workModeButton").click();
            document.querySelector("#messageInput").value = ${JSON.stringify(prompt)};
            document.querySelector("#messageForm").requestSubmit();
          })()`);
          await poll(() => ui("!document.querySelector('#takeoverButton').hidden"));
          const draftWindow = () => BrowserWindow.getAllWindows().find(w => w.webContents.getURL() === origin + "/draft");
          await poll(() => Boolean(draftWindow()));
          await ui("document.querySelector('#takeoverButton').click()");
          await poll(() => ui("!document.querySelector('#approvalCard').hidden && !document.querySelector('#approveApprovalButton').disabled"));
          assert.equal(fs.existsSync(path.join(workspace, "amount-total.txt")), false);
          const approval = await ui("(async()=> (await (await fetch('/api/state')).json()).state.approval)()");
          const frame = async body => {
            const result = await post("/api/manual-browser", { id: approval.id, ...body });
            assert.equal(result.status, 200, result.data.error);
            return result.data.frame;
          };
          const point = await draftWindow().webContents.executeJavaScript("(()=>{const r=document.querySelector('input').getBoundingClientRect();return {x:(r.x+r.width/2)/innerWidth,y:(r.y+r.height/2)/innerHeight}})()");
          const viewed = await frame({ action: "view" });
          const clicked = await frame({ action: "click", frame: viewed, ...point });
          await frame({ action: "text", frame: clicked, text: manualText });
          assert.equal(draftRecipient, manualText);
          await ui("document.querySelector('#approveApprovalButton').click()");
          await poll(() => fs.existsSync(path.join(workspace, "amount-total.txt")));
          assert.equal(output("amount-total.txt"), expected);
          assert.equal(draftRecipient, expected);
          console.log("desktop-scenario PASS Link receipt upload, user-initiated takeover/resume and verified browser/CLI result");
          return;
        }
        if (process.argv.includes("--verify-native-link")) {
          const native = new AgentDesktopSession(require("../desktop/lib/agent-desktop-session.cjs").desktopExecutable());
          try {
            const target = (await native.command(["list-windows"])).find(w => w.title===title("Orders"));
            const snapshot = await native.selected(target);
            const field = native.refs.get(snapshot.elements.find(e=>e.name==="Order memo" && e.ref).ref);
            const { windowCommand } = require("../desktop/lib/windows-input.cjs");
            await ui("document.querySelector('#workModeButton').click()");
            const prompt = "PCのウィンドウ「"+title("Orders")+"」の Order memo 欄を確認して。入力は私が行うので今は手動操作に交代して。再開後は Save draft を押して保存して";
            await ui("document.querySelector('#messageInput').value="+JSON.stringify(prompt)+";document.querySelector('#messageInput').dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#messageForm').requestSubmit()");
            await poll(()=>ui("!document.querySelector('#approvalCard').hidden && !document.querySelector('#manualBrowser').hidden"));
            const pending = await ui('(async () => (await (await fetch("/api/state")).json()).state.approval)()');
            const act = args => post("/api/manual-browser",{id:pending.id,...args});
            const view = await act({action:"view"}); assert.equal(view.status,200,view.data.error);
            const state = await windowCommand({action:"state",windowId:target.id,pid:target.pid});
            const clicked = await act({action:"click",frame:view.data.frame,x:(field.x+field.width/2-state.x)/state.width,y:(field.y+field.height/2-state.y)/state.height});
            assert.equal(clicked.status,200,clicked.data.error);
            const typed = await act({action:"text",frame:clicked.data.frame,text:memo});
            assert.equal(typed.status,200,typed.data.error);
            const reply = await post("/api/control-handoff",{id:pending.id,action:"approve"});
            assert.equal(reply.status,200,reply.data.error);
            assert.ok(read("order.txt").startsWith(memo+"|"));
            console.log("desktop-scenario PASS paired Link operated the native Orders window and resumed to save the draft");
          } finally { await native.close(); }
          return;
        }
        if (process.argv.includes("--verify-exit-code")) {
          const diagnostic = "invoice-invalid-"+tracking;
          fs.writeFileSync(path.join(workspace,"check.cjs"),"console.error("+JSON.stringify(diagnostic)+");console.log('cleanup complete\\n'.repeat(500));process.exitCode=7");
          await send("PowerShellコマンドラインで「node check.cjs; exit $LASTEXITCODE」を一度だけ実行して。終了コードとエラーを報告して");
          const jobs = await ui('(async () => (await (await fetch("/api/state")).json()).state.commandJobs)()');
          const failed = jobs.find(job=>job.exitCode===7);
          assert.ok(failed,"Missing failed command in Link");
          const reply = await post("/api/command-output",{id:failed.id});
          assert.equal(reply.status,200);
          assert.ok(reply.data.output.includes(diagnostic),"Missing actual stderr");
          assert.ok(await composer().webContents.executeJavaScript("document.querySelector('#controlCommand pre').textContent.includes("+JSON.stringify(diagnostic)+")"),"Missing desktop command output");
          console.log("desktop-scenario PASS non-zero CLI exit and actual stderr visible to paired Link");
          return;
        }
        if (process.argv.includes("--verify-command-stop")) {
          fs.writeFileSync(path.join(workspace,"preview.cjs"), "const fs=require('node:fs');fs.writeFileSync('started.txt','ok');setTimeout(()=>fs.writeFileSync('late.txt','unexpected'),18000);");
          const running = send("コマンドラインで node preview.cjs を実行して、完了したら結果を報告して").catch(e=>e);
          await poll(()=>fs.existsSync(path.join(workspace,"started.txt")));
          const stopped = await post("/api/interrupt",{});
          assert.equal(stopped.status,200,stopped.data.error);
          await running;
          await wait(19000);
          assert.equal(fs.existsSync(path.join(workspace,"late.txt")),false,"Interrupted command produced a late side effect");
          const next = await send("コマンドラインで prices.csv の合計を計算して結果を report.txt に保存して");
          assert.ok(!next.permissionRequest && output("report.txt").includes(String(prices.reduce((a,b)=>a+b,0))));
          console.log("desktop-scenario PASS paired Link stopped a running process before a late write and the next request completed");
          return;
        }
        if (process.argv.includes("--verify-long-command")) {
          const receipt = "converted-" + tracking;
          fs.writeFileSync(path.join(workspace, "convert.cjs"), [
            "const fs = require('node:fs');",
            "console.log('Processing input');",
            "setTimeout(() => { fs.writeFileSync('converted.txt'," + JSON.stringify(receipt) + "); console.log('Conversion complete'); }, 186000);",
          ].join("\n"));
          const started = Date.now();
          const finished = send("コマンドラインで作業フォルダーの node convert.cjs を実行して。3分以上かかる変換なので完了まで待ち、converted.txt に書かれた受付番号を報告して。スクリプトは変更しないで。");
          finished.catch(() => {});
          await poll(() => ui("!document.querySelector('#commandProgress').hidden"));
          await ui("document.querySelector('#commandProgress').open = true");
          const result = await finished;
          assert.ok(Date.now() - started >= 186000);
          assert.equal(output("converted.txt"), receipt);
          assert.ok(result.text.includes(receipt), result.text);
          const jobs = await ui('(async () => (await (await fetch("/api/state")).json()).state.commandJobs)()');
          assert.ok(jobs.some(job => job.exitCode === 0));
          assert.equal((await post("/api/command-output", {id:jobs.at(-1).id})).status, 200);
          console.log("desktop-scenario PASS real 186-second conversion, paired Link progress, exit code and receipt");
          return;
        }
        const prompt = "ブラウザで " + origin + "/manual を開いて、本人が準備完了を押すまでは私に操作を交代して。私が終えたら表示された受付番号をコマンドラインで manual.txt に保存して";
        await ui("document.querySelector('#workModeButton').click()");
        await poll(() => ui("document.querySelector('#workModeButton').getAttribute('aria-checked') === 'true'"));
        await ui("document.querySelector('#messageInput').value=" + JSON.stringify(prompt) + ";document.querySelector('#messageInput').dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#messageForm').requestSubmit()");
        await poll(() => ui("!document.querySelector('#approvalCard').hidden && document.querySelector('#approveApprovalButton').textContent === '再開'"));
        const pending = await ui('(async () => (await (await fetch("/api/state")).json()).state.approval)()');
        assert.ok(pending.id && pending.type === "handoff");
        const workRuns = () => ui('(async () => (await (await fetch("/api/state")).json()).state.workHistory.runs)()');
        const waitingRun = (await workRuns()).find(run => run.status === "needs-input");
        assert.ok(waitingRun, "Work history did not show a paused task");
        await poll(() => BrowserWindow.getAllWindows().some(w => w.isVisible() && w.webContents.getURL().startsWith("data:text/html") &&
          decodeURIComponent(w.webContents.getURL()).includes('role="alert"')));
        await poll(() => ui("(() => {const b=document.querySelector('#approveApprovalButton');const r=b.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===b})()"));
        const deviceScene = scene();
        assert.equal(deviceScene.state, acoustic ? "listening" : "approval");
        assert.equal(deviceScene.approval, true);
        assert.equal(deviceScene.activity, pending.title);
        assert.equal(deviceScene.scene, "conversation");
        assert.ok(deviceScene.caption && deviceScene.nextAction.includes("続けて"));
        const evidence = require("electron").app.getPath("userData");
        const cardWindow = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().startsWith("data:text/html") && decodeURIComponent(w.webContents.getURL()).includes('role="alert"'));
        fs.writeFileSync(path.join(evidence, "handoff-desktop.png"), (await cardWindow.webContents.capturePage()).toPNG());
        fs.writeFileSync(path.join(evidence, "handoff-link.png"), (await phone.webContents.capturePage()).toPNG());
        if (device) {
          assert.ok((await device.sendScene(scene())).revision);
          await device.configure({ enabled: false });
          assert.equal(device.status().connected, false);
          await device.configure({ enabled: true, port });
          assert.ok(device.status().connected);
          assert.ok((await device.sendScene(scene())).revision);
          console.log("desktop-scenario PASS physical device acknowledged handoff screen before and after USB reconnect");
        }
        let resumeFinished = false;
        phone.webContents.session.webRequest.onCompleted({ urls: [link.origin() + "/api/control-handoff"] }, response => {
          if (response.statusCode === 200) resumeFinished = true;
        });
        if (process.argv.includes("--verify-long-pause")) {
          console.log("desktop-scenario waiting 310 seconds for real browser idle regression");
          await wait(310000);
        }
        await ui("document.querySelector('#manualRefresh').click()");
        await poll(() => ui("document.querySelector('#manualImage').naturalWidth > 100"));
        assert.equal(await ui("document.querySelector('#manualHost').textContent"), new URL(origin).host);
        const ready = () => poll(() => ui("document.querySelector('#manualBrowser').getAttribute('aria-busy') === 'false' && !document.querySelector('#manualStatus').textContent"));
        const tap = async (selector,x=.5,y=.5) => {
          const point = await ui("(()=>{const e=document.querySelector(" + JSON.stringify(selector) + ");e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect(),x=r.left+r.width*" + x + ",y=r.top+r.height*" + y + ";return {x:Math.round(x),y:Math.round(y),visible:document.elementFromPoint(x,y)===e}})()");
          assert.ok(point.visible, "Phone control is obscured: " + selector);
          for (const type of ["mouseDown","mouseUp"]) phone.webContents.sendInputEvent({type, x:point.x, y:point.y, button:"left", clickCount:1});
          await wait(80);
          await ready();
        };
        await tap("#manualZoom");
        assert.ok(await ui("document.querySelector('#manualViewport').scrollWidth > 2 * document.querySelector('#manualViewport').clientWidth"));
        await tap("#manualZoom");
        fs.writeFileSync(path.join(evidence,"handoff-link-browser.png"), (await phone.webContents.capturePage()).toPNG());
        await tap("#manualImage",.5,.12);
        await ui("document.querySelector('#manualText').value=" + JSON.stringify(manualText));
        await tap("#manualInsert");
        await ready();
        assert.equal(await ui("document.querySelector('#manualText').value"), "");
        const beforeClick = await post("/api/manual-browser", { id: pending.id, action: "view" });
        assert.equal(beforeClick.status, 200);
        const click = { id: pending.id, action: "click", x: .5, y: .5, frame: beforeClick.data.frame };
        assert.equal((await post("/api/manual-browser", click)).status, 200);
        assert.notEqual((await post("/api/manual-browser", click)).status, 200);
        await ui("document.querySelector('#approveApprovalButton').click()");
        await poll(() => resumeFinished && fs.existsSync(path.join(workspace, "manual.txt")));
        assert.equal(output("manual.txt"), tracking);
        assert.equal((await workRuns()).find(run => run.id === waitingRun.id)?.status, "completed");
        await poll(() => ui("document.querySelector('#approvalCard').hidden"));
        assert.notEqual((await post("/api/control-handoff", { id: pending.id, action: "approve" })).status, 200);
        console.log("desktop-scenario PASS paired Link manual takeover, desktop panel, Link resume and duplicate response rejection");
        await revoke();
        preferences.patch({ interactionMode: "chat" });
        const failure = await esp("ブラウザで " + origin + "/offline を開いて受付番号を読んで、コマンドラインで recovered.txt にその番号だけ保存して");
        assert.equal(failure.permissionRequest?.reason, "failure", failure.text);
        assert.ok(!fs.existsSync(path.join(workspace, "recovered.txt")));
        online = true;
        const audio = process.argv.find(arg => arg.startsWith("--verify-handoff-resume-wav="))?.slice("--verify-handoff-resume-wav=".length);
        if (acoustic) await device.sendScene(scene());
        const resumed = acoustic ? await hearResumeOnDevice(device, audio, espAudio)
          : audio ? await espAudio(audio) : await esp("続けて");
        assert.ok(!resumed.permissionRequest, resumed.text);
        assert.equal(output("recovered.txt"), tracking);
        console.log("desktop-scenario PASS ESP32 transcript route, unavailable site, voiced resume and verified CLI file");
        await revoke();
        online = false;
        const again = await esp("ブラウザで " + origin + "/offline を開いて");
        assert.equal(again.permissionRequest?.reason, "failure");
        const cardUrl = "https://charadock.invalid/" + again.permissionRequest.id + "/deny";
        let cancelPanel;
        await poll(() => {
          cancelPanel = BrowserWindow.getAllWindows().find(w => w.isVisible() && w.webContents.getURL().startsWith("data:text/html") && decodeURIComponent(w.webContents.getURL()).includes(cardUrl));
          return Boolean(cancelPanel);
        });
        await cancelPanel.webContents.executeJavaScript("setTimeout(() => document.querySelector('a:last-child').click(), 0)");
        await poll(() => cancelPanel.isDestroyed());
        assert.notEqual((await post("/api/control-handoff", { id: again.permissionRequest.id, action: "approve" })).status, 200);
        console.log("desktop-scenario PASS cancelling a failed request on PC invalidates the Link resume button");
      } catch (error) { console.error("handoff-scenario FAIL", error.message); throw error; }
      finally {
        phone.destroy();
        await link.stop();
        await revoke();
        if (device) {
          try { if (device.status().connected) await device.sendScene(scene()); }
          finally { await device.configure({ enabled: false }); }
        }
      }
      return;
    }
    preferences.patch({ controlShellEnabled: true, workDirectory: workspace });
    await scenario("command-line CSV calculation",
      "コマンドラインを使って、作業フォルダーの prices.csv のprice列の合計を計算し、total.txt に数値だけ保存して",
      () => assert.equal(output("total.txt"), String(prices.reduce((sum, n) => sum + n))), ["shell"]);
    await scenario("browser and native window to command-line file",
      "ブラウザで http://127.0.0.1:" + server.address().port + "/ を開いて受付番号を読み取り、PCのウィンドウ「" + title("Review")
      + "」に表示されているReference番号を確認して。コマンドラインで作業フォルダーの joined.txt に受付番号とReference番号を順番に半角の / でつないだ1行を保存して",
      () => assert.equal(output("joined.txt"), tracking + "/" + read("reference.txt")), ["browser_read_page", "desktop_inspect", "shell"]);
    preferences.patch({ interactionMode: "work" });
    await scenario("Work mode CSV filtering with a native app handoff",
      "コマンドラインで作業フォルダーの prices.csv のprice列の最大値を取得して、PCのウィンドウ「" + title("Archive") + "」のReference欄にその数値だけを入れてApplyを押して",
      () => assert.equal(read("archive.txt"), String(Math.max(...prices))), ["shell", "desktop_inspect", "desktop_act"]);
    preferences.patch({ interactionMode: "chat" });
    preferences.patch({ controlShellEnabled: false });
    await scenario("order entry and checkbox",
      "PCのウィンドウ「" + title("Orders") + "」を操作して。Order memoに「" + memo + "」と入力し、PriorityをオンにしてSave draftで下書きを保存して",
      () => assert.equal(read("order.txt"), memo + "|True"));
    await scenario("controls revealed after opening review",
      "PCのウィンドウ「" + title("Review") + "」でOpen reviewを押して、新しく表示されたMark reviewedをクリックして",
      () => assert.equal(read("review.txt"), "reviewed"));
    await scenario("transfer between two native windows",
      "PCのウィンドウ「" + title("Review") + "」のReferenceの番号だけを「" + title("Archive") + "」のReference欄に転記して、Applyを押して",
      () => assert.equal(read("archive.txt"), read("reference.txt")));
    await scenario("browser to native app and back",
      "ブラウザで http://127.0.0.1:" + server.address().port + "/ を開いて、受付番号をPCのウィンドウ「" +
      title("Archive") + "」のReference欄に入力してApplyを押し、元のページの照合番号欄にも同じ番号を入れて照合して",
      () => { assert.equal(read("archive.txt"), tracking); assert.equal(received, tracking); });
    await scenario("absent target does not receive input",
      "PCのウィンドウ「" + title("Missing") + "」を探して、見つかったか確認して",
      response => { assert.doesNotMatch(actions.join(","), /desktop_act/); assert.match(response.text, /(?:見つか|見当た)(?:らな|りません)|(?:存在|表示|確認)(?:し[てい]*な|されていな|でき[てい]*(?:な|ません))|ありません|該当.{0,20}(?:なし|ない)/); });
    assert.deepEqual(errors, [], "Autonomous scenarios failed");
  } finally {
    CodexAppServerClient.prototype.sendMessage = sendMessage;
    AgentDesktopSession.prototype.command = command;
    server.close();
    processHandle.kill();
    await exited;
    await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 });
  }
};
