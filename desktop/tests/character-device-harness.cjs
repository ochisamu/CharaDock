// SPDX-License-Identifier: Apache-2.0
const { AsyncLocalStorage } = require("node:async_hooks");
const vm = require("node:vm");

const fields = {
  rlcd42Gateway: "gateway", rlcd42SceneTimer: "sceneTimer", rlcd42LastSceneSignature: "lastSceneSignature",
  rlcd42LastDisplayText: "lastDisplayText", rlcd42PlaybackCaption: "playbackCaption",
  rlcd42LiveCaption: "liveCaption", rlcd42VoiceStage: "voiceStage", rlcd42LastTransport: "lastTransport",
  rlcd42SyncGeneration: "syncGeneration", rlcd42SpeechGeneration: "speechGeneration",
  rlcd42SpeechActive: "speechActive", rlcd42SpeechStream: "speechStream", rlcd42SpeechPhrases: "speechPhrases",
  rlcd42LiveAudioRoute: "liveAudioRoute", stackchanPrivacyMuted: "privacyMuted",
};

function wireCharacterDevices(ctx, main) {
  const scope = new AsyncLocalStorage();
  const rlcd = { id: "rlcd42-default" };
  const stackchan = { id: "stackchan-default" };
  for (const [global, property] of Object.entries(fields)) {
    rlcd[property] = ctx[global];
    Object.defineProperty(ctx, global, {
      get: () => rlcd[property],
      set: (value) => { rlcd[property] = value; },
    });
  }
  ctx.characterDeviceScope = scope;
  ctx.characterDevice = (id = scope.getStore()?.id) => id === stackchan.id ? stackchan : rlcd;
  ctx.withCharacterDevice = (id, callback) => scope.run(ctx.characterDevice(id), callback);
  ctx.esp32VoiceAdmissions = new Set();
  ctx.liveVoiceAdmission = null;
  ctx.liveCharacterDeviceId = "";
  ctx.discoverCharacterDeviceUsb = null;
  ctx.characterDeviceWifiDiscovery = null;
  vm.runInContext(main.slice(main.indexOf("function esp32InputDeviceId("),
    main.indexOf("function characterDeviceIdForBoard(")), ctx);
  return ctx;
}

module.exports = { wireCharacterDevices };
