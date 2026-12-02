// Browser regression for migration from the legacy production service worker.
const http = require("http");
const fs = require("fs");
const { chromium, expect } = require("@playwright/test");
let version = 1,
  hits = 0;
const old =
  '/* Minimal PWA service worker \u2014 cache shell only */\nconst CACHE = "fitness360-shell-v1";\nconst SHELL = ["/dashboard", "/manifest.webmanifest"];\n\nself.addEventListener("install", (event) => {\n  event.waitUntil(\n    caches.open(CACHE).then((cache) => cache.addAll(SHELL).catch(() => undefined)),\n  );\n  self.skipWaiting();\n});\n\nself.addEventListener("activate", (event) => {\n  event.waitUntil(\n    caches.keys().then((keys) =>\n      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))),\n    ),\n  );\n  self.clients.claim();\n});\n\nself.addEventListener("fetch", (event) => {\n  if (event.request.method !== "GET") return;\n  const url = new URL(event.request.url);\n  if (url.pathname.startsWith("/api/")) return;\n\n  event.respondWith(\n    caches.match(event.request).then((cached) => cached ?? fetch(event.request)),\n  );\n});\n';
const server = http.createServer((q, r) => {
  r.setHeader("Cache-Control", "no-store");
  if (q.url === "/sw.js") {
    r.setHeader("Content-Type", "application/javascript");
    return r.end(
      version === 1
        ? old
        : fs.readFileSync(require("path").join(__dirname, "../public/sw.js")),
    );
  }
  if (q.url === "/offline.html") return r.end("offline");
  if (q.url.startsWith("/dashboard")) hits++;
  r.setHeader("Content-Type", "text/html");
  r.end(
    `<html><head><title>v${version}</title></head><body>version ${version}<script>navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'});navigator.serviceWorker.addEventListener('controllerchange',()=>location.reload())</script></body></html>`,
  );
});
(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const b = await chromium.launch({
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : {}),
    args: ["--no-sandbox"],
  });
  const p = await b.newPage();
  await p.goto(`http://127.0.0.1:${server.address().port}/dashboard`, {
    waitUntil: "domcontentloaded",
  });
  await p.waitForFunction(() => !!navigator.serviceWorker.controller, null, {
    timeout: 10000,
  });
  await p.waitForTimeout(500);
  await expect
    .poll(() => p.evaluate(() => !!navigator.serviceWorker.controller))
    .toBe(true);
  await expect
    .poll(() => p.evaluate(() => caches.has("fitness360-shell-v1")))
    .toBe(true);
  version = 2;
  await p
    .evaluate(async () => {
      void (await navigator.serviceWorker.getRegistration()).update();
    })
    .catch((e) => {
      if (!e.message.includes("Execution context was destroyed")) throw e;
    });
  await p.waitForTimeout(2000);
  await expect
    .poll(() => p.title().catch(() => ""), { timeout: 20000 })
    .toBe("v2");
  expect(await p.evaluate(() => caches.has("fitness360-shell-v1"))).toBe(false);
  const before = hits;
  await p.reload();
  expect(hits).toBeGreaterThan(before);
  const after = hits;
  await p.evaluate(async () => {
    await (await navigator.serviceWorker.getRegistration()).update();
  });
  await p.waitForTimeout(500);
  expect(hits).toBe(after);
  console.log(
    "PASS legacy cached HTML migration, network navigation, no repeated update reload",
  );
  await b.close();
  server.close();
})().catch((e) => {
  console.error(e);
  server.close();
  process.exit(1);
});
