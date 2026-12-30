// SPDX-License-Identifier: Apache-2.0
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const vm = require("node:vm");
const fs = require("node:fs");
const { RemoteCompanionServer } = require("../lib/remote-server.cjs");

test("Link test push uses only the paired requester and cleans up expired subscriptions", async t => {
  const sent = [], receipts = [], created = [];
  const key = crypto.randomUUID();
  let expired = false;
  const server = new RemoteCompanionServer({
    address: "127.0.0.1", port: 0, allowLoopbackForTests: true,
    push: { send: async (sub, notice) => {
      sent.push({sub, notice});
      if (expired) throw Object.assign(Error("Gone"), {statusCode:410});
    }},
    callbacks: {
      getState: () => ({}),
      followUp: (_, device) => ({device}),
      homeSignal: token => token === key,
      testNotification: device => {
        const tag = "follow-" + crypto.randomUUID();
        created.push({device, tag});
        return tag;
      },
      testResult: (tag, result) => receipts.push({tag, result})
    }
  });
  await server.start();
  t.after(() => server.stop());
  const secure = {Origin:"https://test.ts.net", "tailscale-user-login":"fixture", "x-forwarded-host":"test.ts.net"};
  const post = (route, body, headers) => fetch(server.origin()+"/api/"+route, {method:"POST",
    headers: {"Content-Type":"application/json", Origin:server.origin(), ...headers}, body:JSON.stringify(body)});
  const pair = async () => {
    const response = await post("pair", {token:server.pairingToken}, secure);
    assert.equal(response.status, 200);
    return {...secure, Cookie:response.headers.get("set-cookie").split(";")[0],
      "X-CharaDock-CSRF":(await response.json()).csrfToken};
  };
  const first = await pair(), second = await pair();
  for (const [i, headers] of [first, second].entries()) {
    const subscription = {endpoint:"https://web.push.apple.com/fixture-"+i, keys:{
      p256dh:crypto.createECDH("prime256v1").generateKeys().toString("base64url"),
      auth:crypto.randomBytes(16).toString("base64url")
    }};
    assert.equal((await post("push",{action:"subscribe",subscription},headers)).status,200);
  }
  const send = headers => post("push",{action:"test"},headers);
  assert.equal((await send({...first,"X-CharaDock-CSRF":"invalid"})).status,403);
  assert.equal(sent.length,0);
  const owner = (await (await post("follow-up",{action:"list"},first)).json()).device;
  assert.ok(owner);
  assert.equal((await (await send(first)).json()).status, "accepted");
  assert.equal(sent.length,1);
  assert.equal(sent[0].sub.endpoint,"https://web.push.apple.com/fixture-0");
  assert.deepEqual(created[0],{device:owner,tag:sent[0].notice.tag});
  assert.deepEqual(receipts[0],{tag:created[0].tag,result:"accepted"});
  expired = true;
  assert.equal((await (await send(first)).json()).status,"expired");
  assert.equal((await (await send(first)).json()).status,"missing");
  assert.equal(sent.length,2);
  expired = false;
  assert.equal((await (await send(second)).json()).status,"accepted");
  assert.equal(sent.at(-1).sub.endpoint,"https://web.push.apple.com/fixture-1");
  const auth = {Authorization:"Bearer "+key};
  assert.equal((await post("home-signal",{},auth)).status,403);
  assert.equal((await post("home-signal",{},secure)).status,403);
  assert.equal((await post("home-signal",{state:"home",time:Date.now()},{...auth,...secure})).status,200);
});

test("Link worker routes a click with the app closed, already open, or missing a notification tag", async () => {
  const listeners = {}, opened = [], messages = [], clients = [];
  let shown, pending;
  const origin = "https://test.ts.net";
  const self = {
    location:{origin},
    addEventListener:(name, fn) => { listeners[name]=fn; },
    clients:{matchAll:async()=>clients, openWindow:async url=>opened.push(url)},
    registration:{showNotification:async (title,opts)=>{ shown={title,...opts}; }}
  };
  let saved;
  const caches = { open:async name=>{
    assert.equal(name,"charadock-notification-open");
    return {put:async (key,response)=>{ saved={key,...await response.json()}; }};
  }};
  vm.runInNewContext(fs.readFileSync(require.resolve("../remote/service-worker.js"),"utf8"), {self, URL, caches, Response});
  const fire = async (name, event) => {
    listeners[name]({...event, waitUntil:p=>{pending=p;}});
    await pending;
  };
  const tag = "follow-"+crypto.randomUUID();
  const push = kind => fire("push",{data:{json:()=>({kind,tag,result:"not for the lock screen"})}});
  const click = notification => fire("notificationclick",{notification:{close(){},...notification}});
  await push("test");
  assert.match(shown.title,/テスト通知/);
  assert(!JSON.stringify(shown).includes("not for"));
  await click({...shown,tag:""});
  assert.equal(saved.key,"/.link-tap");
  assert.equal(saved.tag,tag);
  assert.deepEqual(Object.keys(saved).sort(),["at","key","tag"]);
  await click({tag:"https://example.invalid/"});
  assert.deepEqual(opened,["/#"+tag,"/"]);
  clients.push({url:origin+"/",focus:async()=>{},postMessage:m=>messages.push(m)});
  await push("follow");
  assert.match(shown.title,/結果/);
  await click(shown);
  assert.equal(messages[0].tag,tag);
  assert.equal(messages[0].type,"notification-open");
  assert.equal(opened.length,2);
  clients[0].focus=async()=>{throw Error("discarded client");};
  await click(shown);
  assert.equal(opened[2],"/#"+tag);
});

test("Link restores only a fresh tapped notification on a visible, connected screen",async()=>{
  const remote=fs.readFileSync(require.resolve("../remote/remote.js"),"utf8");
  const start=remote.indexOf("let lastTap =");
  const end=remote.indexOf("function connectEvents()",start);
  assert.ok(start>0 && end>start);
  const opened=[];
  const tag="follow-"+crypto.randomUUID();
  let saved={tag,at:Date.now()};
  const cache={match:async()=>saved && new Response(JSON.stringify(saved)),delete:async()=>{saved=null;}};
  const ctx=vm.createContext({
    secureApprovalAvailable:()=>true,window:{mountFollowUps:true},document:{hidden:true},appState:null,csrfToken:"",
    caches:{open:async()=>cache},location:{hash:""},history:{replaceState(){}},
    followPanel:{navigate:t=>opened.push(t)},setTimeout:()=>{}
  });
  vm.runInContext(remote.slice(start,end),ctx);
  await ctx.resumeNotification();
  ctx.document.hidden=false;
  await ctx.resumeNotification();
  assert.ok(saved);
  assert.equal(opened.length,0);
  ctx.appState={};ctx.csrfToken="test";
  await ctx.resumeNotification();
  await ctx.resumeNotification(tag);
  assert.equal(saved,null);
  assert.deepEqual(opened,[tag]);
  saved={tag:"follow-"+crypto.randomUUID(),at:Date.now()-11*60_000};
  await ctx.resumeNotification();
  assert.deepEqual(opened,[tag]);
  assert.equal(saved,null);
});
