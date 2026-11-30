// SPDX-License-Identifier: Apache-2.0
// Run as the main script of Electron on Windows. Sends input to an isolated form.
const { app, BrowserWindow, screen, nativeImage } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const { windowCommand, runWindowsInput } = require("../desktop/lib/windows-input.cjs");
const { useManualBrowser, browserViewState, frameAcceptsKeys, frameTextScript } = require("../desktop/lib/manual-browser.cjs");
const source = fs.readFileSync(path.join(__dirname, "../desktop/main.cjs"), "utf8");
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "charadock-input-"));
app.setPath("userData", profile);
app.whenReady().then(async () => {
  const w = new BrowserWindow({ width: 640, height: 480, autoHideMenuBar: true });
  const html = '<label>A<input id="a"></label><label>B<input id="b"></label><div id="pad" style="margin-top:20px;height:220px;background:lightblue">Drag here</div><div style="height:1200px"></div><script>window.events=[];pad.onpointerdown=e=>{events.push("down");pad.setPointerCapture(e.pointerId)};pad.onpointerup=e=>events.push("up");pad.onpointermove=e=>{if(e.buttons)events.push("move")};pad.onwheel=e=>events.push(e.deltaX?"horizontal":"vertical")</script>';
  await w.loadURL("data:text/html," + encodeURIComponent(html));
  w.restore();
  w.center();
  w.setAlwaysOnTop(true, "floating");
  w.show();
  w.focus();
  const control = { id: "test", active: true, surface: "computer", operationCount: 0, inputAbort: new AbortController() };
  const prefs = { controlWindowsApps: "electron.exe" };
  const ctx = vm.createContext({ screen, process, preferences: { data: prefs }, nativeImage, mainText: (ja,en) => en,
    windowCommand, runWindowsInput, normalizeComputerToolName: name => name.replace(/^computer_/, ""), setTimeout,
    browserWindow: w, browserWindowSessionId: "test", browserViewState, frameAcceptsKeys, frameTextScript, URL, sessionAllowsUrl: () => true });
  for (const name of ["manualBrowserTarget", "computerScreenPoint", "captureComputerDisplay", "computerToolSnapshot", "handleComputerToolCall"]) {
    vm.runInContext(source.match(new RegExp("^(?:async )?function " + name + "\\([^]*?^}", "m"))[0], ctx);
  }
  const input = (tool, args = {}) => ctx.handleComputerToolCall(control, { tool, arguments: args });
  // Always check the foreground identity before sending real Windows input.
  const hwnd = w.getNativeWindowHandle().readBigUInt64LE().toString();
  const base = { windowId: "w-" + hwnd, pid: process.pid };
  const observed = await windowCommand({ action:"state", ...base });
  if (!observed.foreground) await windowCommand({ action:"activate", ...base, expected: observed });
  const own = await windowCommand({ action: "state" });
  assert.equal(own.pid, process.pid, "fixture must own the foreground");
  await input("computer_view");
  const start = w.getContentBounds();
  const at = (x, y) => {
    const p = screen.dipToScreenPoint({ x: start.x+x, y: start.y+y });
    const s = control.snapshot;
    return { x: (p.x-s.target.x)*s.width/s.target.width, y: (p.y-s.target.y)*s.height/s.target.height };
  };
  const from = at(65, 100), to = at(250, 160);
  assert.ok(control.snapshot.target.width > 300 && control.snapshot.target.height > 200, "fixture must be visible");
  console.log("Fixture", start, "physical", [own.x, own.y, own.width, own.height], "start/end", from, to);
  await input("computer_drag", { ...from, toX: to.x, toY: to.y });
  await input("computer_scroll", { ...from, axis:"horizontal", delta:120 });
  const events = await w.webContents.executeJavaScript("window.events");
  for (const event of ["down","move","up","horizontal"]) assert.ok(events.includes(event), event);
  await w.webContents.executeJavaScript('pad.addEventListener("pointerdown",()=>console.log("cancel-fixture-drag"),{once:true})');
  w.webContents.on("console-message", event => {
    if (event.message === "cancel-fixture-drag") control.inputAbort.abort();
  });
  await input("computer_view");
  const releases = events.filter(value => value === "up").length;
  await assert.rejects(input("computer_drag", { ...from, toX: to.x, toY: to.y }), error => {
    if (!control.inputAbort.signal.aborted) throw error;
    return true;
  });
  for (let n=0; n<25 && await w.webContents.executeJavaScript('events.filter(e=>e==="up").length') === releases; n++)
    await new Promise(resolve => setTimeout(resolve,20));
  assert.equal(await w.webContents.executeJavaScript('events.filter(e=>e==="up").length'), releases + 1, "cancel releases the physical button");
  control.inputAbort = new AbortController();
  prefs.controlWindowsApps = "excel.exe";
  await assert.rejects(input("computer_view"), /allowed app/);
  assert.equal(control.snapshot, null);
  Object.assign(control, { active: false, surface: "browser", handoff: { id: "card" }, handoffReady: true });
  const manual = args => useManualBrowser(control, { id:"card", ...args }, "phone", ctx.manualBrowserTarget(control), () => control);
  const js = script => w.webContents.executeJavaScript(script);
  await js("a.focus()");
  const first = await manual({ action:"view" });
  await js("b.focus()");
  await assert.rejects(manual({ action:"text", frame:first.frame, text:"wrong" }), /Refresh/);
  assert.equal(await js("b.value"), "");
  const second = await manual({ action:"view" });
  await manual({ action:"text", frame:second.frame, text:"受付" });
  assert.equal(await js("b.value"), "受付");
  const third = await manual({ action:"view" });
  await js("scrollTo(0,400)");
  await assert.rejects(manual({ action:"click", frame:third.frame, x:0.5,y:0.5 }), /Refresh/);
  console.log("PASS: real drag down/move/up, release on cancel, horizontal wheel, allowlist, focused field, stale scroll, Link input after refresh.");
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
