// SPDX-License-Identifier: Apache-2.0
const { DeviceProtocolV2Decoder, FRAME_TYPES, encodeFrame, parseJsonPayload } = require("./device-protocol-v2.cjs");

function readUsbIdentity(SerialPort, path, timeoutMs = 650) {
  return new Promise((resolve) => {
    const port = new SerialPort({ path, baudRate: 500_000, autoOpen: false });
    const decoder = new DeviceProtocolV2Decoder();
    const sequence = 0xd31c;
    let settled = false;
    const finish = (identity = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (port.isOpen) port.close(() => resolve(identity));
      else resolve(identity);
    };
    const timer = setTimeout(finish, timeoutMs);
    port.on("error", () => finish());
    port.on("data", (bytes) => {
      for (const frame of decoder.push(bytes)) {
        if (frame.type !== FRAME_TYPES.DEVICE_HELLO || frame.sequence !== sequence) continue;
        const hello = parseJsonPayload(frame.payload);
        if (hello?.board) finish(hello.board);
      }
    });
    port.open((error) => {
      if (error) return finish();
      if (settled) return port.close(() => {});
      port.write(encodeFrame(FRAME_TYPES.DEVICE_HELLO, sequence), (writeError) => {
        if (writeError) finish();
      });
    });
  });
}

function createCharacterDeviceUsbDiscovery({ occupiedBoard, readIdentity = readUsbIdentity } = {}) {
  let queue = Promise.resolve();
  const recent = new Map();
  return (ports, board, SerialPort) => {
    const probe = queue.then(async () => {
      const matches = [];
      for (const port of ports) {
        const key = port.path.toLowerCase();
        const owner = occupiedBoard?.(key);
        let identity = owner || recent.get(key)?.board;
        if (!owner && Date.now() - (recent.get(key)?.at || 0) > 1500) {
          identity = await Promise.resolve().then(() => readIdentity(SerialPort, port.path)).catch(() => null);
          recent.set(key, { board: identity, at: Date.now() });
        }
        if (identity === board) matches.push(port);
      }
      return matches.length === 1 ? matches[0] : null;
    });
    queue = probe.catch(() => {});
    return probe;
  };
}

module.exports = { createCharacterDeviceUsbDiscovery };
