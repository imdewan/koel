/* Koel opens from this copy, so it starts at once and works with no connection. Mail and logins never pass through here. */
const VERSION = "__VERSION__";
const FILES = __FILES__;
const CACHE = `koel-${VERSION}`;

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)));
});
self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith("koel-") && name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});
self.addEventListener("message", (e) => {
  if (e.data === "update") self.skipWaiting();
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  if (e.request.mode === "navigate") {
    if (url.pathname !== "/app") return;
    return e.respondWith(caches.open(CACHE).then((c) => c.match("/app")).then((hit) => hit ?? fetch(e.request)));
  }
  if (!FILES.includes(url.pathname)) return;
  e.respondWith(caches.open(CACHE).then((c) => c.match(url.pathname)).then((hit) => hit ?? fetch(e.request)));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const [page] = await self.clients.matchAll({ type: "window" });
    if (!page) return self.clients.openWindow("/app");
    await page.focus();
    page.postMessage({ open: e.notification.data });
  })());
});
