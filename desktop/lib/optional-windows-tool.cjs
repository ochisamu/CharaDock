// SPDX-License-Identifier: Apache-2.0
const fs = require("node:fs/promises");
const path = require("node:path");
const { promisify } = require("node:util");
const execFile = promisify(require("node:child_process").execFile);
const { downloadVerifiedFile } = require("./tts-model-download.cjs");

const UV = {
  directory: "uv-0.13.13",
  executable: "uv.exe",
  name: "uv.zip",
  url: "https://github.com/astral-sh/uv/releases/download/0.13.13/uv-x86_64-pc-windows-msvc.zip",
  bytes: 15732878,
  sha256: "b656d0fee47bfac6d2656743c74131b248aaadcfa7359fa0b0c05b07d8ed576a",
};

async function installWindowsTool(root, release, fetchImpl, onDownload) {
  if (process.platform !== "win32" || process.arch !== "x64")
    throw new Error("この音声エンジンはWindows x64で利用できます。");
  const directory = path.join(root, release.directory);
  const executable = path.join(directory, release.executable);
  if (
    await fs.stat(executable).then(
      (s) => s.isFile(),
      () => false,
    )
  )
    return executable;
  await fs.mkdir(root, { recursive: true });
  const staging = await fs.mkdtemp(path.join(root, ".install-"));
  try {
    const archive = path.join(staging, release.name);
    let loaded = 0;
    let lastPercent = -1;
    await downloadVerifiedFile({
      fetchImpl,
      file: release,
      destination: archive,
      onChunk: (count) => {
        loaded += count;
        const percent = Math.floor((100 * loaded) / release.bytes);
        if (percent !== lastPercent) onDownload?.(loaded, release.bytes);
        lastPercent = percent;
      },
    });
    await execFile(
      path.join(process.env.SystemRoot, "System32", "tar.exe"),
      ["-xf", archive, "-C", staging],
      { windowsHide: true },
    );
    await fs.unlink(archive);
    await fs.access(path.join(staging, release.executable));
    try {
      await fs.rename(staging, directory);
    } catch (error) {
      if (!(await fs.stat(executable).catch(() => null))?.isFile()) throw error;
    }
    return executable;
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}
module.exports = { installWindowsTool, UV };
