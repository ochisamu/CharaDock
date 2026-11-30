// SPDX-License-Identifier: Apache-2.0
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { checkProgress, observeProgress } = require("../lib/control-progress.cjs");
const { observeCommand } = require("../lib/control-checkpoint.cjs");
const { RemoteCompanionServer } = require("../lib/remote-server.cjs");
const { createLinkPush, subscription } = require("../lib/link-push.cjs");
const { receiveAttachments } = require("../lib/link-attachments.cjs");

test("processes 75 distinct invoices and stops when two previously seen pages keep alternating", () => {
  const session = {};
  function visit(invoice) {
    checkProgress(session);
    observeProgress(session, { contentItems: [{ type: "inputText", text: JSON.stringify({ ref: crypto.randomUUID(), invoice }) }] });
  }
  for (let n = 0; n < 75; n++) { visit(n); visit(n); }
  for (let n = 0; n < 39; n++) visit(n % 2);
  assert.throws(() => visit(0), /progress/);
});

test("Link keeps the cause and exit status of a failed command after lengthy cleanup", () => {
  for (const aggregated of [true, false]) {
    const session = {}, item = { id: "build", type: "commandExecution" };
    observeCommand(session, { method: "item/started", params: { item } });
    const chunks = ["could not read receipts.csv\n", "cleanup\n".repeat(20000), "cleanup finished"];
    for (const delta of chunks) observeCommand(session, { method: "item/commandExecution/outputDelta", params: { itemId: item.id, delta } });
    observeCommand(session, { method: "item/completed", params: { item: { ...item, exitCode: 7, status: "failed", aggregatedOutput: aggregated ? chunks.join("") : "" } } });
    const job = session.jobs.get(item.id);
    assert.match(job.output, /^could not read receipts.csv/);
    assert.match(job.output, /cleanup finished$/);
    assert.ok(job.output.length <= 65536);
    assert.equal(job.exitCode, 7);
  }
});

test("paired Link sends a receipt and takes over, then the host dispatches notifications with Link closed", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "link-flow-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const sent = [], inputs = [], owners = [];
  const identity = createLinkPush(path.join(root, "key.json"));
  const server = new RemoteCompanionServer({ address: "127.0.0.1", port: 0, allowLoopbackForTests: true,
    push: { publicKey: identity.publicKey, send: async (sub, notice) => sent.push({ sub, notice }) },
    callbacks: { getState: () => ({}), takeover: (id, owner) => { owners.push(owner); return { id }; },
      sendMessage: async (body, owner) => { owners.push(owner); inputs.push(...await receiveAttachments(root, body.attachments)); return { accepted: true }; } },
  });
  await server.start();
  t.after(() => server.stop());
  const origin = server.origin();
  const post = (route, body, headers = {}) => fetch(origin + route, { method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  const pair = await post("/api/pair", { token: server.pairingToken });
  const headers = { Cookie: pair.headers.get("set-cookie").split(";")[0], "X-CharaDock-CSRF": (await pair.json()).csrfToken };
  const receipt = Buffer.from("name,amount\nA,120\nB,340\n");
  const message = { message: "集計して", mode: "work", attachments: [{ name: "領収書.csv", data: receipt.toString("base64") }] };
  assert.equal((await post("/api/message?files=1", message, headers)).status, 200);
  assert.deepEqual(await fs.readFile(inputs[0].path), receipt);
  assert.equal((await post("/api/takeover", { id: "my-task" }, headers)).status, 200);
  assert.match(owners[0], /^[a-f0-9]{64}$/);
  assert.equal(owners[0], owners[1]);
  await assert.rejects(receiveAttachments(root, [{ name: "../receipt.csv", data: "" }]));
  const key = await (await post("/api/push", { action: "key" }, headers)).json();
  assert.equal(key.key, createLinkPush(path.join(root, "key.json")).publicKey());
  const curve = crypto.createECDH("prime256v1");
  const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/local-fixture",
    keys: { p256dh: curve.generateKeys().toString("base64url"), auth: crypto.randomBytes(16).toString("base64url") } };
  assert.equal(subscription({ ...sub, endpoint: "https://localhost/private" }), null);
  assert.equal((await post("/api/push", { action: "subscribe", subscription: sub }, headers)).status, 200);
  assert.equal(server.eventClients.size, 0);
  server.publish("state", { approval: { id: "question" }, workHistory: { runs: [{ id: "r", status: "running" }] } });
  for (let i = 0; i < 2; i++) server.publish("history", { runs: [{ id: "r", status: "completed" }] });
  assert.deepEqual(sent.map(item => item.notice.kind), ["attention", "done"]);
  await post("/api/push", { action: "remove" }, headers);
  server.publish("state", { approval: { id: "next" } });
  assert.equal(sent.length, 2);
});
