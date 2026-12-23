#!/usr/bin/env node
'use strict';
// Zero-dependency static server for local development and the end-to-end tests.
//   node scripts/serve.js [port] [root]
// The default port (5173) is one of the origins the Windows helper accepts, so helper features work locally.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.xml': 'application/xml; charset=utf-8',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
  '.zip': 'application/zip', '.apk': 'application/vnd.android.package-archive', '.exe': 'application/octet-stream',
};

const PREFIX = '/AmirusDictator';

/* Serves `root` (the repository by default) and resolves with {server, port, url}. Port 0 picks a free one.
   The last two are for tests. before(req, res, pathname) may hold a request back (by returning a promise) or answer
   it itself (by returning true). caching: how long browsers may keep a file; here they keep nothing, so that a
   change shows at once, and GitHub Pages says 'max-age=600'. */
function startServer({ port = 5173, root = path.resolve(__dirname, '..'), host = '127.0.0.1', before, caching = 'no-store' } = {}) {
  const base = path.resolve(root);
  const server = http.createServer(async (req, res) => {
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname); }
    catch { res.writeHead(400).end('Bad request'); return; }
    // The site lives at /AmirusDictator/ on GitHub Pages; accept that prefix here too so absolute links work.
    if (pathname === PREFIX || pathname.startsWith(PREFIX + '/')) pathname = pathname.slice(PREFIX.length) || '/';
    if (before && await before(req, res, pathname)) return;
    let file = path.normalize(path.join(base, pathname));
    if (file !== base && !file.startsWith(base + path.sep)) { res.writeHead(403).end('Forbidden'); return; }
    let stat;
    try {
      stat = fs.statSync(file);
      if (stat.isDirectory()) { file = path.join(file, 'index.html'); stat = fs.statSync(file); }
    } catch {
      // GitHub Pages answers unknown paths with 404.html; do the same so that page can be checked locally.
      const missing = path.join(base, '404.html');
      const body = fs.existsSync(missing) ? fs.readFileSync(missing) : Buffer.from('Not found');
      res.writeHead(404, { 'Content-Type': fs.existsSync(missing) ? TYPES['.html'] : TYPES['.txt'], 'Content-Length': body.length });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': caching,
    });
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(port, host, () => ok({ server, port: server.address().port, url: `http://${host}:${server.address().port}/` }));
  });
}

module.exports = { startServer };

if (require.main === module) {
  const port = Number(process.argv[2]) || 5173;
  const root = process.argv[3] ? path.resolve(process.argv[3]) : undefined;
  startServer({ port, root }).then(
    ({ url }) => console.log(`Amirus Dictator is served at ${url}  (Ctrl+C to stop)`),
    err => { console.error(err.message); process.exit(1); });
}
