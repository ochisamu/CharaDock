// SPDX-License-Identifier: Apache-2.0
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { voiceStorage, trashVoiceModel } = require("../lib/voice-storage.cjs");
const { TTS_MODELS, requiredPaths } = require("../lib/tts-model-download.cjs");

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "voice-storage-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = file => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "data");
  };
  const id = "irodori-v41-mf-webgpu";
  write(path.join(root, id, "models", "dit_v4_mf.onnx"));
  write(path.join(root, "manual", "models", "dit_v4_mf.onnx"));
  return { root, write, id };
}

test("only named downloads can be trashed, with fresh usage and file checks", async t => {
  const { root, write, id } = fixture(t);
  let users = [];
  const usage = () => users;
  const moved = [];
  const remove = key => trashVoiceModel(root, key, usage, file => moved.push(file));
  const rows = await voiceStorage(root, usage);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], {id, label:"Irodori v4.1 MF WebGPU", bytes:4, retired:true, safe:true, users:[]});
  for (const key of ["manual", "../" + id, "__proto__", null, "constructor", [id], "chibi-tts"]) await assert.rejects(remove(key));
  users = ["セージ"];
  await assert.rejects(remove(id));
  users = [];
  const recording = path.join(root, id, "models", "my-voice.wav");
  write(recording);
  await assert.rejects(remove(id));
  assert.equal((await voiceStorage(root, usage))[0].safe, false);
  fs.unlinkSync(recording);
  await remove(id);
  assert.deepEqual(moved, [path.join(root, id)]);
});

test("voice cleanup rejects both nested and top-level junctions", async t => {
  const { root, id } = fixture(t);
  fs.symlinkSync(path.join(root,"manual"), path.join(root,id,"nested"),"junction");
  fs.symlinkSync(path.join(root,"manual"), path.join(root,"irodori-tts-onnx-fp16"),"junction");
  const rows = await voiceStorage(root, () => []);
  assert.ok(!rows.some(row => row.safe));
  for (const key of [id, "irodori-tts-onnx-fp16"]) {
    await assert.rejects(trashVoiceModel(root,key,() => [], () => assert.fail()), /管理対象外/);
  }
});

test("v5 downloads are protected per variant and unknown files disqualify automatic cleanup", async t => {
  const { root, write } = fixture(t);
  const usage = id => id.endsWith("pdd4") ? ["セージ"] : [];
  for (const model of Object.values(TTS_MODELS)) {
    for (const file of requiredPaths(model, path.join(root, model.directoryName))) write(file);
  }
  const rows = (await voiceStorage(root, usage)).filter(row => !row.retired);
  assert.equal(rows.length, 4);
  assert.ok(rows.every(row => row.safe));
  assert.deepEqual(rows.filter(row => row.users.length).map(row => row.id), ["speech-cpp-v5-pdd4"]);
  await assert.rejects(trashVoiceModel(root, "speech-cpp-v5-pdd4", usage, assert.fail), /使用中/);
  write(path.join(root, TTS_MODELS["speech-cpp-v5-pdd2"].directoryName, "notes.txt"));
  await assert.rejects(trashVoiceModel(root, "speech-cpp-v5-pdd2", usage, assert.fail), /管理対象外/);
});
