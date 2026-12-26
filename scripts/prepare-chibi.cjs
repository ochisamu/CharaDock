// SPDX-License-Identifier: Apache-2.0
// chibi-runtime's catalog and WASM must move together. Only the package lock
// pins the downloads. No network is needed by an installed CharaDock.
const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { resolve, urlOf } = require("chibi-runtime");
const { dependencies } = require("../package.json");

const directory = path.join(__dirname, "../desktop/chibi");
const names = ["chibi-asr:int8", "chibi-tts:int4", "chibi-yomi:int4", "chibi-yomi:words"];
const files = names.map(name => {
  const { entry, file } = resolve(name);
  if (entry.repository !== "simulacra-inc/" + entry.name || !/^[a-f0-9]{40}$/.test(entry.revision)
    || !/^(?:chibi-runtime\/chibi-[\w-]+\.gguf|words\.tsv)$/.test(file.file)
    || !/^[a-f0-9]{64}$/.test(file.sha256) || !(file.size > 0)) throw Error("Invalid Chibi catalog entry: " + name);
  return { ...file, repository: entry.repository, revision: entry.revision,
    relative: entry.name + "/" + file.file, url: urlOf(name) };
});

const sha256 = data => createHash("sha256").update(data).digest("hex");

async function prepare(root = directory, selection = files, request = fetch) {
  for (const file of selection) {
    const destination = path.join(root, file.relative);
    const stat = fs.lstatSync(destination, { throwIfNoEntry: false });
    if (stat && !stat.isFile()) throw Error("Unexpected Chibi asset type: " + file.relative);
    if (stat?.size === file.size && sha256(fs.readFileSync(destination)) === file.sha256) continue;
    console.log("Fetching", file.relative, file.revision);
    const response = await request(file.url, { signal: AbortSignal.timeout(120000) });
    if (!response.ok) throw Error(file.relative + " download failed (HTTP " + response.status + ")");
    const data = Buffer.from(await response.arrayBuffer());
    if (data.length !== file.size || sha256(data) !== file.sha256) throw Error("Size or SHA-256 mismatch: " + file.relative);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    const tmp = destination + "." + randomUUID() + ".tmp";
    try {
      fs.writeFileSync(tmp, data, { flag: "wx" });
      fs.renameSync(tmp, destination);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }
}

// Check the actual weight contents so a model-card edit is not an update.
// Small files (words.tsv) are plain git blobs without LFS metadata.
async function checkUpdates(request = fetch) {
  const get = async url => {
    const response = await request(url, { signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw Error(url + " returned HTTP " + response.status);
    return response;
  };
  const latest = await (await get("https://registry.npmjs.org/chibi-runtime/latest")).json();
  const updates = [];
  if (latest.version !== dependencies["chibi-runtime"]) updates.push("chibi-runtime " + latest.version);
  for (const repository of new Set(files.map(f => f.repository))) {
    const head = await (await get("https://huggingface.co/api/models/" + repository + "?blobs=true")).json();
    if (head.cardData?.license !== "apache-2.0") updates.push(repository + " license requires review");
    for (const file of files.filter(f => f.repository === repository)) {
      const remote = head.siblings.find(f => f.rfilename === file.file);
      if (!remote || remote.size !== file.size) {
        updates.push(file.relative + " changed or missing");
        continue;
      }
      let hash = remote.lfs?.sha256;
      if (!hash && file.file === "words.tsv") {
        const response = await get(file.url.replace(file.revision, head.sha));
        hash = sha256(Buffer.from(await response.arrayBuffer()));
      }
      if (hash !== file.sha256) updates.push(file.relative + " @ " + head.sha);
    }
  }
  return updates;
}

module.exports = { prepare, files, checkUpdates };
if (require.main === module) {
  const run = process.argv.includes("--check") ? checkUpdates().then(updates => {
    if (!updates.length) return console.log("Chibi runtime and bundled files are current.");
    for (const update of updates) console.log("Review:", update);
    process.exitCode = 1;
  }) : prepare();
  run.catch(error => { console.error(error); process.exitCode = 1; });
}
