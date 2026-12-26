// SPDX-License-Identifier: Apache-2.0
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const test = require("node:test");
test("Irodori removes an unrelated utterance after a long silent gap", async () => {
  const { findTrailingUtteranceCutoff, shouldTrimTrailingUtterance } = await import(pathToFileURL(path.join(__dirname, "..", "irodori", "tail-policy.mjs")).href);
  const sampleRate = 1000;
  const repeated = new Float32Array(3000);
  repeated.fill(0.5, 400, 1000);
  repeated.fill(0.5, 1600, 2200);
  assert.equal(findTrailingUtteranceCutoff(repeated, sampleRate), 1080);

  const shortPause = Float32Array.from(repeated);
  shortPause.fill(0.5, 1280, 1600);
  assert.equal(findTrailingUtteranceCutoff(shortPause, sampleRate), shortPause.length);

  const trailingSilence = new Float32Array(3000);
  trailingSilence.fill(0.5, 400, 1000);
  assert.equal(findTrailingUtteranceCutoff(trailingSilence, sampleRate), trailingSilence.length);

  const intermittentNoise = new Float32Array(3000);
  intermittentNoise.fill(0.5, 400, 1000);
  intermittentNoise.fill(0.5, 1600, 1680);
  intermittentNoise.fill(0.5, 1760, 1840);
  assert.equal(findTrailingUtteranceCutoff(intermittentNoise, sampleRate), intermittentNoise.length);

  assert.equal(shouldTrimTrailingUtterance("音声テストです。"), true);
  assert.equal(shouldTrimTrailingUtterance("これからよろしくね。"), true);
  assert.equal(shouldTrimTrailingUtterance("今、確認してるね。"), false);
  assert.equal(shouldTrimTrailingUtterance("うん、これから確認するね。"), false);
  assert.equal(shouldTrimTrailingUtterance("最高33℃、最低27℃。"), false);
  assert.equal(shouldTrimTrailingUtterance("午後に少し雨が降る見込みです。"), true);
  assert.equal(shouldTrimTrailingUtterance("今日は晴れ、明日は雨です。"), false);
  assert.equal(shouldTrimTrailingUtterance("はい、今、確認してるね。"), false);
  assert.equal(shouldTrimTrailingUtterance("確認します。そのあと要点をまとめます。"), false);
  assert.equal(shouldTrimTrailingUtterance("午前の結果：晴れです。"), false);
  assert.equal(shouldTrimTrailingUtterance("折りたたみ傘と熱中症対策があると安心だよ。"), true);
});

test("streaming tail gate agrees with offline cleanup and preserves uncertain tails and partial windows",async()=>{
  const {StreamingSpeechTailGate,findTrailingUtteranceCutoff}=await import(pathToFileURL(path.join(__dirname,"..","irodori","speech-tail.mjs")).href);
  const sampleRate=1000;
  for(const variant of ["resumed","shortPause","trailingSilence","noise","leadingSilence","partial"]){
    const audio=new Float32Array(variant==="partial"?3017:3000);audio.fill(.5,400,1000);
    if(variant==="resumed"||variant==="shortPause")audio.fill(.5,1600,2200);
    if(variant==="shortPause")audio.fill(.5,1280,1600);
    if(variant==="noise"){audio.fill(.5,1600,1680);audio.fill(.5,1760,1840);}
    if(variant==="leadingSilence"){audio.fill(0);audio.fill(.5,1600,2200);}
    const gate=new StreamingSpeechTailGate(sampleRate),frames=[];
    for(let i=0;i<audio.length;i+=137)frames.push(...gate.push(audio.slice(i,i+137)));
    frames.push(...gate.finish());
    const length=frames.reduce((sum,frame)=>sum+frame.length,0),result=new Float32Array(length);let offset=0;for(const frame of frames){result.set(frame,offset);offset+=frame.length;}
    assert.equal(result.length,findTrailingUtteranceCutoff(audio,sampleRate),variant);
    if(variant!=="resumed")assert.deepEqual(result,audio,variant);
  }
});

test("native endpoint cleanup distinguishes terminal chirps from real short syllables and natural clause pauses",async()=>{
  const {StreamingSpeechTailGate}=await import(pathToFileURL(path.join(__dirname,"..","irodori","speech-tail.mjs")).href);
  const rate=1000;
  for(const variant of ["terminalBurst","partialBurst","quietTail","shortGap","realResume","clauseResume","noGap","shortAudio"]){
    const length={terminalBurst:1520,partialBurst:1497,quietTail:1520,shortGap:1240,realResume:1800,clauseResume:1800,noGap:1520,shortAudio:17}[variant];
    const audio=new Float32Array(length);audio.fill(.5,0,Math.min(1000,length));
    if(variant==="terminalBurst"||variant==="partialBurst")audio.fill(.8,1440);
    if(variant==="shortGap")audio.fill(.8,1160);
    if(variant==="realResume"||variant==="clauseResume")audio.fill(.5,1600);
    if(variant==="noGap")audio.fill(.5);
    const gate=new StreamingSpeechTailGate(rate,{cleanEndpoint:true,removeResumedSpeech:variant!=="clauseResume"}),frames=[];
    for(let i=0;i<audio.length;i+=137)frames.push(...gate.push(audio.subarray(i,i+137)));
    frames.push(...gate.finish());
    const result=Float32Array.from(frames.flatMap(frame=>[...frame]));
    const cut=["terminalBurst","partialBurst","quietTail","realResume"].includes(variant);
    assert.equal(result.length,cut?1080:length,variant);
    assert.equal(result.at(-1),0,variant);
    // No word-sized attenuation: only a five ms click fade when speech reaches EOF.
    const unchanged=cut?1000:Math.max(0,length-5);
    assert.deepEqual(result.subarray(0,unchanged),audio.subarray(0,unchanged),variant);
  }
});
