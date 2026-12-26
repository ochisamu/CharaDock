// SPDX-License-Identifier: Apache-2.0
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { StackchanInfrared, validWave, hitachi424 } = require("../lib/stackchan-infrared.cjs");
const { JevClient } = require("../lib/jev-client.cjs");
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stackchan-ir-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const wave = Buffer.from([48,2,48,2,48,2,48,2,48,2,48,2,48,2]);
  const calls = [];
  const device = { deviceId: "stackchan-000000000001" };
  const gateway = {
    status: () => ({ connected: true, device, capabilities: { infrared: { raw38kHz: true } } }),
    async infraredCommand(command, value) { calls.push([command, value]); return Buffer.concat([Buffer.from([1]), wave]); },
  };
  const file = path.join(dir, "ir.json");
  return { file, wave, calls, device, gateway, store: new StackchanInfrared(file, () => gateway) };
}
test("a learned action survives restart, keeps its device and transmits the original pulse train once", async t => {
  const { file, wave, calls, device, gateway, store } = setup(t);
  await store.learn({name:"照明電源",alias:"電気をつけて"});
  const restored = new StackchanInfrared(file, () => gateway);
  const [row] = restored.list();
  assert.equal(row.signal, undefined);
  assert.equal(await restored.match("電気をつけて。", () => assert.fail()), row.id);
  assert.equal(await restored.match("「電気をつけて」と言った", null), null);
  assert.equal(await restored.match("点灯お願い", async()=>0), row.id);
  assert.equal(await restored.match("音楽をかけて", async()=>-1), null);
  assert.equal(await restored.send(row.id), "照明電源");
  assert.deepEqual(calls.filter(([cmd]) => cmd === "send"), [["send", wave]]);
  device.deviceId = "stackchan-000000000002";
  await assert.rejects(restored.send(row.id), /接続/);
  await assert.rejects(restored.learn({name:"電気をつけて"}), /同じ/);
  restored.remove(row.id);
  assert.deepEqual(new StackchanInfrared(file, () => gateway).list(), []);
});
test("concurrent learning, cancel, invalid signals and silence never register an action", async t => {
  const { store, gateway } = setup(t);
  const pending = store.learn({name:"テスト"});
  await assert.rejects(store.learn({name:"競合"}), /学習中/);
  store.cancel();
  await assert.rejects(pending, /取り消し/);
  for (const status of [1,2,3]) {
    gateway.infraredCommand = async () => Buffer.from([status]);
    await assert.rejects(store.learn({name:"試験"}));
  }
  assert.equal(store.list().length, 0);
  assert.equal(validWave(Buffer.alloc(2048)),false);
});
test("poll loss recovers the same result without starting learning twice", async t => {
  const { store, gateway, wave } = setup(t);
  const commands = [];
  gateway.infraredCommand = async (cmd, token) => {
    commands.push([cmd, token]);
    if (cmd === "poll" && commands.length === 2) throw Object.assign(Error(), {code:"DEVICE_RESPONSE_TIMEOUT"});
    return Buffer.concat([Buffer.from([1]),wave]);
  };
  await store.learn({name:"冷房26度"});
  assert.deepEqual(commands.map(([cmd])=>cmd),["learn","poll","poll","cancel"]);
  assert.equal(new Set(commands.map(([,token])=>token)).size,1);
});
test("Jev infrared requires a registered choice and a high-confidence direct command", async () => {
  const client = new JevClient();
  const rows = [{name:"冷房26度",alias:"涼しくして"}];
  for (const [key,confidence,explicit,want] of [["action0",.95,.95,0],["action0",.7,.99,-1],
    ["action0",.99,.65,-1],["none",1,1,-1],["action5",1,1,-1]]) {
    client.ask = async () => ({action:{type:"choice",choice:key,probabilities:{[key]:confidence}},explicit:{type:"noul",noul:explicit}});
    assert.equal(await client.infrared("冷房を26度にして",rows),want);
  }
});

test("Hitachi 424 needs all data and inverse pairs; restores timing despite demodulator mark distortion", () => {
  const state = Array(53).fill(0);
  state[0]=1; state[1]=0x10; state[3]=0x40;
  for (let i=4; i<53; i+=2) state[i] = 255 ^ state[i-1];
  const pulse = (data) => {
    const timings = [3220, 1780];
    for (const b of data) for (let i=0; i<8; i++) timings.push(320, (b & (1<<i)) ? 1351 : 515);
    timings.push(320);
    const wave=Buffer.alloc(timings.length*2);
    timings.forEach((v,i)=>wave.writeUInt16LE(v,i*2));
    return wave;
  };
  const wave=pulse(state), canonical=hitachi424(wave);
  assert.equal(canonical.length / 2, 853);
  assert.equal(canonical.readUInt16LE(0),29784);
  assert.equal(canonical.readUInt16LE(2),49290);
  assert.deepEqual(hitachi424(canonical),canonical);
  assert.equal(hitachi424(wave.subarray(0,366)),null);
  state[16]^=1;
  assert.equal(hitachi424(pulse(state)),null);
});
test("failed relearning preserves the saved identity, alias and signal", async t => {
  const {store}=setup(t);
  await store.learn({name:"エアコン停止",alias:"エアコンを止めて"});
  const [before]=store.list();
  await assert.rejects(store.learn({...before,format:"hitachi424"}),/全体/);
  assert.deepEqual(store.list(),[before]);
  await store.learn({...before});
  assert.deepEqual(store.list(),[before]);
});

test("recover only the fixed trailer of a matching upstream power-off frame", () => {
  const reference = Buffer.from(
    "01100040bfff00cc33926d13ec6c9300ff00ff00ff00ff00ff53ace11e00ff00ff807f03fc01fe887700ff00ffff00ff00ff00ff00","hex");
  function make(state, bitCount) {
    const intervals = [29788,49534,3362,1676];
    for (let i=0;i<bitCount;i++) intervals.push(378, (state[i>>3] & (1<<(i%8))) ? 1293 : 457);
    intervals.push(378);
    const data=Buffer.alloc(intervals.length*2);
    intervals.forEach((us,i)=>data.writeUInt16LE(us,i*2));
    return data;
  }
  assert.deepEqual(hitachi424(make(reference,351)),hitachi424(make(reference,424)));
  assert.equal(hitachi424(make(reference,340)),null);
  reference[27] ^= 0x10; reference[28] ^= 0x10;
  assert.equal(hitachi424(make(reference,351)),null);
  assert.ok(hitachi424(make(reference,424)));
});
test("firmware-confirmed replay binds all retry attempts to one request ID and boot", async () => {
  const {StackchanSerialGateway}=require("../lib/stackchan-serial.cjs");
  const calls=[];
  const gateway = { capabilities:{capabilities:{infrared:{bootId:109}}}, enqueue:fn=>fn(),
    writeWithAck:async (...args)=>calls.push(args) };
  const wave=Buffer.alloc(14,2);
  await StackchanSerialGateway.prototype.infraredCommand.call(gateway,"send",wave);
  const [[type,packet,options]]=calls;
  assert.equal(type,0x75);
  assert.equal(packet.readUInt32LE(),109);
  assert.notEqual(packet.readBigUInt64LE(4),0n);
  assert.deepEqual(packet.subarray(12),wave);
  assert.ok(options.retryTimeouts.length>1);
});
