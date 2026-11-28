// SPDX-License-Identifier: Apache-2.0
// Electron's sandboxed preload can require only Electron modules. Embed the
// shared, dependency-free player instead of weakening the mascot sandbox.
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname,"..");
const file = path.join(root,"desktop/preload-mascot.cjs");
const source = fs.readFileSync(file,"utf8");
function embed(source, filename, marker, binding, indent) {
  const shared = fs.readFileSync(path.join(root, "desktop", filename), "utf8").replace(/\r\n/g, "\n");
  const start = shared.indexOf("this, function() {\n") + "this, function() {\n".length;
  const end = shared.lastIndexOf("\n});");
  if (start < 20 || end < start) throw new Error(`${filename} wrapper changed`);
  const begin = `${indent}// BEGIN GENERATED ${marker}`;
  const finish = `${indent}// END GENERATED ${marker}`;
  const from = source.indexOf(begin);
  const to = source.indexOf(finish, from);
  if (from < 0 || to < 0) throw new Error(`${marker} preload marker missing`);
  const generated = `${begin}\n${indent}const ${binding} = (() => {\n${shared.slice(start, end)}\n${indent}})();\n${finish}`;
  return source.slice(0, from) + generated + source.slice(to + finish.length);
}
const withSpeech = embed(source, "../vendor/keshin2d/speech.js", "KESHIN SPEECH", "keshinSpeech", "  ");
const output = embed(embed(withSpeech, "pcm-speech-player.js", "PCM PLAYER", "pcmSpeech", "  "),
  "speech-endpoint.js", "SPEECH ENDPOINT", "speechEndpoint", "");
if (output !== source) fs.writeFileSync(file,output);
