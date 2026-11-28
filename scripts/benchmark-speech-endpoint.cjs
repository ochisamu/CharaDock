// SPDX-License-Identifier: Apache-2.0
// Windows: node scripts/benchmark-speech-endpoint.cjs <profile> <report.json>
// Replays generated Japanese PCM through the installed Silero / ReazonSpeech models.
const fs = require("node:fs");
const path = require("node:path");
const { SpeechCppClient } = require("../desktop/lib/speech-cpp-client.cjs");
const { EmbeddedSherpaVad } = require("../desktop/lib/sherpa-vad.cjs");
const { DeviceSpeechGate } = require("../desktop/lib/device-speech-gate.cjs");
const { resamplePcm16 } = require("../desktop/lib/device-audio.cjs");
const { StreamingSpeechRecognition } = require("../desktop/lib/streaming-speech-recognition.cjs");
const { createSpeechEndpoint } = require("../desktop/speech-endpoint.js");

const [profile, output] = process.argv.slice(2);
if (!profile || !output) throw Error("Supply the existing model profile path and report path.");
const modelDirectory = path.join(profile, "tts-models/speech-cpp-irodori-mf-v0.11.0");
const sherpaDirectory = path.join(profile, "sherpa-onnx-models");
const tts = new SpeechCppClient();
const recognition = new StreamingSpeechRecognition(path.join(profile, "streaming-speech-models"), {
  sherpaBaseDirectory: sherpaDirectory,
});
const rate = 16_000;
const frameSamples = 320;
const silence = ms => Buffer.alloc(Math.round(rate * ms / 1000) * 2);
const clips = new Map();
const voice = {
  executablePath: path.join(modelDirectory, "runtime/speech.exe"),
  modelPath: path.join(modelDirectory, "models/Irodori-TTS-866M-MF-v4.1-F16.gguf"),
  referenceAudioPath: path.join(profile, "irodori-voices/builtin-kohaku.wav"),
  mode: "reference", seed: 42, ownerId: 1,
};
let nextSession = 0;

function floats(pcm) {
  return Float32Array.from({ length: pcm.length / 2 }, (_, index) => pcm.readInt16LE(2 * index) / 32768);
}

function trimSilence(pcm) {
  const rms = block => floats(block).reduce((sum, sample) => sum + sample ** 2, 0) / (block.length / 2);
  const frameBytes = frameSamples * 2;
  let first = 0, last = pcm.length;
  while (first + frameBytes < last && rms(pcm.subarray(first, first + frameBytes)) < .008 ** 2) first += frameBytes;
  while (last - frameBytes > first && rms(pcm.subarray(last - frameBytes, last)) < .008 ** 2) last -= frameBytes;
  return pcm.subarray(first, last);
}

async function generateSpeech(text) {
  const started = performance.now();
  const first = await tts.start({ ...voice, chunks: [{ text }] });
  let firstPcmMs;
  const parts = [];
  for (let next = first; ; next = await tts.next(first.streamId, 1)) {
    if (next.pcmChunk) {
      firstPcmMs ??= Math.round(performance.now() - started);
      parts.push(Buffer.from(next.pcmChunk, "base64"));
    }
    if (next.done) break;
  }
  return { pcm: Buffer.concat(parts), firstPcmMs };
}

async function synthesize(text) {
  if (clips.has(text)) return clips.get(text);
  const { pcm: raw } = await generateSpeech(text);
  const pcm = trimSilence(resamplePcm16(floats(raw), 48_000));
  clips.set(text, pcm);
  return pcm;
}

