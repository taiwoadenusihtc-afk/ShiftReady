/* ShiftReady service worker: caches the app shell so the phone opens offline.
   API calls are never cached; the app queues checks itself while offline. */
const VERSION = "shiftready-v2.2.0";
const SHELL = ["./", "index.html", "styles.css", "fonts.css", "core.js", "api-http.js", "camera.js", "i18n.js", "app.js",
  "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png",
  "fonts/outfit-latin-500-normal.woff2", "fonts/outfit-latin-600-normal.woff2", "fonts/outfit-latin-700-normal.woff2",
  "fonts/dm-sans-latin-400-normal.woff2", "fonts/dm-sans-latin-500-normal.woff2", "fonts/dm-sans-latin-600-normal.woff2"];
const HEAVY = ["face-api.js", "models.js"];   // cached on first use

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => Promise.all(SHELL.map((u) => c.add(u).catch(() => null)))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.includes("/api/")) return;
  const heavy = HEAVY.some((h) => u.pathname.endsWith("/" + h));
  if (heavy) {   // cache first: large and versioned with the release
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((r) => { if (r.ok) { const cp = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, cp)); } return r; })));
    return;
  }
  // network first so updates arrive at once; fall back to the cached shell offline
  e.respondWith(fetch(e.request).then((r) => { if (r.ok) { const cp = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, cp)); } return r; })
    .catch(() => caches.match(e.request).then((hit) => hit || (e.request.mode === "navigate" ? caches.match("index.html") : Response.error()))));
});
