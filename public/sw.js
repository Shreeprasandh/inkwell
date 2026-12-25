const SHELL_CACHE = "inkwell-shell-v5";
const STATIC_CACHE = "inkwell-static-v5";
const KEEP_CACHES = new Set([SHELL_CACHE, STATIC_CACHE]);

const PRECACHE_ASSETS = [
  "/manifest.webmanifest",
  "/icons/apple-touch-icon.png",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(SHELL_CACHE).then(async (cache) => {
      await cache.addAll(PRECACHE_ASSETS).catch(() => {});
      try {
        const res = await fetch("/", { cache: "reload" });
        if (res.ok && res.type === "basic") {
          await cache.put("/", res.clone());
        }
      } catch {
        // Offline install best-effort
      }
    }),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !KEEP_CACHES.has(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/")) return;
  if (url.searchParams.has("code") || url.searchParams.has("token") || url.searchParams.has("error")) return;
  // Never cache Next.js RSC flight payloads to avoid App Router hydration skew
  if (url.searchParams.has("_rsc") || req.headers.get("RSC") === "1") return;

  // Network-First for document navigations (prevents stale HTML after deploys)
  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(req, { cache: "no-store" });
          const cc = (res.headers.get("cache-control") || "").toLowerCase();
          if (res.ok && res.type === "basic" && !cc.includes("private") && !cc.includes("no-store")) {
            const cache = await caches.open(SHELL_CACHE);
            await cache.put(req, res.clone());
            if (url.pathname === "/") {
              await cache.put("/", res.clone());
            }
          }
          return res;
        } catch {
          return (await caches.match(req)) || (await caches.match("/")) || Response.error();
        }
      })(),
    );
    return;
  }

  // Cache-First for content-hashed immutable Next.js static bundles
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      (async () => {
        const cached = await caches.match(req);
        if (cached) return cached;
        const res = await fetch(req);
        if (res.ok && res.type === "basic") {
          const cache = await caches.open(STATIC_CACHE);
          await cache.put(req, res.clone());
        }
        return res;
      })(),
    );
    return;
  }

  // Stale-While-Revalidate for icons, favicon & web manifest
  if (
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/favicon.ico" ||
    url.pathname === "/manifest.webmanifest"
  ) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(SHELL_CACHE);
        const cached = await cache.match(req);
        const networkPromise = fetch(req)
          .then((res) => {
            if (res.ok && res.type === "basic") {
              cache.put(req, res.clone()).catch(() => {});
            }
            return res;
          })
          .catch(() => undefined);

        if (cached) {
          event.waitUntil(networkPromise);
          return cached;
        }
        return (await networkPromise) || Response.error();
      })(),
    );
  }
});
