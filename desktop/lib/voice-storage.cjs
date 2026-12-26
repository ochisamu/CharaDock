// SPDX-License-Identifier: Apache-2.0
const fs = require("node:fs/promises");
const path = require("node:path");
const { TTS_MODELS, isManagedSpeechCppPackage, requiredPaths } = require("./tts-model-download.cjs");

// Directory IDs are fixed by old releases. Never accept a filesystem path from the renderer.
const retired = {
  "irodori-tts-onnx-fp16": "Irodori v3",
  "irodori-tts-v4.1-anime-webgpu-int4-r1": "Irodori v4.1 Anime INT4",
  "irodori-tts-v4.1-small-quantized-webgpu-int4-r1": "Irodori v4.1 Small INT4",
  "irodori-tts-v4.1-small-webgpu-fp16-r1": "Irodori v4.1 Small FP16",
  "irodori-v41-mf-webgpu": "Irodori v4.1 MF WebGPU",
  "kokoro-82m-v1.0-onnx-ja-fp32-q8": "Kokoro FP32",
  "kokoro-82m-v1.0-onnx-ja-q8": "Kokoro Q8",
  "piper-plus-tsukuyomi-v1.13.0": "Piper Plus 1.13",
  "piper-plus-tsukuyomi-v2.0.0": "Piper Plus 2.0",
  "speech-cpp-irodori-mf-v0.12.0": "Irodori v4.1 MF",
  "speech-cpp-irodori-small-v0.12.0": "Irodori v4.1 Small",
  "speech-cpp-irodori-v5-mf-v0.16.0": "Irodori v5 MF",
};
const legacyFiles = {
  irodori: /^(?:(?:models|onnx_fp16)\/(?:(?:caption_projector|dacvae_decoder|dacvae_encoder|dit(?:_v4(?:_mf)?)?|duration|speaker_encoder|text_backbone|text_encoder|text_projector)\.onnx(?:\.data)?|model-config\.json)|tokenizer\/(?:llmjp_tok|irodori_v4)\/tokenizer(?:_config)?\.json)$/,
  kokoro: /^(?:onnx\/model(?:_q8f16|_quantized)?\.onnx|voices\/j(?:f_(?:alpha|gongitsune|nezumi|tebukuro)|m_kumo)\.bin)$/,
  speech: /^(?:(?:models\/)?Irodori-TTS-(?:859M-v4\.1-F16|866M-MF-v4\.1-F16|1\.3B-MF-v5-Q8_0)\.gguf|(?:licenses\/model\/)?(?:README\.md|LICENSE-(?:APACHE-2\.0|MIT))|licenses\/runtime\/(?:cpp-httplib-MIT|ggml-MIT|miniaudio|speech-cpp-MIT)\.txt|runtime\/speech\.(?:exe|dll|h|lib))$/,
  piper: /^(?:models\/tsukuyomi-chan[-\w.]*\.onnx(?:\.json|\.ok)?|(?:runtime|piper\/share\/piper\/dicts)\/(?:cmudict_data\.json|pinyin_(?:phrases|single)\.json|LICENSE\.md|THIRD_PARTY_LICENSES\.md|piper-plus-cli\.exe)|piper\/bin\/(?:[-\w.]+\.dll|piper\.exe)|piper\/share\/open_jtalk\/dic\/(?:COPYING|[-\w]+\.(?:dic|def|bin)))$/,
};

async function inspect(root, id) {
  const model = Object.hasOwn(TTS_MODELS, id) ? TTS_MODELS[id] : null;
  if (!model && !Object.hasOwn(retired, id)) return null;
  const directory = path.join(root, model?.directoryName || id);
  try {
    if (!(await fs.lstat(root)).isDirectory() || !(await fs.lstat(directory)).isDirectory()) return null;
    let bytes = 0;
    const names = [];
    async function scan(dir, prefix) {
      for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name);
        const stat = await fs.lstat(file);
        if (stat.isDirectory()) {
          if (!await scan(file, prefix + entry.name + "/")) return false;
        } else if (stat.isFile()) {
          names.push(prefix + entry.name);
          bytes += stat.size;
        } else return false;
      }
      return true;
    }
    const regular = await scan(directory, "");
    let safe = regular && names.length > 0;
    if (safe && model?.engine === "speech-cpp") safe = await isManagedSpeechCppPackage(directory, model);
    else if (safe && model) {
      const allowed = new Set([...requiredPaths(model, directory).map(f => path.basename(f)), "LICENSE", "README.md"]);
      safe = names.every(name => allowed.has(name));
    } else if (safe) {
      const pattern = legacyFiles[id.split("-")[0]];
      safe = names.every(name => pattern.test(name)) && names.some(name => /\.(onnx|gguf)$/.test(name));
    }
    return { id, label: model?.label || retired[id], bytes, retired: !model, safe };
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function voiceStorage(root, usage) {
  const rows = await Promise.all([...Object.keys(TTS_MODELS), ...Object.keys(retired)].map(id => inspect(root, id)));
  return rows.filter(Boolean).map(row => ({ ...row, users: usage(row.id) }));
}

async function trashVoiceModel(root, id, usage, trash) {
  const row = typeof id === "string" && await inspect(root, id);
  if (!row?.safe || usage(id).length) throw new Error("使用中、または管理対象外のファイルを含むため整理できません。");
  await trash(path.join(root, row.retired ? id : TTS_MODELS[id].directoryName));
}
module.exports = { voiceStorage, trashVoiceModel };
