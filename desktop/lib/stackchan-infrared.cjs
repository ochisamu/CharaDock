// SPDX-License-Identifier: Apache-2.0
const fs = require("node:fs");
const { randomUUID, randomInt } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");

function phrase(text) {
  return String(text || "").normalize("NFKC").trim().toLowerCase().replace(/[。.!！、,\s]+/gu, "");
}
function labels(name, alias) {
  const values = [name, alias].map(value => String(value || "").trim());
  if (!phrase(values[0]) || values.some(value => value.length > 60 || /[\u0000-\u001f]/u.test(value)))
    throw new Error("操作名と呼びかけは60文字以内で入力してください。");
  return values;
}
function validWave(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 14 || bytes.length > 2046 || bytes.length % 2) return false;
  let total = 0;
  for (let i = 0; i < bytes.length; i += 2) {
    const us = bytes.readUInt16LE(i);
    if (us < 40 || us > 65000 || (total += us) > 1200000) return false;
  }
  return true;
}
// Hitachi's 424-bit family uses complementary byte pairs from byte 3 on.
// Restore the carrier envelope from validated data bit periods. A complete
// data section can be used even when the receiver clipped the long leader.
// IRremoteESP8266 2.9.0: IRHitachiAc424::stateReset(), setTemp(27),
// off(), getRaw(). Only this reference STOP (with its observed temperature)
// can recover a clipped fixed trailer. No other command is inferred.
const hitachiStopReference = Buffer.from(
  "01100040bfff00cc33926d13ec6c9300ff00ff00ff00ff00ff53ace11e00ff00ff807f03fc01fe887700ff00ffff00ff00ff00ff00", "hex");
