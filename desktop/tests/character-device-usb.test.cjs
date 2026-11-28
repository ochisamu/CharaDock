// SPDX-License-Identifier: Apache-2.0
const assert = require("node:assert/strict");
const test = require("node:test");
const { createCharacterDeviceUsbDiscovery } = require("../lib/character-device-usb.cjs");

test("two identical USB interfaces are selected by board identity without reprobe of the active port", async () => {
  const ports = [{ path: "COM3" }, { path: "COM4" }];
  const stackchan = "m5stack-stackchan-k151";
  const rlcd = "waveshare-esp32-s3-rlcd-4.2";
  const probed = [];
  let occupied = false;
  const find = createCharacterDeviceUsbDiscovery({
    occupiedBoard: key => occupied && key === "com3" ? stackchan : "",
    readIdentity: async (_serial, path) => {
      probed.push(path);
      return path === "COM3" ? stackchan : rlcd;
    },
  });
  assert.deepEqual(await Promise.all([find(ports, stackchan), find(ports, rlcd)]), ports);
  occupied = true;
  assert.equal(await find(ports, rlcd), ports[1]);
  assert.deepEqual(probed, ["COM3", "COM4"]);
});
