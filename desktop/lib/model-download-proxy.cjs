// SPDX-License-Identifier: Apache-2.0
const { createHash } = require("node:crypto");

const PROXY_ADDRESS = /^(?:(?:https?|socks5):\/\/)?(?:[a-z0-9._-]+|\[[0-9a-f:.]+\])(?::[0-9]{1,5})?\/?$/i;

function normalizeModelDownloadProxy(input) {
  if (typeof input !== "string") return null;
  const value = input.trim();
  if (!value) return "";
  if (value.length > 300 || !PROXY_ADDRESS.test(value)) return null;
  try {
    const proxy = new URL(value.includes("://") ? value : `http://${value}`);
    if (proxy.port === "0") return null;
    return `${proxy.protocol}//${proxy.host.toLowerCase()}`;
  } catch {
    return null;
  }
}

function createModelDownloadFetch({ getProxy, systemFetch, createSession }) {
  const proxySessions = new Map();
  return async (url, options) => {
    const proxy = getProxy();
    if (!proxy) return systemFetch(url, options);
    if (!proxySessions.has(proxy)) {
      // Leave existing downloads on their original connection when settings change.
      const id = createHash("sha256").update(proxy).digest("hex");
      const network = createSession(`speech-model-download-${id}`);
      const ready = network.setProxy({ mode: "fixed_servers", proxyRules: proxy }).then(() => network);
      proxySessions.set(proxy, ready);
      ready.catch(() => proxySessions.delete(proxy));
    }
    const network = await proxySessions.get(proxy);
    return network.fetch(url, options);
  };
}

module.exports = { createModelDownloadFetch, normalizeModelDownloadProxy };
