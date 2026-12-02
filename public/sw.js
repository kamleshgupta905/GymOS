/* GymOS: only public fallback documents are cached. Authenticated HTML/API
   responses always use the network and are never persisted by this worker. */
const CACHE = "gymos-public-v2";
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.add("/offline.html")));
  self.skipWaiting();
});
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    let legacy = false;
    for (const key of await caches.keys()) {
      if (/^(fitness360-|gymos-)/.test(key) && key !== CACHE) {
        legacy = true;
        await caches.delete(key);
      }
    }
    await self.clients.claim();
    // Notify clients after migration. Never await navigation during activation.
    if (legacy) for (const client of await self.clients.matchAll({ type: "window" })) {
      if (new URL(client.url).origin === self.location.origin) client.postMessage({ type: "GYMOS_CACHE_MIGRATED" });
    }
  })());
});
self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(fetch(event.request).catch(() => caches.match("/offline.html")));
});

self.addEventListener("push", (event) => {
  let data = {}; try { data = event.data.json(); } catch { /* generic fallback */ }
  event.waitUntil(self.registration.showNotification("GymOS Member", { body: "You have a new gym update.", icon: "/icon-192x192.png", data: { url: "/member" } }));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow("/member"));
});
