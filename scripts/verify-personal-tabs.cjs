// SPDX-License-Identifier: Apache-2.0
// Run with a Chrome for Testing executable. The fixture uses its own profile.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { setTimeout: wait } = require("node:timers/promises");
const { PersonalTabs } = require("../desktop/lib/personal-tabs.cjs");

async function run(binary) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "charadock-existing-tabs-"));
  const bridge = new PersonalTabs(dir);
  const server = http.createServer((req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end('<title>Order</title><p>' + (req.url === "/a" ? "First" : "Second") + '</p><label>Memo<input></label><output></output><button onclick="location.reload()">Reload</button><script>document.querySelector("input").oninput=e=>document.querySelector("output").textContent=e.target.value</script>');
  });
  let chrome;
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = "http://127.0.0.1:" + server.address().port;
    const extension = await bridge.install(["127.0.0.1"]);
    const manifest = () => JSON.parse(fs.readFileSync(path.join(extension, "manifest.json"), "utf8"));
    assert.ok(!manifest().host_permissions.includes("https://*/*"));
    assert.equal(await bridge.install([]), extension);
    assert.deepEqual(manifest().host_permissions.sort(), ["http://*/*", "https://*/*"]);
    const profile = path.join(dir, "chrome");
    chrome = spawn(binary, ["--user-data-dir=" + profile, "--headless=new", "--remote-debugging-port=0", "--no-proxy-server", "--load-extension=" + extension,
      "--disable-extensions-except=" + extension, "--no-first-run", "--no-default-browser-check", "--disable-component-update",
      "--disable-background-networking", "about:blank"], { stdio: "ignore", windowsHide: true, cwd: dir });
    const debugFile = path.join(profile, "DevToolsActivePort");
    for (let n = 0; n < 80 && !fs.existsSync(debugFile); n++) await wait(100);
    const debugPort = fs.readFileSync(debugFile, "utf8").split("\n")[0].trim();
    for (const url of [base + "/a", base.replace("127.0.0.1", "localhost") + "/b"]) {
      const created = await fetch("http://127.0.0.1:" + debugPort + "/json/new?" + encodeURIComponent(url), { method: "PUT" });
      assert.ok(created.ok);
    }
    const task = { inputAbort: new AbortController() };
    const call = args => bridge.perform(task, args, []);
    let tabs;
    for (let n = 0; n < 100; n++) {
      if (chrome.exitCode !== null) throw Error("Fixture browser exited " + chrome.exitCode);
      if (bridge.socket) {
        tabs = await call({ action: "list" });
        if (tabs.length === 2 && tabs.every(t => t.title === "Order")) break;
      }
      await wait(250);
    }
    assert.equal(tabs?.length, 2, "two fixture tabs must connect");
    const [a, b] = ["/a", "/b"].map(suffix => tabs.find(t => t.url.endsWith(suffix)).tab);
    const first = await call({ action: "read", tab: a });
    assert.match((await call({ action: "read", tab: b })).text, /Second/);
    assert.match(first.text, /First/);
    const vm = require("node:vm");
    const source = fs.readFileSync(path.join(__dirname, "../desktop/main.cjs"), "utf8");
    const runtime = vm.createContext({ personalTabs:bridge, preferences:{ data:{personalTabsEnabled:true} },
      configuredBrowserSites:()=>[], normalizeBrowserToolName:name=>name.replace(/^browser_/, ""), browserData:value=>value });
    vm.runInContext(source.match(/^async function handleBrowserToolCall\([^]*?^}/m)[0], runtime);
    const selected = task.personalTabs.get(b);
    const selectedTask = { active:true, inputAbort:new AbortController(), selectedWindow:{connection:bridge.socket,personal:selected} };
    const selectedPage = await runtime.handleBrowserToolCall(selectedTask,{tool:"browser_personal_tab",arguments:{action:"read",tab:"selected"}});
    assert.match(selectedPage.text,/Second/);
    assert.equal(selectedTask.selectionObserved,true);
    // A fresh read becomes the authority for that document's element refs.
    const latest = await call({ action:"read", tab:b });
    const field = latest.controls.find(item => item.name === "Memo").ref;
    assert.match((await call({ action: "fill", tab: b, ref: field, text: "受付 42" })).text, /受付 42/);
    await assert.rejects(call({ action: "fill", tab: b, ref: field, text: "old" }), /Read/);
    assert.doesNotMatch((await call({ action: "read", tab: a })).text, /受付 42/);
    const current = await call({ action: "read", tab: b });
    const reload = current.controls.find(item => item.name === "Reload");
    await call({ action: "click", tab: b, ref: reload.ref }).catch(() => {});
    await wait(750);
    assert.doesNotMatch((await call({ action: "read", tab: b })).text, /受付 42/);
    await assert.rejects(bridge.perform(task, { action:"read", tab:b }, ["127.0.0.1"]), /permitted tabs/);
    const restricted = await bridge.perform(task, { action:"list" }, ["localhost"]);
    assert.deepEqual(restricted.map(t => new URL(t.url).hostname), ["localhost"]);
    assert.match((await bridge.perform(task, {action:"read", tab:restricted[0].tab}, ["localhost"])).text, /Second/);
    assert.deepEqual(await bridge.perform(task, { action: "list" }, ["other.test"]), []);
    console.log("PASS: existing Chrome profile, two same-title tabs, DOM read/fill/click, isolated input, stale ref, reload, site scope.");
  } finally {
    bridge.close();
    server.close();
    if (chrome && chrome.exitCode === null) {
      const closed = once(chrome, "exit");
      chrome.kill();
      await closed;
    }
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
  }
}
run(process.argv[2]).catch(error => { console.error(error); process.exitCode = 1; });
