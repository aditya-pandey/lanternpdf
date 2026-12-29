/* Keeps every file of this build on the device. Only the free fonts come when they are needed, and stay then. Nothing else is ever fetched. */
const VERSION = __VERSION__;
const FILES = __FILES__;
const CACHE = `lantern-pdf-${VERSION}`;

const FONT = /^\/assets\/[\w.-]+\.ttf$/;
/** Changed words may need a font again tomorrow, without a connection. So those that were used outlive an update. Their names change with what is in them. */
async function fontsOf(old) {
  const [from, to] = await Promise.all([caches.open(old), caches.open(CACHE)]);
  for (const request of await from.keys()) if (FONT.test(new URL(request.url).pathname)) await to.put(request, await from.match(request));
}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('lantern-pdf-') && k !== CACHE).map((k) => fontsOf(k).catch(() => {}).then(() => caches.delete(k)))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'update') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) {
    event.respondWith(Response.error());
    return;
  }
  // The site for programmers is no part of the app. It comes from the web.
  if (/^\/developers(\/|$)/.test(url.pathname)) return;
  const key = request.mode === 'navigate' ? '/' : url.pathname;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const hit = await cache.match(key);
      if (hit) return hit;
      const answer = await fetch(request);
      if (FONT.test(key) && answer.ok) event.waitUntil(cache.put(key, answer.clone()).catch(() => {}));
      return answer;
    }),
  );
});
