// SPDX-License-Identifier: Apache-2.0
const { win32: path } = require("node:path");

function windowsStoreLocalState({ windowsStore, executablePath, localAppData }) {
  if (!windowsStore || !executablePath || !localAppData || !path.isAbsolute(localAppData)) return "";
  const packageFullName = path.basename(path.dirname(executablePath));
  const parts = packageFullName.match(/^([\w.-]+)_\d+(?:\.\d+){3}_(?:x86|x64|arm|arm64|neutral)_[^_]*_([a-z0-9]{13})$/i);
  return parts ? path.join(localAppData, "Packages", `${parts[1]}_${parts[2]}`, "LocalState") : "";
}

module.exports = { windowsStoreLocalState };
