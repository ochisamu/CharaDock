// SPDX-License-Identifier: Apache-2.0
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { importRoamingProfile, windowsStoreLocalState } = require("../lib/windows-store-data.cjs");

test("Store profile storage stays in LocalState across package versions", () => {
  const localAppData = String.raw`C:\Users\Example\AppData\Local`;
  const executablePath = String.raw`C:\Program Files\WindowsApps\ochisamu.CharaDock_0.9.4.0_x64__prnprem649zvr\CharaDock.exe`;
  const args = { windowsStore: true, executablePath, localAppData };
  const expected = path.win32.join(localAppData, "Packages", "ochisamu.CharaDock_prnprem649zvr", "LocalState");
  assert.equal(windowsStoreLocalState(args), expected);
  assert.equal(windowsStoreLocalState({ ...args, executablePath: executablePath.replace("0.9.4.0", "1.0.0.0") }), expected);
  assert.equal(windowsStoreLocalState({ ...args, windowsStore: false }), "");
});

test("Roaming import preserves existing local data and remaps managed paths", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "charadock-store-profile-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const previous = path.join(root, "Roaming", "charadock");
  const local = path.join(root, "LocalState", "charadock");
  fs.mkdirSync(local, { recursive: true });
  for (const name of ["sbv2-models", "logs", "Cache"]) fs.mkdirSync(path.join(previous, name), { recursive: true });
  const modelPath = path.join(previous, "sbv2-models", "model.aivmx");
  fs.writeFileSync(modelPath, "model");
  fs.writeFileSync(path.join(previous, "logs", "charadock.log"), "existing logs");
  fs.writeFileSync(path.join(previous, "settings.json"), "old value");
  fs.writeFileSync(path.join(local, "settings.json"), "local value");
  const external = path.join(previous + "-external", "model.onnx");
  const data = { customCharacters: [{ assetDir: modelPath }], beatriceModels: [{ modelPath: external }], history: [modelPath] };
  fs.writeFileSync(path.join(previous, "preferences.json"), JSON.stringify(data));
  assert.deepEqual(importRoamingProfile(previous, local), []);
  assert.equal(fs.readFileSync(path.join(local, "logs", "charadock.log"), "utf8"), "existing logs");
  assert.equal(fs.readFileSync(path.join(local, "settings.json"), "utf8"), "local value");
  assert.equal(fs.readFileSync(path.join(local, "sbv2-models", "model.aivmx"), "utf8"), "model");
  assert.equal(fs.existsSync(path.join(local, "Cache")), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(local, "preferences.json"), "utf8")), {
    ...data, customCharacters: [{ assetDir: path.join(local, "sbv2-models", "model.aivmx") }],
  });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(previous, "preferences.json"), "utf8")), data);
  fs.writeFileSync(path.join(previous, "added-later.json"), "{}");
  assert.deepEqual(importRoamingProfile(previous, local), []);
  assert.equal(fs.existsSync(path.join(local, "added-later.json")), false);
});
