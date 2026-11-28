// SPDX-License-Identifier: Apache-2.0
const assert = require("node:assert/strict");
const { once } = require("node:events");
const test = require("node:test");
const { WebSocketServer } = require("ws");
const { HARU_SAMPLE_RATE, openHaruDialogue } = require("../lib/haru-dialogue.cjs");

async function listen(t) {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(server, "listening");
  t.after(() => {
    for (const socket of server.clients) socket.terminate();
    server.close();
  });
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}

test("Haru streams microphone PCM and attaches each caption to its own audio frame", { timeout: 5000 }, async t => {
  const { server, origin } = await listen(t);
  const heard = [];
  const sent = [];
  server.on("connection", socket => {
    socket.on("message", (data, binary) => {
      if (!binary) {
        sent.push(JSON.parse(data));
        socket.send(JSON.stringify({ type: "started", sample_rate: HARU_SAMPLE_RATE, frame_samples: 3200 }));
        socket.send(Buffer.alloc(6400));
        return;
      }
      sent.push([...data]);
      socket.send(JSON.stringify({ type: "text", text: "こんにちは" }));
      socket.send(Buffer.alloc(6400, 1));
      socket.send(Buffer.alloc(6400, 2));
      socket.send(JSON.stringify({ type: "end" }));
    });
  });
  let ended;
  const finished = new Promise(resolve => { ended = resolve; });
  const dialogue = openHaruDialogue(origin, {
    onAudio(pcm, caption) { heard.push([pcm.length, pcm[0], caption]); },
    onEnd: ended,
  });
  await dialogue.ready;
  dialogue.append(Uint8Array.of(1, 2, 3, 4).buffer);
  assert.equal(await finished, "");
  assert.deepEqual(sent, [{ type: "start", sample_rate: HARU_SAMPLE_RATE }, [1, 2, 3, 4]]);
  assert.deepEqual(heard, [[6400, 0, ""], [6400, 1, "こんにちは"], [6400, 2, ""]]);
});

test("Haru releases the transport when unanswered microphone audio starts to accumulate", { timeout: 5000 }, async t => {
  const { server, origin } = await listen(t);
  server.on("connection", socket => {
    socket.once("message", () => {
      socket.send(JSON.stringify({ type: "started", sample_rate: HARU_SAMPLE_RATE, frame_samples: 3200 }));
    });
  });
  let ended;
  const finished = new Promise(resolve => { ended = resolve; });
  const dialogue = openHaruDialogue(origin, { onAudio() {}, onEnd: ended });
  await dialogue.ready;
  const frame = new ArrayBuffer(6400);
  for (let i = 0; i < 12; i += 1) dialogue.append(frame);
  assert.match(await finished, /could not keep up with the microphone/);
});