function hitachi424(wave) {
  if (!validWave(wave)) return null;
  const pulses = Array.from({length:wave.length / 2}, (_,i) => wave.readUInt16LE(i * 2));
  const bits = 424;
  for (let header = 0; header <= Math.min(4, pulses.length - 3); header += 2) {
    if (pulses[header] < 2500 || pulses[header] > 4500 ||
        pulses[header + 1] < 900 || pulses[header + 1] > 2400) continue;
    const available = Math.min(bits, Math.floor((pulses.length - header - 3) / 2));
    const clipped = available < bits;
    if (clipped && (available < 344 || header !== 2 || pulses[0] < 15000 ||
        pulses[0] + pulses[1] < 72000 || pulses[0] + pulses[1] > 86000)) continue;
    const bytes = Buffer.alloc(bits / 8);
    const canonical = [29784, 49290, 3416, 1604];
    let complete = true;
    for (let bit = 0; bit < available; bit++) {
      const i = header + 2 + bit * 2;
      const period = pulses[i] + pulses[i + 1];
      if (pulses[i] < 180 || pulses[i] > 760 || period < 620 || period > 1980 ||
          (period > 1070 && period < 1370)) { complete = false; break; }
      const one = period >= 1370;
      if (one) bytes[bit >> 3] |= 1 << (bit % 8);
      canonical.push(463, one ? 1208 : 372);
    }
    if (!complete || bytes[0] !== 1 || bytes[1] !== 0x10) continue;
    if (clipped) {
      const reference = Buffer.from(hitachiStopReference);
      reference[13] = bytes[13]; reference[14] = bytes[13] ^ 255;
      const temperature = reference[13] >>> 2;
      if (temperature < 16 || temperature > 32) continue;
      const fullBytes = Math.floor(available / 8), tailMask = (1 << (available % 8)) - 1;
      if (!reference.subarray(0, fullBytes).equals(bytes.subarray(0, fullBytes)) ||
          ((reference[fullBytes] ^ bytes[fullBytes]) & tailMask) !== 0) continue;
      for (let i = available; i < bits; i++)
        canonical.push(463, (reference[i >> 3] & (1 << (i % 8))) ? 1208 : 372);
      reference.copy(bytes);
    }
    if (bytes.subarray(3).some((byte, i, pairs) => i % 2 === 1 && (byte ^ pairs[i-1]) !== 255)) continue;
    canonical.push(463);
    const result = Buffer.alloc(canonical.length * 2);
    canonical.forEach((us, i) => result.writeUInt16LE(us, i * 2));
    return result;
  }
  return null;
}
function incompleteWave(wave) {
  const mark = wave.readUInt16LE(0), space = wave.readUInt16LE(2);
  // The leader is distinctive even when the demodulator shortens its mark.
  const longHitachiLeader = mark >= 15000 && mark <= 36000 &&
    space >= 42000 && space <= 64000 && mark + space >= 72000 && mark + space <= 86000;
  const missingHeader = wave.length > 200 && mark < 900 && space < 1000;
  return longHitachiLeader || missingHeader;
}
class StackchanInfrared {
  constructor(file, gateway) {
    this.file = file;
    this.gateway = gateway;
    this.session = null;
    this.actions = [];
    try {
      const rows = JSON.parse(fs.readFileSync(file, "utf8"));
      if (!Array.isArray(rows) || rows.some(row => !row || typeof row.name !== "string" ||
          typeof row.signal !== "string" || !validWave(Buffer.from(row.signal, "base64"))))
        throw new Error("Invalid stored infrared actions");
      this.actions = rows;
    } catch (error) { if (error.code !== "ENOENT") this.readError = true; }
  }
  list() { return this.actions.map(({ id, name, alias, deviceId, format }) => ({ id, name, alias, deviceId, format })); }
  save(actions) {
    if (this.readError) throw new Error("保存済みの赤外線設定を読み込めません。stackchan-infrared.json を確認してください。");
    const tmp = this.file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(actions), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
    this.actions = actions;
  }
  remove(id) { this.save(this.actions.filter(action => action.id !== id)); }
  connected(deviceId) {
    const gateway = this.gateway();
    const status = gateway?.status();
    if (!status?.connected || !status.capabilities?.infrared?.raw38kHz ||
        !status.device?.deviceId || (deviceId && status.device.deviceId !== deviceId))
      throw new Error("この操作を学習したStackChanを接続してください。赤外線対応ファームウェアが必要です。");
    return { gateway, deviceId: status.device.deviceId };
  }
  async learn(input, onListening = () => {}) {
    if (this.session) throw new Error("別の信号を学習中です。");
    const [name, alias] = labels(input?.name, input?.alias);
    const previous = input?.id ? this.actions.find(row => row.id === input.id) : null;
    if (input?.id && !previous) throw new Error("再学習する操作が見つかりません。");
    const format = input?.format === "hitachi424" ? "hitachi424" : "auto";
    const keys = [name, alias].filter(Boolean).map(phrase);
    if (this.actions.some(action => action !== previous && [action.name, action.alias].filter(Boolean).some(value => keys.includes(phrase(value)))))
      throw new Error("同じ操作名か呼びかけが登録されています。別の名前にしてください。");
    if (!previous && this.actions.length >= 24) throw new Error("登録できる操作は24件までです。");
    const { gateway, deviceId } = this.connected(previous?.deviceId);
    const session = { gateway, token: randomInt(1, 65536), cancelled: false };
    this.session = session;
    try {
      await gateway.infraredCommand("learn", session.token);
      onListening();
      const deadline = Date.now() + 19500;
      let missingReplies = 0;
      while (Date.now() < deadline) {
        await delay(220);
        if (session.cancelled) throw new Error("学習を取り消しました。");
        if (this.connected(deviceId).gateway !== gateway) throw new Error("接続が切り替わりました。もう一度学習してください。");
        let result;
        try {
          result = await gateway.infraredCommand("poll", session.token);
          missingReplies = 0;
        } catch (error) {
          // Reading the retained result is idempotent. Keep the same learning session.
          if (error.code === "DEVICE_RESPONSE_TIMEOUT" && ++missingReplies < 3) continue;
          throw new Error("StackChanとの通信が途切れました。接続状態を確認してもう一度お試しください。");
        }
        if (session.cancelled) throw new Error("学習を取り消しました。");
        if (result[0] === 0) continue;
        if (result[0] === 2) break;
        const wave = result.subarray(1);
        if (result[0] !== 1 || !validWave(wave)) throw new Error("信号を読み取れませんでした。ボタンを短く一度押して再試行してください。");
        const verified = hitachi424(wave);
        if (!verified && (format === "hitachi424" || incompleteWave(wave)))
          throw new Error(`信号の先頭または全体を確認できませんでした（${wave.length / 2}区間、先頭${wave.readUInt16LE(0)}µs）。頭の上面中央にリモコンを向けて再学習してください。`);
        if (previous && !this.actions.includes(previous)) throw new Error("学習中に元の操作が削除されました。");
        const row = { id: previous?.id || randomUUID(), name, alias, deviceId,
          format, signal: (verified || wave).toString("base64") };
        this.save(previous ? this.actions.map(action => action === previous ? row : action) : [...this.actions, row]);
        return;
      }
      throw new Error("信号が届きませんでした。赤外線リモコンをStackChanの頭の上面中央に向けてください。電波式・Bluetooth式は学習できません。");
    } finally {
      await gateway.infraredCommand("cancel", session.token).catch(() => {});
      if (this.session === session) this.session = null;
    }
  }
  cancel() { if (this.session) this.session.cancelled = true; }
  async send(id) {
    const action = this.actions.find(row => row.id === id);
    if (!action) throw new Error("登録した操作が見つかりません。");
    if (this.session) throw new Error("学習が終わってから送信してください。");
    const { gateway } = this.connected(action.deviceId);
    const wave = Buffer.from(action.signal, "base64");
    if (incompleteWave(wave) && !hitachi424(wave))
      throw new Error("信号が途中で欠けています。頭の上面中央にリモコンを向け、設定から再学習してください。");
    await gateway.infraredCommand("send", wave);
    return action.name;
  }
  async match(text, classify) {
    const candidates = this.list();
    if (!candidates.length || !text || text.length > 160) return null;
    const key = phrase(text);
    const exact = candidates.filter(row => [row.name, row.alias].some(value => value && phrase(value) === key));
    if (exact.length) return exact.length === 1 ? exact[0].id : null;
    if (!classify) return null;
    const idx = await classify(text, candidates).catch(() => -1);
    return candidates[idx]?.id || null;
  }
}
module.exports = { StackchanInfrared, validWave, hitachi424 };
