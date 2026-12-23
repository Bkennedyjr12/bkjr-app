// Offline shell. Only this site's own files are kept; nothing from anyone's computer ever passes through here.
// VERSION and FILES are written by scripts/stamp.mjs.
const VERSION = "85eff9deda4d";
const FILES = ["/app/app.css","/app/app.js","/app/bridge.js","/app/demo.js","/app/","/app/qr.js","/app/terminal.js","/apple-touch-icon.png","/base.css","/icon-192.png","/icon-512.png","/","/install.js","/landing.css","/landing.js","/manifest.webmanifest","/release.json","/vendor/addon-fit.js","/vendor/archivo.woff2","/vendor/jsqr.js","/vendor/plex-mono-400.woff2","/vendor/plex-mono-600.woff2","/vendor/xterm.css","/vendor/xterm.js"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open("bkjr-" + VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith("bkjr-") && n !== "bkjr-" + VERSION).map((n) => caches.delete(n)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  const page = e.request.mode === "navigate";
  if (!page && !FILES.includes(u.pathname)) return;
  const kept = () => caches.match(page ? (u.pathname.startsWith("/app") ? "/app/" : "/") : u.pathname);
  // Fresh when online, kept copy when not. "no-cache" rechecks each file, so a page never runs with an older script.
  e.respondWith(fetch(e.request, { cache: "no-cache" }).then((r) => (r.ok || !page ? r : kept().then((k) => k || r)), () => kept().then((k) => k || Response.error())));
});
