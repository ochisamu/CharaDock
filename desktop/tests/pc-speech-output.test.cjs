// SPDX-License-Identifier: Apache-2.0
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const main = fs.readFileSync(require.resolve("../main.cjs"), "utf8");
const source = main.slice(main.indexOf("async function synthesizeConfiguredTtsForRenderer("), main.indexOf("function rememberConversationTurn("));

for (const enabled of [true, false]) {
  test(`PC TTS stays on the requesting renderer with peripheral speaker ${enabled}`, async () => {
    const calls = [];
    const audio = { audioDataUrls: ["data:audio/wav;base64,test"], streamId: "stream", audioTexts: ["返事"] };
    const ctx = vm.createContext({
      rlcd42SpeakerSelected: () => enabled,
      playRlcd42Speech: async () => assert.fail("PC reply must not play on RLCD/StackChan"),
      synthesizeConfiguredTts: async (...args) => { calls.push(args); return audio; },
    });
    vm.runInContext(source, ctx);
    for (const ownerId of [1, 2]) {
      assert.equal(await ctx.synthesizeConfiguredTtsForRenderer("返事", ownerId), audio);
    }
    assert.deepEqual(calls, [["返事", 1], ["返事", 2]]);
  });
}

test("PC synthesis error does not fall back to an external speaker", async () => {
  const ctx = vm.createContext({
    rlcd42SpeakerSelected: () => true,
    playRlcd42Speech: async () => assert.fail("No peripheral fallback"),
    synthesizeConfiguredTts: async () => { throw new Error("unavailable"); },
  });
  vm.runInContext(source, ctx);
  const result = await ctx.synthesizeConfiguredTtsForRenderer("返事", 1);
  assert.equal(result.error, "unavailable");
  assert.equal(result.audioDataUrls.length, 0);
});

test("only a settings preview can opt in to speech with automatic read-aloud disabled", async () => {
  const calls = [];
  const ctx = vm.createContext({
    ipcMain: { handle: (key,fn) => { ctx[key] = fn; } },
    assertTrustedSender: (event, role = "control") => assert.equal(event.sender.role, role),
    synthesizeConfiguredTts: async (text, id, options) => { calls.push([text,id,options?.enabled]); },
  });
  vm.runInContext(source,ctx);
  for (const channel of ["tts:synthesize","mascotInline:synthesizeTts"]) {
    const start = main.indexOf('ipcMain.handle("' + channel + '"');
    vm.runInContext(main.slice(start, main.indexOf("\n  });",start)+6),ctx);
  }
  await ctx["tts:synthesize"]({sender:{role:"control",id:1}},"preview",true);
  await ctx["tts:synthesize"]({sender:{role:"control",id:1}},"reply");
  await ctx["mascotInline:synthesizeTts"]({sender:{role:"mascot",id:2}},"mascot",true);
  assert.deepEqual(calls,[["preview",1,true],["reply",1,undefined],["mascot",2,undefined]]);
});

test("a reference preview uses the installed voice without changing the selected provider or read-aloud", async () => {
  const settings = Object.freeze({ provider: "system", irodoriMode: "design" });
  const profile = Object.freeze({ ttsEnabled: false });
  let installed = true;
  const ctx = vm.createContext({
    preferences: { data: profile }, characterTtsSettings: () => settings,
    remoteTtsProviderSupported: provider => provider === "speech-cpp",
    configuredSpeechText: text => text, interfaceLanguage: () => "ja",
    activeSpeechCppOptions: () => ({ mode: "design", variant: "v5-pdd4", referenceAudioPath: "voice.wav" }),
    speechCppStatus: opts => { assert.equal(opts.mode, "reference"); return { ready: installed }; },
    ttsSetupGuidance: (_,status) => status.ready ? "" : "missing",
    splitIrodoriText: text => [text], dynamicIrodoriCaption: () => ({}),
    SPEECH_CPP_VARIANTS: { "v5-pdd4": { pdd: true } },
    nativeSpeechChunk: (text, voice, path) => {
      assert.equal(voice.irodoriMode, "reference");
      assert.equal(path, "voice.wav");
      return { text };
    },
    speechCpp: { start: options => options },
    ipcMain: { handle: (key, fn) => { ctx[key] = fn; } }, assertTrustedSender() {},
  });
  vm.runInContext(main.slice(main.indexOf("function selectedTtsSetupGuidance("),
    main.indexOf("async function synthesizeConfiguredTtsForRenderer(")) + source, ctx);
  const start = main.indexOf('ipcMain.handle("tts:synthesize"');
  vm.runInContext(main.slice(start, main.indexOf("\n  });",start)+6),ctx);
  const speak = preview => ctx["tts:synthesize"]({sender:{id:7}}, "テスト", preview);
  const result = await speak("reference");
  assert.equal(result.mode, "reference");
  assert.equal(result.ownerId, 7);
  assert.equal(result.chunks[0].text, "テスト");
  assert.equal((await speak()).audioDataUrls.length, 0);
  assert.equal((await speak({enabled:true, previewReference:true})).audioDataUrls.length, 0);
  installed = false;
  assert.equal((await speak("reference")).error, "missing");
});
