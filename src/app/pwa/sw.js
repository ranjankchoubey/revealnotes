/**
 * RevealNotes service worker. Once the app has been opened online it opens offline too: every file of the build is
 * kept on the device. Each deploy installs a new worker that takes over at once and drops the last deploy's files,
 * and the first version's worker (which kept each file it saw for good) is replaced, with everything it kept.
 * BUILD and FILES are filled in by vite.config.ts when it builds.
 */
const BUILD = "__BUILD__";
const FILES = "__FILES__";
const CACHE = `revealnotes-v2-${BUILD}`;
/** On a slow connection the page opens from the device after this long (it still updates once it arrives). */
const SLOW_MS = 4000;

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // A file that fails to arrive must not stop the update: it is fetched when it is first needed instead.
      await Promise.all(FILES.map((f) => cache.add(new Request(f, { cache: "reload" })).catch(() => {})));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (url.origin !== location.origin || !url.href.startsWith(self.registration.scope)) return;
  // Sharing a file to an app installed from the first version: this version takes no files that way; open it.
  if (req.method === "POST" && url.pathname.endsWith("/share-target")) {
    event.respondWith(Response.redirect(self.registration.scope, 303));
    return;
  }
  if (req.method !== "GET") return;
  // Build files carry a hash of their content in their name, so they never change: the kept copy when there is one.
  if (url.pathname.includes("/assets/")) {
    event.respondWith(caches.match(req).then((kept) => kept || fetchAndKeep(event, req)));
    return;
  }
  // The page and the rest (the player an export embeds, icons): the network first, so a deploy shows at once.
  event.respondWith(networkFirst(event, req));
});

function fetchAndKeep(event, req) {
  return fetch(req).then((res) => {
    if (res.ok && res.type === "basic") {
      const copy = res.clone();
      event.waitUntil(
        caches
          .open(CACHE)
          .then((cache) => cache.put(req, copy))
          .catch(() => {}),
      );
    }
    return res;
  });
}

async function keptCopy(req) {
  const kept = await caches.match(req, { ignoreSearch: req.mode === "navigate" });
  return kept || (req.mode === "navigate" ? caches.match(self.registration.scope) : undefined);
}

async function networkFirst(event, req) {
  const network = fetchAndKeep(event, req);
  event.waitUntil(network.catch(() => {}));
  const slow = new Promise((resolve) => setTimeout(resolve, SLOW_MS, null));
  const answer = await Promise.race([network.catch(() => null), slow]);
  if (answer) return answer;
  // Offline, or slow: the kept copy; with none, wait for the network after all.
  return (await keptCopy(req)) || network;
}
