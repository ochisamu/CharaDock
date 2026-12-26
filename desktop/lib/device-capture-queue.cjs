// SPDX-License-Identifier: Apache-2.0
// Keep input ingestion ordered without waiting for an entire assistant reply.
function resetCaptureQueue(gateway) {
  gateway.captureEpoch = (gateway.captureEpoch || 0) + 1;
  gateway.captureSession = null;
  gateway.captureQueue = Promise.resolve();
}

function handleCaptureFrame(gateway, frame, types) {
  const { type } = frame;
  if (![types.PTT_START, types.PCM_CHUNK, types.PTT_END].includes(type)) return false;
  let session = gateway.captureSession;
  if (type === types.PTT_START) {
    if (session?.valid && !session.endReceived) {
      // A lost PTT_END from a drained reply cannot own the next capture.
      if (session.playbackSequence === undefined || gateway.supportsVoiceInterruption?.(session.playbackSequence))
        return true;
      session.valid = false;
    }
    const payload = frame.payload;
    const bargeIn = payload?.[0] === 2;
    const playbackSequence = bargeIn && payload.length === 3 ? payload.readUInt16LE(1) : undefined;
    if (bargeIn && (playbackSequence === undefined || !gateway.supportsVoiceInterruption?.(playbackSequence)))
      return true;
    session = { epoch: gateway.captureEpoch || 0, valid: true, endReceived: false,
      startSequence: frame.sequence, playbackSequence };
    gateway.captureSession = session;
  } else if (!session || session.endReceived) return true;
  if (type === types.PTT_END) session.endReceived = true;
  const current = () => session.valid && session.epoch === (gateway.captureEpoch || 0);
  const report = (error) => {
    if (!current()) return;
    session.valid = false;
    gateway.reportCallbackError(error);
  };
  const payload = type === types.PCM_CHUNK ? Buffer.from(frame.payload) : null;
  const manual = type === types.PTT_START && frame.payload?.length === 1 && frame.payload[0] === 1;
  gateway.captureQueue = gateway.captureQueue.then(async () => {
    if (!current()) return;
    if (type === types.PTT_START) {
      // A host-declined capture may be stopped without a device PTT_END.
      const options = typeof gateway.useHostCaptureEndpoint === "function" ? { manual, sequence: frame.sequence } : { manual };
      if (frame.payload?.length === 1 && frame.payload[0] === 3 &&
          gateway.capabilities?.capabilities?.audio?.tapHostVad === true) {
        options.manual = true;
        options.tap = true;
      }
      // RLCD / ATOM advertise host-controlled hands-free capture on this
      // start only. Never direct delayed commands to a replacement session.
      if (frame.payload?.length === 1 && frame.payload[0] === 4 && Number.isInteger(session.startSequence)) {
        options.captureControl = async operation => {
          if (!current() || gateway.captureSession !== session || session.endReceived) return false;
          const message = Buffer.alloc(3);
          message[0] = operation;
          message.writeUInt16LE(session.startSequence, 1);
          if (gateway.writeWithAck) await gateway.writeWithAck(0x69, message, { timeoutMs: 350 });
          else await gateway.writeFrame(0x69, message, { waitForAck: true, timeoutMs: 350 });
          // Firmware emits PTT_END before acknowledging a stop. If that
          // frame was lost, close only this still-current capture.
          if (operation === 1 && current() && gateway.captureSession === session && !session.endReceived)
            handleCaptureFrame(gateway, { type: types.PTT_END }, types);
          return current() && gateway.captureSession === session && !session.endReceived;
        };
      }
      if (session.playbackSequence !== undefined) options.playbackSequence = session.playbackSequence;
      if (await gateway.callbacks.onPttStart(options) === false) session.valid = false;
    }
    else if (type === types.PCM_CHUNK) await gateway.callbacks.onPcmChunk(payload);
    else {
      // End claims the capture synchronously; its returned promise also owns
      // recognition/response/playback, which must not block a later follow-up.
      Promise.resolve(gateway.callbacks.onPttEnd()).catch(report);
    }
  }).catch(report);
  return true;
}

module.exports = { handleCaptureFrame, resetCaptureQueue };
