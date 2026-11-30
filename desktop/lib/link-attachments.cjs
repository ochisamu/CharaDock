// SPDX-License-Identifier: Apache-2.0
const fs = require("node:fs/promises");
const path = require("node:path");
const { documentName } = require("./control-files.cjs");
const { normalizeLocalAttachments, MAX_ATTACHMENT_FILES } = require("./local-attachments.cjs");
const LIMIT = 16 * 1024 * 1024;

async function receiveAttachments(root, entries) {
  if (!Array.isArray(entries) || !entries.length || entries.length > MAX_ATTACHMENT_FILES) throw Error("添付は1〜8件です。 / Choose up to eight files.");
  let total = 0;
  const files = entries.map(entry => {
    const name = documentName(entry?.name);
    if (typeof entry.data !== "string" || entry.data.length > Math.ceil(LIMIT / 3) * 4 ||
        entry.data.length % 4 || /[^A-Za-z0-9+/=]/.test(entry.data)) throw Error("Invalid attachment.");
    const data = Buffer.from(entry.data, "base64");
    if (data.toString("base64") !== entry.data || (total += data.length) > LIMIT) throw Error("添付は合計16MBまでです。 / Attachments exceed 16 MB.");
    return { name, data };
  });
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^turn-[a-zA-Z0-9]{6}$/.test(entry.name)) continue;
    const dir = path.join(root, entry.name);
    const stat = await fs.stat(dir).catch(() => null);
    if (stat && Date.now() - stat.mtimeMs > 7 * 86400000) await fs.rm(dir, { recursive: true, force: true });
  }
  const dir = await fs.mkdtemp(path.join(root, "turn-"));
  const paths = [];
  try {
    for (const [index, file] of files.entries()) {
      const sub = path.join(dir, String(index));
      await fs.mkdir(sub);
      const dest = path.join(sub, file.name);
      await fs.writeFile(dest, file.data, { flag: "wx", mode: 0o600 });
      paths.push(dest);
    }
    return normalizeLocalAttachments(paths);
  } catch (error) { await fs.rm(dir, { recursive: true, force: true }); throw error; }
}
module.exports = { receiveAttachments, LIMIT };
