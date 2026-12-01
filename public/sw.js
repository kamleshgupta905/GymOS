/* GymOS: only public fallback documents are cached. Authenticated HTML/API
   responses always use the network and are never persisted by this worker. */
const CACHE = "gymos-public-v2";
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.add("/offline.html")));
  self.skipWaiting();
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((key) => /^(fitness360-|gymos-)/.test(key) && key !== CACHE)
      .map((key) => caches.delete(key)),
  )));
  self.clients.claim();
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
