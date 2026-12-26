// SPDX-License-Identifier: Apache-2.0

function truncateUtf8(value, maximumBytes) {
  const text = String(value || "").replace(/\u0000|[\u0001-\u0008\u000b-\u000d\u000e-\u001f\u007f]/g, " ");
  if (Buffer.byteLength(text, "utf8") <= maximumBytes) return text;
  let output = "";
  for (const character of text) {
    if (Buffer.byteLength(output + character, "utf8") > maximumBytes) break;
    output += character;
  }
  return output;
}

function liveCaptionWindow(value, limit = 88) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  const sentences = text.match(/[^。！？!?]+[。！？!?]*|[。！？!?]+/gu) || [];
  return Array.from(sentences.slice(-2).join("").trim()).slice(-limit).join("");
}

function buildRlcd42Scene({
  characterName = "CharaDock",
  characterId = "",
  interactionMode = "chat",
  turn = {},
  speechInputProvider = "",
  beatrice = false,
  captionMode = "auto",
  caption = "",
  manualStep = false,
  listenForManualReply = false,
  manualVoiceAvailable = true,
  liveCaption = false,
  activityOverride = "",
  voiceInputStage = "",
  language = "ja",
  transport = "usb",
  nowPlaying = null,
  now = Date.now(),
} = {}) {
  const text = (japanese, english) => language === "en" ? english : japanese;
  const status = {
    listening: "listening",
    thinking: "thinking",
    working: "working",
    speaking: "speaking",
    completed: "completed",
    error: "error",
    approval: "approval",
    "approval-required": "approval",
  }[String(turn.status || "idle")] || "idle";
  const workMode = status === "idle" ? interactionMode === "work" : turn.mode === "work";
  const visibleCaption = manualStep || captionMode === "auto" ? truncateUtf8(caption, 960).trim() : "";
  const voiceInput = (status === "listening" && voiceInputStage === "listening")
    || (status === "thinking" && voiceInputStage === "recognizing");
  const scene = manualStep ? "conversation" : status === "error" ? "recovery"
    : voiceInput ? "conversation"
    : liveCaption && visibleCaption ? "conversation"
    : status === "speaking" && visibleCaption ? "conversation" : workMode ? "work"
    : status === "idle" || !visibleCaption ? "home" : "conversation";
  const activity = {
    idle: text("準備できています", "Ready"),
    listening: text("聞いています…", "Listening…"),
    thinking: text("考えています…", "Thinking…"),
    working: text("作業を進めています…", "Working…"),
    speaking: text("話しています", "Speaking"),
    completed: text("完了しました", "Completed"),
    approval: text("PCで確認してください", "Check the PC"),
    error: text("PCとの状態を確認してください", "Check the PC connection"),
  }[status];
  const live = speechInputProvider === "realtime";
  const activeTransport = String(transport || "").toLowerCase() === "wifi"
    ? "wifi"
    : "usb";
  const startedAt = Number(turn.startedAt) || 0;
  const currentTime = Number(now) || Date.now();
  return {
    scene,
    // RLCD firmware starts hands-free monitoring only in Idle or Listening.
    // Its independent approval flag and the conversation text keep the prompt visible.
    state: manualStep && status === "approval" && listenForManualReply ? "listening" : status,
    characterName: truncateUtf8(characterName || "CharaDock", 48),
    ...(characterId ? { characterId: truncateUtf8(characterId, 80) } : {}),
    modeLabel: workMode ? "WORK" : live ? "LIVE" : "CHAT",
    connected: true,
    live,
    beatrice: beatrice === true,
    approval: status === "approval",
    elapsedSeconds: startedAt ? Math.max(0, Math.min(0xffffffff, Math.floor((currentTime - startedAt) / 1000))) : 0,
    artifactCount: Math.min(0xffff, Array.isArray(turn.artifacts) ? turn.artifacts.length : 0),
    caption: voiceInput
      ? truncateUtf8(activityOverride || (status === "listening"
        ? text("聞いています…", "Listening…") : text("音声を認識しています…", "Recognizing speech…")), 384)
      : scene === "conversation" ? visibleCaption : "",
    activity: truncateUtf8(activityOverride || activity, 384),
    nextAction: manualStep && !manualVoiceAvailable ? text("PC・Linkで再開または中止", "Resume or stop on PC or Link") : manualStep ? text("「続けて」で再開・「中止」で終了", "Say continue or stop") : status === "approval" ? text("許可または却下を選択", "Approve or decline") : "",
    // Reuse the existing bounded footer text channel. Never overwrite speech,
    // approval, or work status, and never open the conversation panel for music.
    footer: scene === "home" && ["idle", "completed"].includes(status)
      && nowPlaying?.title && nowPlaying.status === "Playing"
      ? `${text("再生中", "Playing")}\n${truncateUtf8(nowPlaying.title, 96)}\n${truncateUtf8(nowPlaying.artist, 40)}`
      : activeTransport === "wifi"
      ? text("Wi-Fi接続  CharaDock", "Wi-Fi  CharaDock")
      : text("USB接続  CharaDock", "USB  CharaDock"),
  };
}

module.exports = { buildRlcd42Scene, truncateUtf8, liveCaptionWindow };
