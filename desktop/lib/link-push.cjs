// SPDX-License-Identifier: Apache-2.0
const fs = require("node:fs");
const webPush = require("web-push");

function subscription(value) {
  try {
    const endpoint = new URL(value.endpoint);
    const provider = /^(?:fcm\.googleapis\.com|(?:[\w-]+\.)*push\.apple\.com|(?:[\w-]+\.)*push\.services\.mozilla\.com|(?:[\w-]+\.)*notify\.windows\.com)$/i;
    if (endpoint.protocol !== "https:" || endpoint.port || endpoint.username || endpoint.password ||
        !provider.test(endpoint.hostname) || endpoint.href.length > 4096) return null;
    const { auth, p256dh } = value.keys;
    if (!/^[\w-]{22}={0,2}$/.test(auth) || !/^[\w-]{87}=?$/.test(p256dh) || Buffer.from(p256dh, "base64url")[0] !== 4) return null;
    return { endpoint: endpoint.href, keys: { auth, p256dh } };
  } catch { return null; }
}

function createLinkPush(keyFile) {
  let keys;
  function identity() {
    if (!keys) {
      try { keys = JSON.parse(fs.readFileSync(keyFile, "utf8")); }
      catch (error) {
        if (error.code !== "ENOENT") throw error;
        const generated = webPush.generateVAPIDKeys();
        fs.writeFileSync(keyFile, JSON.stringify(generated), { flag: "wx", mode: 0o600 });
        keys = generated;
      }
    }
    return keys;
  }
  return {
    publicKey: () => identity().publicKey,
    send: (sub, notice) => webPush.sendNotification(sub, JSON.stringify(notice), {
      TTL: 1800, timeout: 12000, urgency: "high",
      vapidDetails: { subject: "https://github.com/ochisamu", ...identity() },
    }),
  };
}

function noticeTransitions(previous, type, payload) {
  const notices = [];
  if (type === "state") {
    const approval = payload.approval?.id || "";
    if (approval && previous.approval !== approval) notices.push({ kind: "attention", tag: "approval-" + approval });
    previous.approval = approval;
    previous.language = payload.language;
  }
  const runs = (type === "state" ? payload.workHistory : payload)?.runs;
  if (Array.isArray(runs)) {
    for (const run of runs) {
      if (["running", "stopping", "needs-input"].includes(previous.runs?.get(run.id)) && ["completed", "failed", "interrupted"].includes(run.status)) {
        notices.push({ kind: run.status === "completed" ? "done" : "attention", tag: "work-" + run.id });
      }
    }
    previous.runs = new Map(runs.map(run => [run.id, run.status]));
  }
  return notices.map(notice => ({ ...notice, en: previous.language === "en" }));
}
module.exports = { subscription, createLinkPush, noticeTransitions };
