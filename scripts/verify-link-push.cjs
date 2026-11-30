// SPDX-License-Identifier: Apache-2.0
// Windows Edge, fresh profile; exercise the installed production worker while
// the Link page is closed. CDP supplies a test push without a vendor account.
const { RemoteCompanionServer } = require("../desktop/lib/remote-server.cjs");
const { createLinkPush } = require("../desktop/lib/link-push.cjs");
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function run() {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "charadock-link-push-"));
  const edge = path.join(process.env["ProgramFiles(x86)"], "Microsoft", "Edge", "Application", "msedge.exe");
  const link = new RemoteCompanionServer({ address: "127.0.0.1", port: 0, allowLoopbackForTests: true,
    push: createLinkPush(path.join(profile, "vapid.json")) });
  await link.start();
  const origin = link.origin();
  const child = spawn(edge, ["--headless=new", "--disable-extensions", "--remote-debugging-port=0",
    "--user-data-dir=" + profile, "--no-first-run", "about:blank"], { windowsHide: true, stdio: "ignore" });
  const closed = new Promise(resolve => child.once("exit", resolve));
  let socket;
  try {
    let port;
    for (let i = 0; i < 100 && !port; i++) {
      port = await fs.readFile(path.join(profile, "DevToolsActivePort"), "utf8").then(v => v.split("\n")[0]).catch(() => null);
      if (!port) await wait(100);
    }
    assert.ok(port, "Edge did not start");
    const { webSocketDebuggerUrl } = await (await fetch("http://127.0.0.1:" + port + "/json/version")).json();
    socket = new WebSocket(webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    let seq = 0, registrationId;
    const pending = new Map();
    socket.onmessage = ({ data }) => {
      const msg = JSON.parse(data);
      if (msg.method === "ServiceWorker.workerRegistrationUpdated") {
        registrationId = msg.params.registrations.find(r => r.scopeURL === origin + "/" && !r.isDeleted)?.registrationId || registrationId;
      }
      pending.get(msg.id)?.(msg);
    };
    function command(method, params = {}, sessionId) {
      const id = ++seq;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(id); reject(Error("Timed out: " + method)); }, 15000);
        pending.set(id, msg => { clearTimeout(timer); pending.delete(id); msg.error ? reject(Error(msg.error.message)) : resolve(msg.result); });
        socket.send(JSON.stringify({ id, method, params, sessionId }));
      });
    }
    async function tab(url) {
      const { targetId } = await command("Target.createTarget", { url });
      const { sessionId } = await command("Target.attachToTarget", { targetId, flatten: true });
      return { targetId, sessionId };
    }
    async function evaluate(sessionId, expression) {
      const result = await command("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    }
    await command("Browser.grantPermissions", { origin, permissions: ["notifications"] });
    const driver = await tab("about:blank");
    const page = await tab(origin);
    await command("ServiceWorker.enable", {}, page.sessionId);
    await evaluate(page.sessionId, "navigator.serviceWorker.register('/service-worker.js').then(()=>navigator.serviceWorker.ready).then(()=>true)");
    assert.ok(registrationId);
    const viaProvider = process.argv.includes("--via-push-service");
    if (viaProvider) {
      await evaluate(page.sessionId, `(async()=>{
        const pair = await fetch("/api/pair", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({token:${JSON.stringify(link.pairingToken)}})});
        const {csrfToken}=await pair.json();
        async function post(body){
          const r=await fetch("/api/push",{method:"POST",headers:{"Content-Type":"application/json","X-CharaDock-CSRF":csrfToken},body:JSON.stringify(body)});
          if(!r.ok)throw Error("Push settings HTTP "+r.status);
          return r.json();
        }
        const {key}=await post({action:"key"});
        const bytes=Uint8Array.from(atob(key.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
        const reg=await navigator.serviceWorker.ready;
        const sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes});
        return post({action:"subscribe",subscription:sub.toJSON()});
      })()`);
    }
    await command("Target.closeTarget", { targetId: page.targetId });
    console.log("Link closed; delivering test push to its registered worker");
    await command("ServiceWorker.enable", {}, driver.sessionId);
    const notice = { kind: "done", tag: "work-qa-done" };
    if (viaProvider) {
      link.publish("state", { workHistory: { runs: [{ id: "qa-done", status: "running" }] } });
      link.publish("history", { runs: [{ id: "qa-done", status: "completed" }] });
    }
    else await command("ServiceWorker.deliverPushMessage", { origin, registrationId, data: JSON.stringify(notice) }, driver.sessionId);
    const check = await tab(origin + "/remote.css");
    console.log("Reading Edge notification history");
    const titles = await evaluate(check.sessionId, `(async()=>{
      const reg=await navigator.serviceWorker.getRegistration("/");
      for(let i=0;i<50;i++){
        const notices=await reg.getNotifications({tag:"work-qa-done"});
        if(notices.length){const titles=notices.map(n=>n.title);notices.forEach(n=>n.close());return titles}
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      return [];
    })()`);
    assert.deepEqual(titles, ["Workが完了しました"]);
    console.log("PASS Windows Edge displayed the worker notification with the Link page closed", viaProvider ? "(push service)" : "(browser test event)");
    await command("Browser.close").catch(() => {});
  } finally {
    socket?.close();
    child.kill();
    await closed;
    await link.stop();
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
