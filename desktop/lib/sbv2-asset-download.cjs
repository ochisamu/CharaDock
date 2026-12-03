// SPDX-License-Identifier: Apache-2.0
const { randomBytes } = require("node:crypto");
const http = require("node:http");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");

const ROUTE = "/api/internal/sbv2-asset";
const ASSET_URL = /^https:\/\/huggingface\.co\/(?:datasets\/hdae\/yomi-dict\/resolve\/[0-9a-f]{40}\/naist-jdic\.jtd\.gz|hdae\/deberta-v2-large-japanese-char-wwm-onnx-int4-rtn-b256\/resolve\/[0-9a-f]{40}\/(?:model\.onnx|vocab\.txt|clean_ranges\.json|meta\.json))$/;

function createSbv2AssetDownload(fetchImpl) {
  const token = randomBytes(32).toString("base64url");
  const authorization = `Bearer ${token}`;
  return {
    token,
    async serve(request, response, url) {
      if (request.method !== "GET" || request.headers.authorization !== authorization || !ASSET_URL.test(url)) {
        response.writeHead(404).end();
        return;
      }
      const abort = new AbortController();
      response.once("close", () => abort.abort());
      try {
        const upstream = await fetchImpl(url, { signal: AbortSignal.any([abort.signal, AbortSignal.timeout(285_000)]) });
        if (!upstream.ok || !upstream.body) {
          await upstream.body?.cancel();
          response.writeHead(upstream.status >= 400 ? upstream.status : 502).end();
          return;
        }
        const headers = { "Cache-Control": "no-store", "Content-Type": "application/octet-stream" };
        const size = upstream.headers.get("content-length");
        const encoding = upstream.headers.get("content-encoding");
        if (size && (!encoding || encoding === "identity")) headers["Content-Length"] = size;
        response.writeHead(200, headers);
        await pipeline(Readable.fromWeb(upstream.body), response);
      } catch {
        if (!response.headersSent && !response.destroyed) response.writeHead(502).end();
      }
    },
  };
}

function createSbv2AssetFetch(origin, token) {
  return async (url, { signal } = {}) => {
    if (!ASSET_URL.test(url)) throw new Error("Unsupported JP-Extra asset URL.");
    const endpoint = new URL(ROUTE, origin);
    endpoint.searchParams.set("url", url);
    // Use a dedicated direct connection to the app's loopback server.
    return new Promise((resolve, reject) => {
      const request = http.get(endpoint, { agent: false, headers: { Authorization: `Bearer ${token}` }, signal }, (response) => {
        resolve(new Response(Readable.toWeb(response), { status: response.statusCode, headers: response.headers }));
      });
      request.once("error", reject);
    });
  };
}

module.exports = { SBV2_ASSET_ROUTE: ROUTE, createSbv2AssetDownload, createSbv2AssetFetch };
