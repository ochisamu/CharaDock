// SPDX-License-Identifier: Apache-2.0
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const AdmZip = require("adm-zip");
const release = require("../desktop/lib/irodori-cpu-release.json");

const destination = path.join(__dirname, "../native/irodori-cpu");
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const tag = pin => `windows-v${pin.version}-${pin.revision}`;

function isPrepared(dir, pin = release) {
  return Object.entries(pin.files).every(([name, sha]) => {
    try {
      const file = path.join(dir, name);
      return fs.lstatSync(file).isFile() && digest(fs.readFileSync(file)) === sha;
    } catch (error) {
      if (error.code === "ENOENT") return false;
      throw error;
    }
  });
}

async function prepare(dir = destination, pin = release, request = fetch) {
  if (isPrepared(dir, pin)) return;
  const url = `https://github.com/ochisamu/irodori-cpu/releases/download/${tag(pin)}/irodori-cpu-windows-x64.zip`;
  console.log("Fetching", url);
  const response = await request(url, { signal: AbortSignal.timeout(90000) });
  if (!response.ok) throw Error(`irodori-cpu download failed (HTTP ${response.status})`);
  const archive = Buffer.from(await response.arrayBuffer());
  if (digest(archive) !== pin.archiveSha256) throw Error("irodori-cpu ZIP SHA-256 mismatch");
  const zip = new AdmZip(archive);
  const files = Object.entries(pin.files).map(([name, sha]) => {
    const bytes = zip.readFile(name);
    if (!bytes || digest(bytes) !== sha) throw Error(`irodori-cpu missing or invalid file: ${name}`);
    return [name, bytes];
  });
  fs.mkdirSync(dir, { recursive: true });
  // Only install named, verified entries. Stage on the same volume for atomic replacement.
  const tmp = fs.mkdtempSync(path.join(dir, ".install-"));
  try {
    for (const [name, bytes] of files) fs.writeFileSync(path.join(tmp, name), bytes, { mode: name.endsWith(".exe") ? 0o755 : 0o644 });
    for (const [name] of files) fs.renameSync(path.join(tmp, name), path.join(dir, name));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  if (!isPrepared(dir, pin)) throw Error("irodori-cpu installation verification failed");
}

async function beforePack(context) {
  if (context.electronPlatformName === "win32") await prepare();
}

module.exports = beforePack;
module.exports.prepare = prepare;
module.exports.isPrepared = isPrepared;
if (require.main === module && (process.platform === "win32" || process.argv.includes("--win"))) {
  prepare().catch(error => { console.error(error); process.exitCode = 1; });
}
