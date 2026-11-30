// SPDX-License-Identifier: Apache-2.0
const test = require("node:test");
const assert = require("node:assert/strict");
const { AgentDesktopSession } = require("../lib/agent-desktop-session.cjs");

function fixture(t) {
  const session = new AgentDesktopSession("");
  t.after(() => session.close());
  const windows = [
    { id: "w1", pid: 1, process_instance: "first", title: "Notes A" },
    { id: "w2", pid: 2, process_instance: "second", title: "Notes B" },
  ];
  const calls = [];
  session.command = async (args, input) => {
    calls.push({ args, input });
    if (args[0] === "list-windows") return windows;
    if (args[0] === "snapshot") return { window: { id: args[2] }, complete: true,
      tree: { role: "textbox", name: "Memo", ref_id: "ref-" + args[2], available_actions: ["set_value"] } };
    return {};
  };
  return { windows, session, calls };
}

test("ambiguous native windows are disambiguated before input, including process reuse", async t => {
  const { session, windows, calls } = fixture(t);
  assert.equal((await session.inspect({ query: "Notes" })).matches.length, 2);
  // Real inventories return independent objects on each query.
  windows[0] = { ...windows[0], process_instance: "another" };
  assert.deepEqual((await session.inspect({ windowId: "w1" })).matches, []);
  assert.equal(calls.filter(call => call.args[0] === "snapshot").length, 0);
});

test("switching windows or clearing refs prevents outdated native actions", async t => {
  const { session, calls } = fixture(t);
  await session.inspect({ query: "Notes A" });
  await session.inspect({ query: "Notes B" });
  await assert.rejects(session.act({ ref: "ref-w1", action: "click" }), /outdated/);
  await session.act({ ref: "ref-w2", action: "set_value", text: "日本語のメモ" });
  assert.deepEqual(calls.at(-2), { args: ["set-value", "ref-w2", "--stdin"], input: "日本語のメモ" });
  session.invalidateRefs();
  await assert.rejects(session.act({ ref: "ref-w2", action: "click" }), /outdated/);
});

test("an action which closes its window is reported as delivered exactly once", async t => {
  const { session, calls } = fixture(t);
  await session.inspect({ query: "Notes A" });
  const command = session.command;
  session.command = async (...args) => {
    if (args[0][0] === "snapshot") throw new Error("window closed");
    return command(...args);
  };
  assert.equal((await session.act({ ref: "ref-w1", action: "click" })).actionCompleted, true);
  await assert.rejects(session.act({ ref: "ref-w1", action: "click" }), /outdated/);
  assert.equal(calls.filter(call => call.args[0] === "click").length, 1);
});

test("discover background browser tabs across permitted windows and reject switched or stale tab refs", async t => {
  const { session, windows, calls } = fixture(t);
  windows[0].app_name = "chrome.exe";
  windows[1].app_name = "msedge.exe";
  windows.push({id:"w3", app_name:"notes.exe"});
  let selected = "tab-B";
  session.tabCommand = async p => {
    if (p.action === "browserTabs") {
      assert.ok(!p.windows.some(w => w.windowId === "w3"));
      return { unavailable:0, windows:p.windows.map((w,i)=>({windowId:w.windowId,order:i,foreground:false,
        tabs:[{id:"tab-A",name:"Orders",selected:selected==="tab-A"},{id:"tab-B",name:"Orders",selected:selected==="tab-B"}]})) };
    }
    if (p.verifyOnly && selected !== p.tabId) throw Error("tab changed");
    selected = p.tabId;
  };
  const list = await session.browserTabs({action:"list"});
  assert.equal(list.tabs.length,4);
  assert.equal(list.tabs.filter(t=>t.frontmostBrowser && t.selected).length,1);
  const ref = list.tabs[0].tabRef;
  await session.browserTabs({action:"read",tabRef:ref});
  selected = "tab-B";
  await assert.rejects(session.act({action:"click",ref:"ref-w1"}), /changed/);
  assert.ok(!calls.some(c=>c.args[0]==="click"));
  session.allowedApps.add("chrome.exe");
  const fresh = await session.browserTabs({action:"list"});
  assert.equal(fresh.tabs.length,2);
  assert.equal(fresh.tabs.filter(t=>t.lastRead).length,1);
  await assert.rejects(session.browserTabs({action:"read",tabRef:ref}), /changed/);
  windows[0] = { ...windows[0],process_instance:"replaced" };
  await assert.rejects(session.browserTabs({action:"read",tabRef:fresh.tabs[0].tabRef}), /closed/);
});
