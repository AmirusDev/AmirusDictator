/* Amirus Dictator service worker.
   The server comes first: an online visit always gets the newest files, with no version to bump. A copy of the app
   is kept for when there is no connection, or when the connection is too slow to be worth waiting for.

   A page must never run with scripts from another release. So the copy is only ever replaced as a whole, and a page
   that was opened from the copy gets its scripts and styles from the copy as well.
   Every file the app needs to start is listed in SHELL; tests/unit/site.test.js fails if one is missing. */
const CACHE = 'amirus-dictator-v2';
const SHELL = [
  './', 'index.html', 'boot.js', 'app.js', 'app.css', 'page.css', 'privacy.html',
  'core/tokens.css', 'core/text.js', 'core/speech.js', 'core/live.js',
  'fonts/anek-bangla-bengali.woff2', 'fonts/anek-bangla-latin.woff2', 'fonts/anek-bangla-latin-ext.woff2',
  'manifest.webmanifest', 'icons/favicon.svg', 'icons/favicon-32.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'icons/apple-touch-icon.png',
];
const HOME = self.registration.scope;
const WAIT = 4000;    // how long the server gets to answer with a page before the stored one is shown instead
const QUIET = 2000;   // the copy is renewed once a page from the server has loaded and nothing was asked for this long

/* A request that makes the browser ask the server, even about a file it still has. That costs little for a file that
   has not changed. GitHub Pages lets browsers use a file for ten minutes without asking, and these count for each
   file from the moment GitHub's own servers got it: right after a release the page could be the new one and a script
   still the old one, or the other way round. */
const anew = (url, redirect) => new Request(url, { cache: 'no-cache', redirect });

/* Fetches every file again and puts them in place of the copy in one step. If a single file cannot be had, the copy
   stays as it was. */
function renew() {
  return caches.open(CACHE).then(cache => cache.addAll(SHELL.map(url => anew(url))));
}

self.addEventListener('install', event => {
  event.waitUntil(renew().then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  // Other sites on the same github.io address keep their own caches: only this app's old ones are removed.
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith('amirus-dictator-') && key !== CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim()));
});

/* The stored copy of a file, passed through `use` if there is one. Whatever follows a "?" in the address is ignored:
   the helper's mic window is the page with ?mini=1, and links from other sites often add a tag of their own. */
async function copy(request, use) {
  try {
    const cache = await caches.open(CACHE);
    const stored = await cache.match(request, { ignoreSearch: true, ignoreVary: true });
    return stored && use ? await use(stored) : stored;
  } catch (err) {
    return undefined;   // the browser's storage is failing: the server can still answer
  }
}

/* The complete file: half a page or half a script, from a connection that broke off, is worse than the stored one.
   It is marked so that the browser asks for it anew with every page. A script that a tab still has in its memory
   would otherwise go into the next page without this worker being asked. */
async function whole(answer) {
  if (answer.status !== 200) return answer;
  const headers = { 'Cache-Control': 'no-cache' }, type = answer.headers.get('Content-Type');
  if (type) headers['Content-Type'] = type;
  return new Response(await answer.arrayBuffer(), { headers });
}

/* Where each open page came from, the copy or the server, so that its scripts come from the same place. A browser
   that does not say which page is asking for a file (Safari does not always) goes by the page opened last. */
const pages = new Map();
let latest = 'server';
function opened(event, source) {
  latest = source;
  const id = event.resultingClientId;
  if (!id) return;
  pages.set(id, source);
  if (pages.size > 50) pages.delete(pages.keys().next().value);
}

/* Renewing the copy waits until the page that reached the server has finished loading, and any other page that is on
   its way. The pages' own requests come first, and by then the browser holds most files and only has to ask the
   server whether they have changed. */
let loading = 0, due = null, begin = null, timer = 0;
function settle() {
  clearTimeout(timer);
  if (begin && !loading) timer = setTimeout(() => { const go = begin; due = begin = null; go(); }, QUIET);
}
function renewSoon() {
  if (!due) due = new Promise(resolve => { begin = resolve; }).then(renew).catch(() => {});
  settle();
  return due;
}
/* Asks the server. Until the file is here as a whole, it counts as still loading. */
function ask(request) {
  loading++;
  clearTimeout(timer);
  const answer = fetch(request).then(whole);
  const done = () => { loading--; settle(); };
  answer.then(done, done);
  return answer;
}

async function page(event) {
  const request = event.request;
  const server = ask(anew(request.url, request.redirect));
  // Whenever the server delivers a page, even too late to be shown, the copy is renewed for the next visit.
  event.waitUntil(server.then(answer => answer.ok && renewSoon(), () => {}));
  const stored = await copy(request);
  let answer;
  if (stored) {
    let limit;
    const tooSlow = new Promise(resolve => { limit = setTimeout(resolve, WAIT); });
    try { answer = await Promise.race([server, tooSlow]); } catch (err) { /* no connection */ }
    clearTimeout(limit);
    if (!answer || answer.status >= 500) {
      opened(event, 'copy');
      // Read again: the copy may have been renewed while the server was given its time, and so are the scripts in it.
      return (await copy(request)) || stored;
    }
  } else {
    // A page the copy does not hold is waited for, however long it takes.
    try { answer = await server; } catch (err) {
      // No connection, and not an address the copy knows: the app itself is the most useful answer.
      if (await copy(HOME)) return Response.redirect(HOME);
      throw err;
    }
  }
  opened(event, 'server');
  return answer;
}

async function file(event) {
  const request = event.request;
  settle();   // a page is loading: not the moment to renew the copy
  if (((event.clientId && pages.get(event.clientId)) || latest) === 'copy') {
    const stored = await copy(request, whole);
    if (stored) return stored;
  }
  // Fonts and pictures go with any release: there the browser may use what it has.
  const server = ask(/\.(?:js|css)$/.test(new URL(request.url).pathname) ? anew(request.url, request.redirect) : request);
  let answer;
  try { answer = await server; } catch (err) { /* no connection, or it broke off in the middle of the file */ }
  if (answer && answer.status < 500) return answer;
  // The server cannot deliver the file. The copy may belong to another release than the page, but it beats nothing.
  return (await copy(request, whole)) || answer || server;
}

self.addEventListener('fetch', event => {
  const request = event.request, url = new URL(request.url);
  // Only this app's own files. The Windows helper on 127.0.0.1 and everything else go straight to the network.
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  // The downloads (helper, Android app, extension) are fetched fresh and never stored.
  if (/\.(?:exe|apk|zip)$/i.test(url.pathname) || request.headers.has('range')) return;
  event.respondWith(request.mode === 'navigate' ? page(event) : file(event));
});