// Drive the production StackChan host gate with 20 ms PCM. For the PC / Link
// comparison replay the same sample clock and existing frontend silence
// budgets, so endpoint delay is independent of script execution speed.
async function replay({ surface, audio, speechEnd, adaptive, measureReply }) {
  const sessionId = `benchmark-${++nextSession}`;
  const endpoint = createSpeechEndpoint();
  let capturedAt, text = "", boundaryText = "", silentFor = 0, firstVoiceAt = null;
  let vad, gate, ms = 0, segment = null, merged = false, hostEndpoint = false;
  const append = async pcm => {
    const result = await recognition.append(sessionId, { samples: floats(pcm) });
    text = result.text;
    return result;
  };
  const start = () => recognition.start(sessionId);
  if (surface === "StackChan") {
    gate = new DeviceSpeechGate({
      createVad: async () => {
        const detector = new EmbeddedSherpaVad(sherpaDirectory);
        await detector.start("normal");
        return detector;
      },
      onStart: start, onChunk: append, onEnd() {},
      requestEnd() { capturedAt = ms; },
    });
    await gate.begin({
      handsfree: true, localEndpoint: true, adaptiveEndpoint: adaptive,
      async negotiateEndpoint() { hostEndpoint = true; return true; },
    });
  } else {
    await start();
    if (surface === "PC") {
      vad = new EmbeddedSherpaVad(sherpaDirectory);
      await vad.start("normal");
    }
  }

  try {
    for (let i = 0; i + frameSamples * 2 <= audio.length; i += frameSamples * 2) {
      const pcm = audio.subarray(i, i + frameSamples * 2);
      const samples = floats(pcm);
      ms += 20;
      if (gate) {
        await gate.chunk(pcm);
        // Replay the K151 microphone watchdog as well as the real host gate.
        const rms = Math.sqrt(samples.reduce((sum, s) => sum + s * s, 0) / samples.length);
        if (rms >= .0038) { firstVoiceAt ??= ms; silentFor = 0; }
        else silentFor += 20;
        if (firstVoiceAt !== null && silentFor >= (hostEndpoint ? 2000 : 500)) capturedAt ??= ms;
      } else {
        await append(pcm);
        let speaking, candidate;
        if (vad) {
          const result = vad.accept(samples);
          speaking = result.detected;
          candidate = result.segmentComplete;
          if (candidate) segment = result.segmentSamples;
        } else {
          speaking = Math.sqrt(samples.reduce((sum, s) => sum + s * s, 0) / samples.length) >= .009;
          if (speaking) firstVoiceAt ??= ms;
          silentFor = speaking ? 0 : silentFor + 20;
          candidate = firstVoiceAt !== null && silentFor >= 1550 && ms - firstVoiceAt >= 500;
        }
        if (candidate && !boundaryText) boundaryText = text;
        const decision = adaptive ? endpoint.update({ now: ms, speaking, candidate, partial: text }) : candidate && "finish";
        if (decision === "resumed") merged = true;
        if (decision === "finish") capturedAt = ms;
      }
      if (capturedAt !== undefined) break;
    }
    await gate?.end();
    const finalStarted = performance.now();
    let finalText;
    if (segment?.length && !merged) {
      recognition.cancel(sessionId);
      finalText = await recognition.transcribe({ samples: segment });
    } else {
      finalText = (await recognition.finish(sessionId)).text;
    }
    const finalDecodeMs = Math.round(performance.now() - finalStarted);
    const replyFirstPcmMs = measureReply ? (await generateSpeech("うん、わかったよ。")).firstPcmMs : null;
    const afterSpeechMs = capturedAt !== undefined && capturedAt >= speechEnd ? Math.round(capturedAt - speechEnd) : null;
    return {
      endpointMs: capturedAt ?? null,
      premature: capturedAt !== undefined && capturedAt < speechEnd,
      afterSpeechMs, finalDecodeMs, replyFirstPcmMs,
      endToFixedReplyMs: afterSpeechMs === null || replyFirstPcmMs === null ? null : afterSpeechMs + finalDecodeMs + replyFirstPcmMs,
      boundaryText: boundaryText || text, finalText,
    };
  } finally {
    gate?.cancel();
    vad?.stop();
    recognition.cancel(sessionId);
  }
}

async function main() {
  await recognition.prepare();
  const cases = [
    ["topic", "明日の予定については", "午後から出かけます。"],
    ["contrast", "そうなんだけど", "先に別の用事を済ませます。"],
    ["addition", "それから", "折りたたみ傘も持って行きます。"],
    ["unmarked", "東京駅から", "新幹線に乗ります。"],
    ["complete", "明日の天気を教えて。", ""],
    ["short", "ありがとう。", ""],
    ["unfinished", "旅行の計画については", ""],
  ];
  const results = [];
  for (const [id, firstText, secondText] of cases) {
    const first = await synthesize(firstText);
    const second = secondText ? await synthesize(secondText) : Buffer.alloc(0);
    for (const surface of ["StackChan", "PC", "Link"]) {
      const gap = second.length ? (surface === "Link" ? 1700 : 1020) : 0;
      const speechEnd = 300 + (first.length + second.length) / 32 + gap;
      const audio = Buffer.concat([silence(300), first, silence(gap), second, silence(3100)]);
      const replayOptions = { surface, audio, speechEnd, measureReply: id === "complete" || id === "short" };
      const item = { id, surface, gap,
        before: await replay({ ...replayOptions, adaptive: false }),
        after: await replay({ ...replayOptions, adaptive: true }),
      };
      results.push(item);
      console.log(JSON.stringify(item));
    }
  }
  fs.writeFileSync(output, JSON.stringify(results, null, 2) + "\n");
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  tts.stop();
  recognition.close();
});
