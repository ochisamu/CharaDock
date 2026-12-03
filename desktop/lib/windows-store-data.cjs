// SPDX-License-Identifier: Apache-2.0
const fs = require("node:fs");
const path = require("node:path");
const { win32 } = path;

const MIGRATION_MARKER = ".roaming-profile-imported";
const profilePathFields = new Set([
  "assetDir", "workDirectory", "speechCppExecutablePath", "speechCppModelPath", "speechCppSmallModelPath",
  "piperPlusExecutablePath", "piperPlusModelPath", "piperPlusSpeakerEncoderPath", "piperPlusReferenceAudioPath",
  "supertonicModelDirectory", "irodoriModelDirectory", "irodoriV4ModelDirectory", "irodoriV4Int4ModelDirectory",
  "irodoriV41AnimeModelDirectory", "irodoriMfModelDirectory", "irodoriReferenceAudioPath", "kokoroModelDirectory",
  "beatriceVstPath", "beatriceModelPath", "modelPath",
]);
const transientProfileEntries = new Set(["Cache", "Code Cache", "GPUCache", "DawnGraphiteCache", "DawnWebGPUCache", "Crashpad", "DevToolsActivePort", "LOCK", "preferences.json.tmp", MIGRATION_MARKER]);

function windowsStoreLocalState({ windowsStore, executablePath, localAppData }) {
  if (!windowsStore || !executablePath || !localAppData || !win32.isAbsolute(localAppData)) return "";
  const packageFullName = win32.basename(win32.dirname(executablePath));
  const parts = packageFullName.match(/^([\w.-]+)_\d+(?:\.\d+){3}_(?:x86|x64|arm|arm64|neutral)_[^_]*_([a-z0-9]{13})$/i);
  return parts ? win32.join(localAppData, "Packages", `${parts[1]}_${parts[2]}`, "LocalState") : "";
}

function relocatePreferencePaths(preferences, previous, local) {
  for (const [key, value] of Object.entries(preferences)) {
    if (value && typeof value === "object") {
      relocatePreferencePaths(value, previous, local);
    } else if (profilePathFields.has(key) && typeof value === "string" && path.isAbsolute(value)) {
      const relative = path.relative(previous, value);
      if (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep)) {
        preferences[key] = path.join(local, relative);
      }
    }
  }
}

function importRoamingProfile(previous, local) {
  const marker = path.join(local, MIGRATION_MARKER);
  if (path.relative(previous, local) === "" || fs.existsSync(marker)) return [];
  const failures = [];
  let staging;
  try {
    let entries;
    try {
      entries = fs.readdirSync(previous, { withFileTypes: true });
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      entries = [];
    }
    staging = fs.mkdtempSync(path.join(local, ".roaming-import-"));
    for (const entry of entries) {
      if ((!entry.isFile() && !entry.isDirectory()) || transientProfileEntries.has(entry.name) || entry.name.startsWith("Singleton")) continue;
      const destination = path.join(local, entry.name);
      if (fs.existsSync(destination)) continue;
      const input = path.join(previous, entry.name);
      const temporary = path.join(staging, entry.name);
      try {
        fs.cpSync(input, temporary, {
          recursive: true,
          filter: (source) => !fs.lstatSync(source).isSymbolicLink(),
        });
        if (entry.name === "preferences.json") {
          const content = fs.readFileSync(temporary, "utf8");
          try {
            const preferences = JSON.parse(content);
            if (preferences && typeof preferences === "object") {
              relocatePreferencePaths(preferences, previous, local);
              // Replace an inherited read-only file with a fresh app-owned file.
              const adjusted = path.join(staging, ".preferences-rebased");
              fs.writeFileSync(adjusted, JSON.stringify(preferences, null, 2), { mode: 0o600 });
              fs.renameSync(adjusted, destination);
              continue;
            }
          } catch (error) {
            if (!(error instanceof SyntaxError)) throw error;
          }
        }
        fs.renameSync(temporary, destination);
      } catch (error) {
        failures.push(error.code || "copy-failed");
      }
    }
    if (!failures.length) fs.writeFileSync(marker, "");
  } catch (error) {
    failures.push(error.code || "migration-failed");
  } finally {
    if (staging) {
      try { fs.rmSync(staging, { recursive: true, force: true }); } catch {}
    }
  }
  return failures;
}

module.exports = { importRoamingProfile, windowsStoreLocalState };
