// SPDX-License-Identifier: Apache-2.0
const { createHash } = require("node:crypto");

// Count calls without a newly observed state. A reread of an earlier page
// (including an A/B loop) doesn't buy another block of actions.
function checkProgress(session) {
  const budget = session.progressBudget ??= { calls: 0, stalled: 0, seen: new Set() };
  if (++budget.calls > 600 || ++budget.stalled > 40) {
    throw Error("操作を一時停止しました。進み具合と現在の画面を確認してください。 / Check progress before continuing.");
  }
}
function observeProgress(session, result) {
  const hash = createHash("sha256");
  for (const item of result?.contentItems || []) {
    if (item.type === "inputImage") hash.update(item.imageUrl || "");
    if (item.type === "inputText") hash.update(String(item.text).replace(/page-\d+-/g, "page-")
      .replace(/"(?:ref|tabRef|snapshotId|completedAt)"\s*:\s*"[^"]*"/g, ""));
  }
  const key = hash.digest("hex");
  const budget = session.progressBudget;
  if (budget && !budget.seen.has(key)) {
    budget.seen.add(key);
    budget.stalled = 0;
  }
}
module.exports = { checkProgress, observeProgress };
