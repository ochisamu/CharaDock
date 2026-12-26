// SPDX-License-Identifier: Apache-2.0
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createHash } = require("node:crypto");
const { Preferences } = require("../lib/preferences.cjs");
const { ChibiTts } = require("../lib/chibi-tts.cjs");
const { decodePcmWaveDataUrl } = require("../lib/device-audio.cjs");
const { StreamingSpeechRecognition, ChibiStreamingSession, resampleLinear } = require("../lib/streaming-speech-recognition.cjs");
const { prepare, files, checkUpdates } = require("../../scripts/prepare-chibi.cjs");

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "charadock-asr-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("fresh voice setup can enable bundled ASR, while existing profiles retain their choice", t => {
  const file = path.join(temp(t), "prefs.json");
  let prefs = new Preferences(file);
  assert.equal(prefs.data.streamingSpeechModelId, "chibi-asr");
  assert.equal(prefs.data.speechInputProvider, "browser");
  for (const model of ["chibi-asr", "reazonspeech-streaming"]) {
    prefs.patch({ speechInputProvider: "streaming-local", streamingSpeechModelId: model });
    prefs = new Preferences(file);
    assert.equal(prefs.data.streamingSpeechModelId, model);
  }
  fs.writeFileSync(file, JSON.stringify({ speechInputProvider: "streaming-local" }));
  assert.equal(new Preferences(file).data.streamingSpeechModelId, "reazonspeech-streaming");
});

test("bundled ASR uses real speech offline, isolates concurrent streams and joins pauses", async t => {
  const dir = temp(t);
  const asr = new StreamingSpeechRecognition(dir, {
    modelId: "chibi-asr", fetchImpl: () => assert.fail("network used"), enhanceFinal: async s => s,
  });
  const tts = new ChibiTts(dir);
  t.after(() => { asr.close(); return tts.stop(); });
  const status = await asr.download();
  assert.equal(status.installed, true);
  assert.equal(status.bundled, true);
  assert.equal(status.shared, false);
  assert.equal(status.downloadBytes, 0);
  assert.throws(() => asr.remove(), /同梱/);
  assert.throws(() => asr.selectModel("constructor"), /対応していない/);
  const say = async text => {
    const audio = decodePcmWaveDataUrl(await tts.speak(text, "mio", 1));
    return resampleLinear(audio.samples, audio.sampleRate);
  };
  const first = await say("こんにちは。");
  const second = await say("今日の名古屋のニュースを教えて。");
  await Promise.all([asr.start("desktop"), asr.start("link")]);
  const partial = await asr.append("desktop", { samples: first });
  assert.equal(partial.partial, true);
  assert.ok(partial.text);
  await asr.append("link", { samples: second });
  assert.equal(asr.cancel("link").cancelled, true);
  await assert.rejects(asr.finish("link"), /セッション/);
  await asr.append("desktop", { samples: new Float32Array(16000) });
  await asr.append("desktop", { samples: second });
  asr.selectModel("reazonspeech-streaming");
  const result = await asr.finish("desktop");
  assert.equal(result.modelId, "chibi-asr");
  assert.match(result.text, /こんにちは.*名古屋.*ニュース/);
  assert.equal(asr.chibi.worker, null);
  asr.selectModel("chibi-asr");
  assert.equal(await asr.transcribe({ samples: new Float32Array(32000) }), "");
  assert.match(await asr.transcribe({ samples: second }), /名古屋.*ニュース/);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("ASR replays enhanced audio only once and never submits a cancelled final result", async () => {
  const sent = [];
  const send = async (op, wave) => { sent.push([op, wave?.[0]]); return op; };
  const session = new ChibiStreamingSession(send, async wave => wave.map(sample => sample * 2));
  await session.append(new Float32Array([.25]));
  assert.equal((await session.finish()).text, "replay");
  assert.deepEqual(sent, [["push", .25], ["replay", .5]]);
  let complete;
  const cancelled = new ChibiStreamingSession(send, () => new Promise(resolve => { complete = resolve; }));
  await cancelled.append(new Float32Array([.25]));
  const final = cancelled.finish();
  cancelled.cancel();
  await assert.rejects(final, /中止/);
  complete(new Float32Array([1]));
  assert.equal(sent.at(-1)[0], "cancel");
});

test("bundled models use pinned, verified files and retain a known copy on failed updates", async t => {
  const root = temp(t);
  assert.equal(files.length, 4);
  const notices = fs.readFileSync(path.join(__dirname, "../../THIRD_PARTY_NOTICES.md"), "utf8");
  for (const file of files) {
    assert.ok(notices.includes(file.repository + "/tree/" + file.revision));
    assert.equal(createHash("sha256").update(fs.readFileSync(path.join(__dirname,"../chibi",file.relative))).digest("hex"), file.sha256);
  }
  const good = Buffer.from("okay");
  const asset = {relative: "asset", size: good.length, sha256: createHash("sha256").update(good).digest("hex")};
  const target = path.join(root, "asset");
  fs.writeFileSync(target, "previous");
  await assert.rejects(prepare(root,[asset],async () => new Response("oops")), /SHA-256/);
  assert.equal(fs.readFileSync(target, "utf8"), "previous");
  await prepare(root,[asset],async () => new Response(good));
  await prepare(root,[asset],() => assert.fail("unnecessary download"));
  assert.deepEqual(fs.readFileSync(target), good);
});

test("upstream review distinguishes a new model or license from documentation-only updates", async () => {
  const mock = async url => {
    if (url.includes("registry.npmjs.org")) return Response.json({version:"9.9.9"});
    if (url.endsWith("words.tsv")) return new Response(fs.readFileSync(path.join(__dirname, "../chibi/chibi-yomi/words.tsv")));
    const rows = files.filter(f => url.includes(f.repository));
    return Response.json({sha:"new", cardData:{license:url.includes("chibi-yomi") ? "other" : "apache-2.0"},
      siblings:rows.map(f => ({rfilename:f.file, size:f.size,
        lfs:f.type === "words" ? null : {sha256: f.type === "int8" ? "changed" : f.sha256}}))});
  };
  const updates = await checkUpdates(mock);
  assert.equal(updates.length, 3);
  assert.match(updates.join(" "), /9\.9\.9.*chibi-asr.*license/);
});
