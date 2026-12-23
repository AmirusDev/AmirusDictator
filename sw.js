/* Amirus Dictator service worker.
   The server comes first: an online visit always gets the newest files, with no version to bump. A copy of the app
   is kept for when there is no connection, or when the connection is too slow to be worth waiting for.

   A page must never run with scripts from another release, nor wait for ever for scripts that do not come. So the
   server is asked for a page and all scripts and styles together, and either all of these are used or none: then the
   page and what belongs to it come from the copy, which is only ever replaced as a whole.
   Every file the app needs to start is listed in SHELL; tests/unit/site.test.js fails if one is missing. */
const CACHE = 'amirus-dictator-v2';
const SHELL = [
  './', 'index.html', 'boot.js', 'app.js', 'app.css', 'page.css', 'privacy.html',
  'core/tokens.css', 'core/text.js', 'core/speech.js', 'core/live.js',
  'fonts/anek-bangla-bengali.woff2', 'fonts/anek-bangla-latin.woff2', 'fonts/anek-bangla-latin-ext.woff2',
  'manifest.webmanifest', 'icons/favicon.svg', 'icons/favicon-32.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'icons/apple-touch-icon.png',
];
const PARTS = SHELL.filter(name => /\.(?:js|css)$/.test(name));   // what has to be of the same release as the page
const HOME = self.registration.scope;
const WAIT = 4000;    // how long the server gets to deliver a page and its parts before the stored ones are used
const LIMIT = 120000; // how long a request may take (all files together are about 300 KB)
const QUIET = 2000;   // the copy is renewed once a page from the server has loaded and nothing was asked for this long

/* A request that makes the browser ask the server, even about a file it still has. That costs little for a file that
   has not changed. GitHub Pages lets browsers use a file for ten minutes without asking, and these count for each
   file from the moment GitHub's own servers got it: right after a release the page could be the new one and a script
   still the old one, or the other way round. */
const anew = (url, how) => new Request(url, { cache: 'no-cache', ...how });

/* A request that never gets an answer has to be dropped at some time. Until then the browser lets every later request
   for the same file wait for it, and the app opens late and from the copy only. */
function limited() {
  const stop = new AbortController();
  setTimeout(() => stop.abort(), LIMIT);
  return { signal: stop.signal };
}

/* The scripts and styles a page names. */
async function partsOf(answer) {
  const html = await answer.clone().text();
  return (html.match(/\b(?:src|href)="[^":]+\.(?:js|css)"/g) || []).map(found => found.split('"')[1]);
}

/* Fetches every file again and puts them in place of the copy in one step. If a single file cannot be had, the copy
   stays as it was. */
async function renew() {
  // So it does if the server has the page of another release, with a script or style that is not in SHELL. Without
  // that the copy would be useless. The service worker of that release is on its way, and will take care of it.
  const parts = await partsOf(await fetch(anew('index.html', limited())));
  if (!parts.every(name => SHELL.includes(name))) throw new Error('the page is of another release');
  const cache = await caches.open(CACHE);
  await cache.addAll(SHELL.map(url => anew(url, limited())));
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

/* The files that belong to each open page, by their address: the parts that the server sent with it, or the copy it
   was opened from. A browser that does not say which page is asking for a file (Safari does not always) goes by the
   page opened last. */
const pages = new Map();
let latest = new Map();
function opened(event, files) {
  latest = files;
  const id = event.resultingClientId;
  if (!id) return;
  pages.set(id, files);
  if (pages.size > 10) pages.delete(pages.keys().next().value);   // it has long loaded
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
  const answer = fetch(request, limited()).then(whole);
  const done = () => { loading--; settle(); };
  answer.then(done, done);
  return answer;
}

/* The page the server sends, with its parts, once all of them are here. Fails if one of them cannot be had. */
async function fresh(server) {
  // Those of this release are asked for at the same time as the page. That of a later one can have others.
  const asked = new Map(PARTS.map(name => [name, ask(anew(name))]));
  const answer = await server;
  if (answer.status >= 500) throw new Error(`the page: ${answer.status}`);
  if (!answer.ok) return { answer, files: new Map() };   // the address leads to another one, or to nothing
  const files = await Promise.all((await partsOf(answer)).map(async name => {
    const part = await (asked.get(name) || ask(anew(name)));
    if (!part.ok) throw new Error(`${name}: ${part.status}`);
    return [new URL(name, HOME).pathname, part];
  }));
  return { answer, files: new Map(files) };
}

/* The stored page, with every other file as it is in the copy at this moment, all read in one step: the copy may be
   replaced while the page loads. */
async function kept(request) {
  const all = await (await caches.open(CACHE)).matchAll();
  const files = new Map(all.map(answer => [new URL(answer.url).pathname, answer]));
  return { answer: files.get(new URL(request.url).pathname).clone(), files };
}

async function page(event) {
  const request = event.request;
  const server = ask(anew(request.url, { redirect: request.redirect }));
  // Whenever the server delivers a page, even too late to be shown, the copy is renewed for the next visit.
  event.waitUntil(server.then(answer => answer.ok && renewSoon(), () => {}));
  const stored = await copy(request);
  if (stored) {
    let limit, use;
    const tooSlow = new Promise(resolve => { limit = setTimeout(resolve, WAIT); });
    try { use = await Promise.race([fresh(server), tooSlow]); } catch (err) { /* no connection, or an error */ }
    clearTimeout(limit);
    // Read again, now with its parts: the copy may have been renewed while the server was given its time.
    if (!use) try { use = await kept(request); } catch (err) { use = { answer: stored, files: new Map() }; }
    opened(event, use.files);
    return use.answer;
  }
  // A page the copy does not hold is waited for, as long as a request may take.
  let answer;
  try { answer = await server; } catch (err) {
    // No connection, and not an address the copy knows: the app itself is the most useful answer.
    if (await copy(HOME)) return Response.redirect(HOME);
    throw err;
  }
  opened(event, new Map());
  return answer;
}

async function file(event) {
  const request = event.request, path = new URL(request.url).pathname;
  settle();   // a page is loading: not the moment to renew the copy
  const mine = (pages.get(event.clientId) || latest).get(path);
  if (mine) try { return await whole(mine.clone()); } catch (err) { /* the browser's storage is failing */ }
  // Fonts and pictures go with any release: there the browser may use what it has.
  const server = ask(/\.(?:js|css)$/.test(path) ? anew(request.url, { redirect: request.redirect }) : request);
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
