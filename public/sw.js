/* Piano61 offline shell. This file is a template: the build replaces the shell revision and asset list. */
const SHELL = "piano61-shell-dev";
const CONTENT = "piano61-content-v1";
const SHELL_PREFIX = "piano61-shell-";
const SCOPE = new URL(self.registration.scope);
const BASE = SCOPE.pathname;
const shellUrl = (path) => new URL(path, SCOPE).href;

// Relative entries are resolved against the registration scope, so the same worker works at / and at /<repo>/.
const SHELL_PATHS = ["", "index.html", "manifest.webmanifest", "icon-192.png", "icon-512.png" /* build assets */];
const SHELL_URLS = SHELL_PATHS.map(shellUrl);
const SHELL_SET = new Set(SHELL_URLS);
const INDEX_URL = shellUrl("index.html");

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((cache) => cache.addAll(SHELL_URLS.map((url) => new Request(url, { cache: "reload" }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key.startsWith(SHELL_PREFIX) && key !== SHELL).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(BASE)) return;

  const path = url.pathname.slice(BASE.length);
  if (path.startsWith("api/")) return;

  const html = req.mode === "navigate" || path === "" || path.endsWith(".html") || path === "sw.js";
  if (html) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            event.waitUntil(caches.open(SHELL).then((cache) => cache.put(req, copy)).catch(console.warn));
          }
          return res;
        })
        .catch(async () => {
          const cache = await caches.open(SHELL);
          return (await cache.match(req)) || (await cache.match(INDEX_URL)) || Response.error();
        }),
    );
    return;
  }

  // Pack manifests name their hash-addressed samples, so they must be fresh when online or a returning player
  // never receives an updated pack; offline they fall back to the cached copy.
  if (path.startsWith("packs/") && path.endsWith("/manifest.json")) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            event.waitUntil(caches.open(CONTENT).then((cache) => cache.put(req.url, copy)).catch(console.warn));
          }
          return res;
        })
        .catch(async () => (await caches.open(CONTENT)).match(req.url, { ignoreVary: true }).then((hit) => hit || Response.error())),
    );
    return;
  }

  const content = path.startsWith("packs/") || path.startsWith("models/");
  if (!content && !path.startsWith("assets/") && !SHELL_SET.has(req.url)) return;
  const name = content ? CONTENT : SHELL;
  event.respondWith(
    // These same-origin files are static even when the server sends Vary: Origin.
    caches
      .open(name)
      .then((cache) => cache.match(req, { ignoreVary: true }))
      .then((hit) => {
        if (hit) return hit;
        return fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            event.waitUntil(caches.open(name).then((cache) => cache.put(req, copy)).catch(console.warn));
          }
          return res;
        });
      }),
  );
});
