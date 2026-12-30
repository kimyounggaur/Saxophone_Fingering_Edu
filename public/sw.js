const CACHE_VERSION = "saxhands-v4-20261230";
const APP_ROOT = new URL("./", self.registration.scope);
const appUrl = (path = "") => new URL(path, APP_ROOT).toString();
const SHELL = [appUrl(), appUrl("manifest.webmanifest"), appUrl("offline.html"), appUrl("icon-192.png")];
const HASHED_ASSET_PATTERN = /^\/(?:assets|_next\/static)\//;

function isBypassedPath(pathname) {
  return pathname.startsWith("/api/") || pathname === "/_vinext/image";
}

function normalizeAssetUrl(raw) {
  if (!raw || raw.startsWith("#")) return null;
  if (/^(?:data|mailto|tel|javascript|blob):/i.test(raw)) return null;
  try {
    const url = new URL(raw, APP_ROOT);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.origin !== APP_ROOT.origin) return null;
    if (isBypassedPath(url.pathname)) return null;
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

async function precacheAppShell() {
  const cache = await caches.open(CACHE_VERSION);
  await cache.addAll(SHELL);

  const pageResponse = await fetch(appUrl(), { cache: "reload" });
  if (!pageResponse.ok) return;
  await cache.put(appUrl(), pageResponse.clone());
  const html = await pageResponse.text();
  const discovered = [...html.matchAll(/(?:src|href)=["']([^"']+)["']/g)]
    .map((match) => normalizeAssetUrl(match[1]))
    .filter((url) => url !== null);
  await Promise.all(
    [...new Set(discovered)].map(async (url) => {
      try {
        const response = await fetch(url, { cache: "reload" });
        if (response.ok) await cache.put(url, response);
      } catch {
        // An optional metadata asset must not fail the core shell install.
      }
    }),
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(precacheAppShell());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || isBypassedPath(url.pathname)) return;

  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(async () => (await caches.match(event.request)) || (await caches.match(appUrl())) || (await caches.match(appUrl("offline.html")))),
    );
    return;
  }

  if (HASHED_ASSET_PATTERN.test(url.pathname)) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(event.request, copy));
          }
          return response;
        });
      }),
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cached) => {
      const networkFetch = fetch(event.request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(() => cached || Response.error());
      if (cached) {
        event.waitUntil(networkFetch);
        return cached;
      }
      return networkFetch;
    }),
  );
});
