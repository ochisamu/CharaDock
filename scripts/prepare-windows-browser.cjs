// SPDX-License-Identifier: Apache-2.0
// npm ci in WSL skips the optional Windows binary. Restore only the locked package.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const name = "node_modules/@agent-browser/cli-win32-x64-msvc";
const destination = path.resolve(__dirname, "..", name);
const lock = require("../package-lock.json").packages[name];
function installed() {
  try {
    return JSON.parse(fs.readFileSync(path.join(destination, "package.json"), "utf8")).version === lock.version
      && fs.statSync(path.join(destination, "bin", "agent-browser.exe")).size > 0;
  } catch { return false; }
}
async function prepare() {
  if (installed()) return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "charadock-browser-"));
  try {
    const archive = path.join(dir, "package.tgz");
    const response = await fetch(lock.resolved, { signal: AbortSignal.timeout(120000) });
    if (!response.ok) throw new Error("agent-browser download failed HTTP " + response.status);
    const bytes = Buffer.from(await response.arrayBuffer());
    if ("sha512-" + crypto.createHash("sha512").update(bytes).digest("base64") !== lock.integrity) {
      throw new Error("agent-browser package integrity mismatch");
    }
    fs.writeFileSync(archive, bytes);
    fs.mkdirSync(destination, { recursive: true });
    execFileSync("tar", ["-xzf", archive, "-C", destination, "--strip-components=1"]);
    if (!installed()) throw new Error("Missing Windows agent-browser executable");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
if (require.main === module) prepare().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = prepare;
