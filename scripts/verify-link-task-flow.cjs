// SPDX-License-Identifier: Apache-2.0
// Run with Windows Electron. The only writable browser profile and documents
// belong to this fixture. Both download backends use their production tool path.
const { app, BrowserWindow } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const http = require("node:http");
const { randomBytes } = require("node:crypto");
const { createRequire } = require("node:module");
const main = path.join(__dirname, "../desktop/main.cjs");
const fromMain = createRequire(main);
const source = fs.readFileSync(main, "utf8");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "charadock-export-"));
app.setPath("userData", path.join(root, "profile"));
const { saveDocument, fetchDocument } = fromMain("./lib/control-files.cjs");
const { sessionAllowsUrl } = fromMain("./lib/browser-permission.cjs");
const { AgentBrowserSession } = fromMain("./lib/agent-browser-session.cjs");
let signIns = 0;
const server = http.createServer((req, res) => {
  if (req.url === "/login") {
    res.writeHead(302, { Location: "http://localhost:" + server.address().port + "/signin" }).end();
    return;
  }
  if (req.url === "/signin") {
    signIns++;
    res.writeHead(200, { "Content-Type": "text/html" }).end("<title>Sign in</title>");
    return;
  }
  if (req.method === "POST" && req.url === "/export") {
    res.writeHead(200, { "Content-Type": "text/csv", "Content-Disposition": 'attachment; filename="report.csv"' }).end("amount\n120\n340\n");
    return;
  }
  res.writeHead(200, { "Content-Type": "text/html;charset=UTF-8" }).end(`<title>売上</title>
    <button id="blob">生成CSV</button><form method="POST" action="/export"><button>月次CSV</button></form>
    <script>blob.onclick=()=>{const a=document.createElement("a");a.download="report.csv";
    a.href=URL.createObjectURL(new Blob(["amount\\n120\\n340\\n"],{type:"text/csv"}));a.click()}</script>`);
});

app.whenReady().then(async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = "http://127.0.0.1:" + server.address().port + "/";
  for (const agentBrowser of [false, true]) {
    const session = { id: "qa-" + randomBytes(6).toString("hex"), active: true, allowedHost: "127.0.0.1", siteHosts: [], tabs: new Map(), agentBrowser };
    const context = vm.createContext({ require: fromMain, app, path, randomBytes, setTimeout, AbortController, URL,
      preferences: { data: {} }, refreshControlIndicator() {}, validWorkDirectory: () => root, saveDocument, fetchDocument,
      sessionAllowsUrl, browserWindow: null, browserWindowSessionId: "", activeControlSession: session, retainedControlSession: session });
    for (const name of ["bindControlTab", "browserEvaluate", "browserSnapshot", "markBrowserTarget", "waitForBrowserUpdate",
      "clickMarkedBrowserControl", "browserData", "controlBrowserFile"]) {
      vm.runInContext(source.match(new RegExp("^(?:async )?function " + name + "\\([^]*?^}", "m"))[0], context);
    }
    let tab;
    try {
      if (agentBrowser) {
        session.externalBrowser = new AgentBrowserSession(session.id, session.allowedHost, { siteHosts: session.siteHosts });
        await session.externalBrowser.command(["open", url]);
      } else {
        tab = context.bindControlTab(session, new BrowserWindow({ show: false, webPreferences: { partition: session.id } }));
        context.ensureBrowserWindow = () => tab;
        await tab.loadURL(url);
      }
      for (const label of ["生成CSV", "月次CSV"]) {
        let ref;
        if (agentBrowser) {
          const snap = await session.externalBrowser.perform("read_page", {});
          const tree = JSON.parse(snap.contentItems[0].text).snapshot;
          ref = tree.split("\n").find(line => line.includes(label))?.match(/ref=(page-[\w-]+)/)?.[1];
        } else ref = (await context.browserSnapshot(tab)).controls.find(item => item.label === label)?.ref;
        assert.ok(ref, label);
        const result = await context.controlBrowserFile(session, "download", { ref, filename: "sales.csv" });
        const receipt = JSON.parse(result.contentItems[0].text);
        const rows = fs.readFileSync(path.join(root, receipt.workspaceRelativePath), "utf8").trim().split(/\r?\n/);
        assert.equal(rows.shift(), "amount");
        assert.equal(rows.reduce((total, value) => total + Number(value), 0), 460);
        console.log("PASS", agentBrowser ? "agent-browser" : "Electron", label, "2 rows, total 460");
      }
      const login = url + "login";
      const visit = () => agentBrowser ? session.externalBrowser.command(["open", login]) : tab.loadURL(login);
      const before = signIns;
      await visit();
      assert.equal(signIns, before + 1, "blank site list follows the cross-host sign-in");
      session.siteHosts = ["127.0.0.1"];
      if (agentBrowser) {
        await session.externalBrowser.close();
        session.externalBrowser = new AgentBrowserSession(session.id, session.allowedHost, { siteHosts: session.siteHosts });
      }
      await visit().catch(() => {});
      assert.equal(signIns, before + 1, "restricted sign-in did not reach the other host");
      console.log("PASS", agentBrowser ? "agent-browser" : "Electron", "open and restricted cross-site sign-in");
    } finally {
      if (tab && !tab.isDestroyed()) tab.destroy();
      await session.externalBrowser?.close();
    }
  }

}).then(() => app.exit(0), error => { console.error(error); app.exit(1); }).finally(() => server.close());
app.on("window-all-closed", () => {});
