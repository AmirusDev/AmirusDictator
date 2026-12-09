'use strict';
// A stand-in for the Windows helper (helper/Program.cs): the same little HTTP protocol on the same local port,
// recording what the page sends instead of typing it into other apps.
//
//   GET  /events[?mini=1]   a stream of "data: hello", then "data: toggle" / "data: lang" when a hotkey is pressed
//   POST /type              text to type into the app that has the cursor
//   POST /state[?mini=1]    "on", "off" or "error"

const http = require('node:http');

const PORT = 48219;   // fixed: the page only ever talks to this one (see HELPER in app.js and the page's policy)

/* Resolves with the helper, or with null when the port is taken (the real helper is running on this computer). */
function startFakeHelper() {
  const requests = [];   // {method, path, body, origin}
  const streams = new Set();
  const server = http.createServer((req, res) => {
    const cors = {
      'Access-Control-Allow-Origin': req.headers.origin || '*',
      'Vary': 'Origin',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Private-Network': 'true',
    };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors).end(); return; }
    if (req.method === 'GET' && req.url.startsWith('/events')) {
      requests.push({ method: 'GET', path: req.url, body: '', origin: req.headers.origin });
      res.writeHead(200, { ...cors, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive' });
      res.write('data: hello\n\n');
      streams.add(res);
      req.on('close', () => streams.delete(res));
      return;
    }
    let body = '';
    req.setEncoding('utf8');
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      requests.push({ method: req.method, path: req.url, body, origin: req.headers.origin });
      res.writeHead(204, cors).end();
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', err => (err.code === 'EADDRINUSE' ? resolve(null) : reject(err)));
    server.listen(PORT, '127.0.0.1', () => resolve({
      requests,
      /* What the page posted to a path, in order: sent('/type') -> ['আমি ', 'ভাত …'] */
      sent(path) { return requests.filter(r => r.method === 'POST' && r.path === path).map(r => r.body); },
      /* A hotkey was pressed: 'toggle' (the mic) or 'lang'. */
      press(key) { for (const stream of streams) stream.write(`data: ${key}\n\n`); },
      get listeners() { return streams.size; },
      forget() { requests.length = 0; },
      close() {
        server.closeAllConnections();
        return new Promise(done => server.close(done));
      },
    }));
  });
}

module.exports = { startFakeHelper, PORT };
