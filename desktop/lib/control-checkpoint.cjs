// SPDX-License-Identifier: Apache-2.0
const fs = require("node:fs");

// Store a task bookmark, never live input authority, window handles or rendered frames.
const fields = ["id", "goal", "characterId", "mode", "workspace", "allowedHost", "allowedHosts",
  "explicitHosts", "workRunId", "surface", "manualOwner", "turnInputs", "threadId", "receipts", "handoff", "lastUi", "lastPage"];
function saveCheckpoint(file, session) {
  const saved = Object.fromEntries(fields.map(key => [key, session[key]]));
  fs.writeFileSync(file + ".new", JSON.stringify(saved), { mode: 0o600 });
  fs.renameSync(file + ".new", file);
}
function loadCheckpoint(file, prefs) {
  if (!fs.existsSync(file)) return null;
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    if (prefs.computerBrowserControlEnabled && saved.handoff?.id && saved.id && saved.goal) {
      if (saved.characterId !== prefs.characterId || saved.mode !== prefs.interactionMode || saved.workspace !== prefs.workDirectory) return null;
      return { ...Object.fromEntries(fields.map(key => [key, saved[key]])), active: false, handoffReady: true, restored: true };
    }
  } catch { /* Unreadable bookmarks cannot start a task. Preserve them for recovery. */ }
  return null;
}
function recordReceipt(session, entry) {
  const receipts = session.receipts ??= [];
  receipts.push(entry);
  if (receipts.length > 64) receipts.shift();
}
// Keep the start of a failing build as well as its final diagnostic, even when
// the harness streams output without providing a final aggregatedOutput.
const LOG_LIMIT = 64 * 1024;
const LOG_GAP = "\n… [中略 / output omitted] …\n";
function retainedOutput(value) {
  if (value.length <= LOG_LIMIT) return value;
  const head = LOG_LIMIT / 2;
  return value.slice(0, head) + LOG_GAP + value.slice(-(LOG_LIMIT - head - LOG_GAP.length));
}
function observeCommand(session, message) {
  const { item, itemId, delta } = message.params || {};
  const id = item?.id || itemId;
  if (!id) return false;
  const jobs = session.jobs ??= new Map();
  if (item?.type === "commandExecution" && message.method === "item/started") {
    if (jobs.has(id)) return false;
    if (jobs.size >= 32) {
      const finished = [...jobs.values()].find(job => job.endedAt);
      if (finished) jobs.delete(finished.id);
    }
    jobs.set(id, { id, startedAt: Date.now(), status: "running", output: "" });
    return true;
  }
  const job = jobs.get(id);
  if (!job || job.endedAt) return false;
  if (message.method === "item/commandExecution/outputDelta") job.output = retainedOutput(job.output + (delta || ""));
  else if (message.method === "item/completed" && item?.type === "commandExecution") {
    Object.assign(job, { endedAt: Date.now(), status: item.status, exitCode: item.exitCode, output: retainedOutput(String(item.aggregatedOutput || job.output)) });
    recordReceipt(session, { commandId: id, status: job.status, exitCode: job.exitCode });
  } else return false;
  return true;
}
module.exports = { saveCheckpoint, loadCheckpoint, recordReceipt, observeCommand };
