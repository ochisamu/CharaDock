// SPDX-License-Identifier: Apache-2.0
const assert = require("node:assert/strict");
const test = require("node:test");

const { createModelDownloadFetch, normalizeModelDownloadProxy } = require("../lib/model-download-proxy.cjs");

test("accepts system settings or a single proxy address", () => {
  assert.equal(normalizeModelDownloadProxy("  "), "");
  assert.equal(normalizeModelDownloadProxy(" Proxy.Example:8080 "), "http://proxy.example:8080");
  assert.equal(normalizeModelDownloadProxy("https://proxy.example:8443/"), "https://proxy.example:8443");
  assert.equal(normalizeModelDownloadProxy("socks5://[::1]:1080"), "socks5://[::1]:1080");
  for (const invalid of [
    "http://user:password@proxy.example:8080",
    "http://proxy.example/path",
    "http://proxy.example?option=1",
    "proxy.example:0",
    "proxy.example:65536",
    "proxy.example,direct://",
    "https=proxy.example:8080",
    "file://proxy.example",
    null,
  ]) {
    assert.equal(normalizeModelDownloadProxy(invalid), null, String(invalid));
  }
});

test("settings changes affect new requests while an existing download keeps its proxy", async () => {
  let proxy = "";
  const applied = [];
  let finishDownload;
  const download = new Promise((resolve) => { finishDownload = resolve; });
  const fetchModel = createModelDownloadFetch({
    getProxy: () => proxy,
    systemFetch: (url, options) => ({ mode: "system", url, options }),
    createSession: (partition) => {
      assert.match(partition, /^speech-model-download-[0-9a-f]{64}$/);
      let rule;
      return {
        async setProxy(config) {
          assert.equal(config.mode, "fixed_servers");
          rule = config.proxyRules;
          applied.push(rule);
        },
        async fetch(url, options) {
          if (url === "long-download") await download;
          return { mode: rule, url, options };
        },
      };
    },
  });
  const options = { redirect: "follow", signal: AbortSignal.timeout(30_000) };
  assert.deepEqual(await fetchModel("model", options), { mode: "system", url: "model", options });
  proxy = "http://first.proxy:8080";
  const firstDownload = fetchModel("long-download", options);
  assert.equal((await fetchModel("another-model", options)).mode, proxy);
  proxy = "https://second.proxy:8443";
  assert.equal((await fetchModel("model", options)).mode, proxy);
  proxy = "";
  assert.equal((await fetchModel("model", options)).mode, "system");
  finishDownload();
  assert.deepEqual(await firstDownload, { mode: "http://first.proxy:8080", url: "long-download", options });
  assert.deepEqual(applied, ["http://first.proxy:8080", "https://second.proxy:8443"]);
});

test("retries a failed proxy configuration without downloading directly", async () => {
  const failure = new Error("configuration failed");
  let attempts = 0;
  const fetchModel = createModelDownloadFetch({
    getProxy: () => "http://proxy.example:8080",
    systemFetch: () => assert.fail("unexpected system fetch"),
    createSession: () => ({
      async setProxy() { if (++attempts === 1) throw failure; },
      fetch: () => "retried through the proxy",
    }),
  });
  await assert.rejects(fetchModel("model"), (error) => error === failure);
  assert.equal(await fetchModel("model"), "retried through the proxy");
});
