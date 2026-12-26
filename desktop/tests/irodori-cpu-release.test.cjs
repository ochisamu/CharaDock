// SPDX-License-Identifier: Apache-2.0
const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const AdmZip = require("adm-zip");
const beforePack = require("../../scripts/prepare-irodori-cpu.cjs");
const { prepare, isPrepared } = beforePack;
const digest = bytes => createHash("sha256").update(bytes).digest("hex");

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "irodori-fork-"));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  const zip = new AdmZip();
  const files = {};
  for (const name of ["irodori-cpu.exe", "LICENSE", "NOTICE.txt"]) {
    const data = Buffer.from("test-" + name);
    zip.addFile(name, data);
    files[name] = digest(data);
  }
  zip.addFile("ignored.exe", Buffer.from("extra"));
  const archive = zip.toBuffer();
  const pin = { version: "0.2.1", revision: 1, files, archiveSha256: digest(archive) };
  const request = async url => {
    assert.equal(url, "https://github.com/ochisamu/irodori-cpu/releases/download/windows-v0.2.1-1/irodori-cpu-windows-x64.zip");
    return new Response(archive);
  };
  return { dir, pin, request };
}

test("Windows archive installs only pinned files, repairs stale files and works offline on a cache hit", async t => {
  const { dir, pin, request } = fixture(t);
  await prepare(dir, pin, request);
  assert.deepEqual(fs.readdirSync(dir).sort(), Object.keys(pin.files).sort());
  assert.ok(isPrepared(dir, pin));
  await prepare(dir, pin, () => assert.fail("unexpected download"));
  fs.writeFileSync(path.join(dir, "irodori-cpu.exe"), "stale");
  assert.ok(!isPrepared(dir, pin));
  await prepare(dir, pin, request);
  assert.ok(isPrepared(dir, pin));
});

test("HTTP failure, wrong archive or mismatched file leave the previous worker untouched", async t => {
  const { dir, pin, request } = fixture(t);
  const worker = path.join(dir, "irodori-cpu.exe");
  fs.writeFileSync(worker, "previous");
  await assert.rejects(prepare(dir, pin, async () => new Response("", { status: 404 })), /404/);
  await assert.rejects(prepare(dir, pin, async () => new Response("bad")), /ZIP SHA-256/);
  const wrong = { ...pin, files: { ...pin.files, LICENSE: digest("other") } };
  await assert.rejects(prepare(dir, wrong, request), /invalid file: LICENSE/);
  assert.equal(fs.readFileSync(worker, "utf8"), "previous");
  assert.deepEqual(fs.readdirSync(dir), ["irodori-cpu.exe"]);
});

test("other platforms skip the Windows-only worker", async () => {
  await beforePack({ electronPlatformName: "darwin" });
  await beforePack({ electronPlatformName: "linux" });
});
