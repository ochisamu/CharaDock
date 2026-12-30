// SPDX-License-Identifier: Apache-2.0
const SHELL_CACHE = "charadock-link-keshin-v31";
const SHELL_ASSETS = ["/", "/remote.css", "/follow.js", "/follow.css", "/audio-envelope.js", "/pcm-speech-player.js", "/live-capture-worklet.js", "/realtime-turn-detection.js", "/speech-endpoint.js", "/mcp-app-host.js", "/drawn-pose-runtime.js", "/remote-authored-avatar.js", "/remote-speech-caption.js", "/remote.js", "/livliv.js", "/livliv-avatar-runtime.js", "/livliv-controls.js", "/livliv-controls-ui.js", "/livliv-controls.css", "/mesh-avatar.js", "/mesh-avatar-runtime.js", "/remote-mesh-avatar.js", "/desktop/keshin-avatar-runtime.js", "/vendor/keshin2d/speech.js", "/manifest.webmanifest", "/app-icon.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((key) => key.startsWith("charadock-link-") && key !== SHELL_CACHE).map((key) => caches.delete(key))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  event.respondWith(fetch(event.request)
    .then((response) => {
      if (response.ok && SHELL_ASSETS.includes(url.pathname)) {
        const copy = response.clone();
        caches.open(SHELL_CACHE).then((cache) => cache.put(event.request, copy));
      }
      return response;
    })
    .catch(async () => {
      const cached = await caches.match(event.request);
      if (cached) return cached;
      if (event.request.mode === "navigate") return caches.match("/");
      return Response.error();
    }));
});

// The OS can resume an existing PWA before its message listener is ready.
// Keep only the opaque destination of an explicit tap, never the payload.
async function rememberTap(tag) {
  const cache = await caches.open("charadock-notification-open");
  await cache.put("/.link-tap", new Response(JSON.stringify({tag, at: Date.now()})));
}

self.addEventListener("notificationclick", (event) => {
  const tag = event.notification.tag || event.notification.data?.tag || "";
  const follow = /^follow-[a-f0-9-]{36}$/.test(tag);
  event.notification.close();
  const saved = follow ? rememberTap(tag).catch(() => {}) : Promise.resolve();
  event.waitUntil(Promise.all([saved, self.clients.matchAll({ type: "window", includeUncontrolled: true })]).then(async ([, clients]) => {
    const existing = clients.find(client => {
      const url = new URL(client.url);
      return url.origin === self.location.origin && url.pathname === "/" && client.frameType !== "nested";
    });
    if (existing) {
      try {
        await existing.focus();
        existing.postMessage({ type: "notification-open", tag });
        return;
      } catch { /* A suspended client may have been discarded. */ }
    }
    await self.clients.openWindow(follow ? "/#" + tag : "/");
  }));
});

self.addEventListener("push", event => {
  const notice = event.data?.json() || {};
  const title = notice.kind === "test" ? (notice.en ? "Link test notification" : "Linkのテスト通知です")
    : notice.kind === "follow" ? (notice.en ? "A result is ready" : "頼んだことに新しい結果があります")
    : notice.kind === "done"
    ? (notice.en ? "Work complete" : "Workが完了しました")
    : notice.kind === "control-done" ? (notice.en ? "Task complete" : "操作が完了しました")
    : (notice.en ? "CharaDock needs your attention" : "CharaDockから確認があります");
  event.waitUntil(self.registration.showNotification(title, { tag: notice.tag || "charadock",
    icon: "/app-icon.png", badge: "/app-icon.png", data: { path: "/", tag: notice.tag || "" } }));
});
