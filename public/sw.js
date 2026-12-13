/* Piano61 offline shell. This file is a template: the build replaces the shell revision and asset list. */
const SHELL = "piano61-shell-dev";
const CONTENT = "piano61-content-v1";
const SHELL_PREFIX = "piano61-shell-";
const SCOPE = new URL(self.registration.scope);
const BASE = SCOPE.pathname;
const shellUrl = (path) => new URL(path, SCOPE).href;

// Relative entries are resolved against the registration scope, so the same worker works at / and at /<repo>/.
const SHELL_PATHS = ["", "index.html", "manifest.webmanifest", "icon-192.png", "icon-512.png", "icon-512-maskable.png" /* build assets */];
const SHELL_URLS = SHELL_PATHS.map(shellUrl);
const SHELL_SET = new Set(SHELL_URLS);
const INDEX_URL = shellUrl("index.html");

/**
 * Registers the event lifetime promise synchronously, then resolves it after the response path and
 * every optional cache write settle. This avoids calling waitUntil from inside respondWith's chain.
 */
function trackWrites(event) {
  let pending = 0;
  let finished = false;
  let resolve;
  const settled = new Promise((done) => {
    resolve = done;
  });
  event.waitUntil(settled);
  const flush = () => {
    if (finished && pending === 0) resolve();
  };
  return {
    add(promise) {
      pending += 1;
      promise.catch(console.warn).finally(() => {
        pending -= 1;
        flush();
      });
    },
    done() {
      finished = true;
      flush();
    },
  };
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((cache) => cache.addAll(SHELL_URLS.map((url) => new Request(url, { cache: "reload" })))),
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
    const writes = trackWrites(event);
    event.respondWith(
      (async () => {
        try {
          // Pages serves HTML with max-age=600, so revalidate: a stale page could ask for chunks a deploy removed.
          const res = await fetch(req, { cache: "no-cache" });
          if (res.ok) writes.add(caches.open(SHELL).then((cache) => cache.put(req, res.clone())));
          return res;
        } catch {
          const cache = await caches.open(SHELL);
          return (await cache.match(req)) || (await cache.match(INDEX_URL)) || Response.error();
        } finally {
          writes.done();
        }
      })(),
    );
    return;
  }

  // Pack manifests name their hash-addressed samples, so they must be fresh when online or a returning player
  // never receives an updated pack; offline they fall back to the cached copy.
  if (path.startsWith("packs/") && path.endsWith("/manifest.json")) {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(req);
          if (res.ok) {
            // Resolve only after the manifest is durable; the next load may be offline.
            const cache = await caches.open(CONTENT);
            await cache.put(req.url, res.clone()).catch(console.warn);
          }
          return res;
        } catch {
          const cache = await caches.open(CONTENT);
          return (await cache.match(req.url, { ignoreVary: true })) || Response.error();
        }
      })(),
    );
    return;
  }

  const content = path.startsWith("packs/") || path.startsWith("models/");
  if (!content && !path.startsWith("assets/") && !SHELL_SET.has(req.url)) return;
  const name = content ? CONTENT : SHELL;
  const writes = trackWrites(event);
  event.respondWith(
    (async () => {
      try {
        // These same-origin files are static even when the server sends Vary: Origin.
        const cache = await caches.open(name);
        const hit = await cache.match(req, { ignoreVary: true });
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) {
          const write = cache.put(req, res.clone()).catch(console.warn);
          // Pack and model bytes must be durable before the loader can call this file loaded.
          if (content) await write;
          else writes.add(write);
        }
        return res;
      } finally {
        writes.done();
      }
    })(),
  );
});
