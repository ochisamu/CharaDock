// SPDX-License-Identifier: Apache-2.0
const assert = require("node:assert/strict");
const test = require("node:test");
const { MascotStaticServer } = require("../lib/static-server.cjs");
const { SBV2_ASSET_ROUTE, createSbv2AssetDownload, createSbv2AssetFetch } = require("../lib/sbv2-asset-download.cjs");

test("JP-Extra assets use the shared model fetch from an authenticated loopback request", async (t) => {
  const dictionary = "https://huggingface.co/datasets/hdae/yomi-dict/resolve/ab847217c833593c3aec9875b9bfa6ff9789dc29/naist-jdic.jtd.gz";
  const deberta = "https://huggingface.co/hdae/deberta-v2-large-japanese-char-wwm-onnx-int4-rtn-b256/resolve/3c6921bf67ee5f64a285f49df8636c1036b81881/model.onnx";
  const downloads = [];
  const assets = createSbv2AssetDownload(async (url, { signal }) => {
    assert.ok(signal instanceof AbortSignal);
    downloads.push(url);
    if (url === deberta) return new Response(null, { status: 407 });
    return new Response("model bytes", { headers: { "Content-Length": "11" } });
  });
  const server = new MascotStaticServer(".", { serveSbv2Asset: assets.serve });
  await server.start();
  t.after(() => server.stop());
  const endpoint = new URL(SBV2_ASSET_ROUTE, server.origin());
  endpoint.searchParams.set("url", dictionary);
  assert.equal((await fetch(endpoint)).status, 404);
  endpoint.searchParams.set("url", "http://127.0.0.1/internal");
  assert.equal((await fetch(endpoint, { headers: { Authorization: `Bearer ${assets.token}` } })).status, 404);
  assert.deepEqual(downloads, []);

  const fetchAsset = createSbv2AssetFetch(server.origin(), assets.token);
  const result = await fetchAsset(dictionary);
  assert.equal(result.headers.get("content-length"), "11");
  assert.equal(await result.text(), "model bytes");
  assert.equal((await fetchAsset(deberta)).status, 407);
  assert.deepEqual(downloads, [dictionary, deberta]);
});
