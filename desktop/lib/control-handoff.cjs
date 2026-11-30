// SPDX-License-Identifier: Apache-2.0
const { randomUUID } = require("node:crypto");

const HANDOFF_TOOL = {
  type: "function", name: "control_wait_for_user",
  description: "Pause the task when the user must personally operate the UI, supply a decision, or correct a blocking failure. First recover from transient/stale observations yourself. Explain the precise step in the user's language. Never ask for passwords or secret codes. After this tool end the turn immediately.",
  inputSchema: { type: "object", additionalProperties: false, required: ["reason", "question", "progress"],
    properties: { reason: { type: "string", enum: ["manual", "failure"] }, question: { type: "string", maxLength: 400 },
      targetSurface: { type:"string", enum:["browser","computer"], description:"Surface the user needs to operate, if applicable." }, progress: { type: "string", maxLength: 800 } } },
};
function createHandoff({ reason, question, progress, targetSurface }, en) {
  const action = String(question || "").trim().slice(0, 400);
  if (!action) throw new Error("Describe the step needed to continue.");
  const failure = reason === "failure";
  return { id: randomUUID(), type: "handoff", reason: failure ? "failure" : "manual",
    title: failure ? (en ? "Action needs attention" : "操作が止まりました") : (en ? "Your turn" : "あなたの操作を待っています"),
    ...(["browser","computer"].includes(targetSurface) ? { targetSurface } : {}),
    question: action, progress: String(progress || "").trim().slice(0, 800),
    detail: failure
      ? (en ? "Once the issue is fixed, select Retry or say “continue”." : "問題を解消したら「再試行」を押すか、「続けて」と伝えてください。")
      : (en ? "When ready, select Resume or say “continue”." : "準備ができたら「再開」を押すか、「続けて」と伝えてください。"),
    scope: en ? "Task paused" : "依頼を一時停止中", secureOnly: false };
}
function handoffReply(text) {
  const value = String(text).trim().replace(/[。！!?.、]+$/u, "").trim();
  if (/^(?:中止|停止|キャンセル|やめて|やめる|ストップ|cancel|stop)$/i.test(value)) return "deny";
  if (/^(?:終わった|できた|完了(?:した|しました)?|準備でき(?:た|ました))(?:よ)?[、,。\s]*(?:続けて|再開して)(?:ください)?$/u.test(value)) return "approve";
  if (/^(?:再開(?:して(?:ください)?)?|続けて(?:ください)?|続行(?:して(?:ください)?)?|完了(?:した|しました)?|できた(?:よ)?|終わった(?:よ)?|終わりました|できました|準備できました|もう一度試して|やり直して|(?:ログイン|入力|確認|準備)(?:が)?(?:できた|終わった|完了した)(?:よ)?|はい|いいよ|オッケー|OK|done|continue|resume|retry|yes)$/i.test(value)) return "approve";
  return "";
}
module.exports = { HANDOFF_TOOL, createHandoff, handoffReply };
