/* Amirus Dictator service worker.
   Network first: an online visit always gets the newest files, with no version to bump. The cache is what opens
   the app when there is no connection, or when the connection is too slow to be worth waiting for.
   Every file the app needs to start is listed in SHELL; tests/unit/site.test.js fails if one is missing. */
const CACHE = 'amirus-dictator-v2';
const SHELL = [
  './', 'index.html', 'boot.js', 'app.js', 'app.css', 'page.css', 'privacy.html',
  'core/tokens.css', 'core/text.js', 'core/speech.js', 'core/live.js',
  'fonts/anek-bangla-bengali.woff2', 'fonts/anek-bangla-latin.woff2', 'fonts/anek-bangla-latin-ext.woff2',
  'manifest.webmanifest', 'icons/favicon.svg', 'icons/favicon-32.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'icons/apple-touch-icon.png',
];
const WAIT = 4000;   // how long the network gets before a cached copy is shown instead

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(SHELL.map(url => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  // Other sites on the same github.io address keep their own caches: only this app's old ones are removed.
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith('amirus-dictator-') && key !== CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim()));
});

function fromNetwork(request) {
  return fetch(request).then(response => {
    if (response.ok && response.type === 'basic') {
      const copy = response.clone();
      caches.open(CACHE).then(cache => cache.put(request, copy)).catch(() => {});
    }
    return response;
  });
}

async function fromCache(request) {
  const cache = await caches.open(CACHE);
  // ignoreSearch: the helper's mic window is the same page with ?mini=1.
  return (await cache.match(request, { ignoreSearch: true })) ||
    (request.mode === 'navigate' ? cache.match('index.html') : undefined);
}

async function respond(request, network) {
  const cached = await fromCache(request);
  if (!cached) return network;
  let timer;
  const tooSlow = new Promise(resolve => { timer = setTimeout(() => resolve(cached), WAIT); });
  try { return await Promise.race([network, tooSlow]); }
  catch (err) { return cached; }
  finally { clearTimeout(timer); }
}

self.addEventListener('fetch', event => {
  const request = event.request, url = new URL(request.url);
  // Only this app's own files. The Windows helper on 127.0.0.1 and everything else go straight to the network.
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  // The downloads (helper, Android app, extension) are fetched fresh and never stored.
  if (/\.(?:exe|apk|zip)$/i.test(url.pathname) || request.headers.has('range')) return;
  const network = fromNetwork(request);
  event.waitUntil(network.catch(() => {}));   // lets a slow answer still refresh the cache
  event.respondWith(respond(request, network));
});
