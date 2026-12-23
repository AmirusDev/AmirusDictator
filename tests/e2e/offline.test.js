'use strict';
// The installed app has to open with no connection: the service worker keeps a copy of everything it needs.
// It also has to keep a page and its scripts together when the server is slow, failing, or has just been updated.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const { startApp, openApp, watch, speech, ENGINE } = require('./helpers/app.js');
const { becomes, holds, pause } = require('./helpers/wait.js');

const skip = ENGINE !== 'chromium' && 'going offline is only emulated reliably in Chromium; the service worker itself is the same code everywhere';
const ROOT = path.join(__dirname, '../..');
const SHELL = [.../const SHELL = \[([\s\S]*?)\];/.exec(fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8'))[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
const STORED = SHELL.map(name => '/AmirusDictator/' + (name === './' ? '' : name)).sort();

/* Serves the app on a server the test controls: it can hold an answer back, or answer with an error.
   Every answer carries a serial number, which shows when a stored copy was fetched. */
async function startSite({ root, caching } = {}) {
  const held = new Map(), releases = [];
  let failing = () => 0, age = null, served = 0;
  const site = await startApp({
    root,
    caching,
    async before(req, res, pathname) {
      res.setHeader('X-Served', String(++served));
      const hold = held.get(pathname + new URL(req.url, 'http://x').search);
      if (hold) { hold.waiting++; await hold.over; }
      if (age) res.setHeader('Age', String(age(pathname)));
      const status = failing(pathname);
      if (!status) return false;
      if (status === 'half' || status === 'stall') {
        const name = pathname === '/' ? 'index.html' : pathname, body = fs.readFileSync(path.join(root || ROOT, name));
        res.writeHead(200, { 'Content-Type': (name.endsWith('.js') ? 'text/javascript' : 'text/html') + '; charset=utf-8', 'Content-Length': body.length });
        res.write(body.subarray(0, body.length / 2));
        if (status === 'half') setTimeout(() => res.destroy(), 50);
        return true;
      }
      if (status === 301) res.setHeader('Location', '/AmirusDictator/privacy.html');
      res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(`<!doctype html><title>${status}</title><h1>Server error ${status}</h1>`);
      return true;
    },
  });
  const close = site.close;
  return Object.assign(site, {
    served: () => served,
    /* Requests for this address (such as '/' or '/?mini=1') wait until the function this returns is called.
       Its waiting() says how many have come so far. */
    hold(address) {
      let release;
      const hold = { waiting: 0, over: new Promise(done => { release = done; }) };
      held.set(address, hold);
      releases.push(release);
      return Object.assign(() => { held.delete(address); release(); }, { waiting: () => hold.waiting });
    },
    /* Answers new requests again. Those that are being held stay without an answer until the end of the test. */
    answerNew() { held.clear(); },
    /* answer(pathname) gives 0 to serve the file, or the status to send in its place (301 leads to the privacy page),
       'half' for a connection that breaks off in the middle of the file, or 'stall' for one over which nothing more
       comes from there on. */
    fail(answer) { failing = answer || (() => 0); },
    /* seconds(pathname) says how old the server's own copy of a file is. The browser counts that from the time it
       may keep the file. */
    age(seconds) { age = seconds; },
    async close() {
      for (const release of releases) release();   // nothing may be left waiting
      await close();
    },
  });
}

/* A copy of the site that a test may change. worker: a change to make to sw.js first. caching: see scripts/serve.js. */
async function ownSite(t, { worker, caching } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'amirus-site-'));
  for (const file of [...SHELL.filter(name => name !== './'), 'sw.js', '404.html']) {
    fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, file), path.join(folder, file));
  }
  const edit = (file, change) => {
    const before = fs.readFileSync(path.join(folder, file), 'utf8'), after = change(before);
    assert.notEqual(after, before, `the change to ${file} changes something`);
    fs.writeFileSync(path.join(folder, file), after);
  };
  if (worker) edit('sw.js', worker);
  const site = await startSite({ root: folder, caching });
  t.after(async () => { await site.close(); fs.rmSync(folder, { recursive: true, force: true }); });
  const add = (file, text) => fs.writeFileSync(path.join(folder, file), text);
  return Object.assign(site, { edit, add });
}

/* The next release: the page gets a new element and app.js fills it in, so neither works with the other's old half. */
function publish(site) {
  site.edit('index.html', html => html.replace('<h2 id="settingsTitle">Settings</h2>', '<h2 id="settingsTitle">Settings, updated</h2><span id="added" hidden></span>'));
  site.edit('app.js', js => "window.release = 'B';\ndocument.getElementById('added').textContent = 'release B';\n" + js);
}

/* Which release the page on the screen is of, and which its script is of ("none" if app.js has not run to its end). */
const running = page => page.evaluate(() => `page ${document.getElementById('added') ? 'B' : 'A'}, script ${document.getElementById('version').textContent ? window.release || 'A' : 'none'}`);

let app;
test.before(async () => { app = await startSite(); });
test.after(async () => { await app.close(); });

/* Opens the app and waits until the service worker has stored its copy and taken over the page. */
async function visit(t, site = app) {
  const opened = await openApp(site);
  t.after(() => opened.context.close());
  const { page } = opened;
  await page.evaluate(() => navigator.serviceWorker.ready);
  await becomes(() => stored(page), STORED, 'the copy holds the app, and nothing else');
  await holds(() => page.evaluate(() => !!navigator.serviceWorker.controller), 'the service worker has taken over the page');
  return opened;
}

const stored = page => page.evaluate(async () => {
  const names = await caches.keys();
  if (names.length !== 1) return names;
  return (await (await caches.open(names[0])).keys()).map(request => new URL(request.url)).map(url => url.pathname + url.search).sort();
});
/* Waits until the copy has been fetched anew after the moment `mark` (a value of site.served()) was taken. */
const renewed = (page, mark) => holds(async () => await page.evaluate(async () =>
  Number((await (await caches.open('amirus-dictator-v2')).match('privacy.html')).headers.get('x-served'))) > mark, 'the copy was renewed');
const status = page => () => page.locator('#status').textContent();
const title = page => () => page.locator('#settingsTitle').textContent();

test('after one visit the app opens and works with no connection', { skip }, async t => {
  const { page, context } = await visit(t);
  assert.deepEqual(await page.evaluate(() => caches.keys()), ['amirus-dictator-v2']);
  const [worker] = context.serviceWorkers();
  await worker.evaluate(() => { self.loose = []; self.addEventListener('unhandledrejection', event => { self.loose.push(String(event.reason)); }); });
  await context.setOffline(true);

  await page.reload();
  await becomes(status(page), 'Ready');
  // Styled and with its own font, not a bare page.
  assert.equal(await page.locator('#mic').evaluate(el => getComputedStyle(el).borderRadius), '50%');
  await holds(() => page.evaluate(() => document.fonts.ready.then(() => document.fonts.check('16px "Anek Bangla"', 'বাংলা'))), 'the font is there offline');
  assert.equal(await page.locator('link[rel="icon"][type="image/svg+xml"]').evaluate(link => fetch(link.href).then(r => r.status)), 200);

  // Dictation itself needs the speech service, but everything around it still works.
  await page.locator('#text').fill('written offline');
  await page.click('#openSettings');
  await holds(() => page.locator('#settings').isVisible());
  await page.keyboard.press('Escape');

  // The Windows helper's mic window is the same page with ?mini=1.
  await page.goto(app.url + '?mini=1');
  await becomes(() => page.title(), 'Amirus Dictator Mic');
  await holds(() => page.locator('#fm').isVisible());

  await page.goto(app.url + 'privacy.html');
  assert.match(await page.locator('h1').textContent(), /Privacy/);

  // A link from another site often has a tag of its own at the end.
  await page.goto(app.url + '?fbclid=IwAR0abc');
  await becomes(() => page.locator('#text').inputValue(), 'written offline');

  // Any other address under the app's leads to the app.
  await page.goto(app.url + 'no/such/page');
  await becomes(() => page.url(), app.url);
  await becomes(() => page.locator('#text').inputValue(), 'written offline');
  assert.deepEqual(await worker.evaluate(() => self.loose), [], 'the service worker is prepared for every failure');
});

test('an update on the server reaches the user on the next online visit, and stays when they go offline', { skip }, async t => {
  const site = await ownSite(t);
  const { page, context } = await visit(t, site);
  assert.equal(await title(page)(), 'Settings');

  // The app has been opened under other addresses too: by the Windows helper, and through a link from another site.
  let mark = site.served();
  await page.goto(site.url + '?mini=1');
  await page.goto(site.url + '?fbclid=IwAR0abc');
  await renewed(page, mark);

  // A new version is published.
  mark = site.served();
  site.edit('index.html', html => html.replace('<h2 id="settingsTitle">Settings</h2>', '<h2 id="settingsTitle">Settings, updated</h2>'));
  await page.goto(site.url);
  await becomes(title(page), 'Settings, updated', 'the page came from the server, not from the stored copy');

  await renewed(page, mark);
  assert.deepEqual(await stored(page), STORED, 'still one copy of each file, whatever address the app was opened with');
  await context.setOffline(true);
  for (const address of ['', '?mini=1', '?fbclid=IwAR0abc', 'index.html']) {
    await page.goto(site.url + address);
    await becomes(title(page), 'Settings, updated', `offline at ${address || 'the plain address'}`);
  }
});

/* The first visit after a release, on a connection too slow to wait for. */
async function slowVisit(t, { ids }) {
  // Safari does not always say which page a request comes from; the worker then goes by the page opened last.
  const site = await ownSite(t, ids ? {} : { worker: js => js.replace('const id = event.resultingClientId;', 'const id = undefined;') });
  const { page, context } = await visit(t, site);
  // A page the service worker handed out itself, from the server.
  let mark = site.served();
  await page.reload();
  await renewed(page, mark);

  publish(site);
  let release = site.hold('/');   // the server takes its time over the page
  const second = await context.newPage();
  const problems = watch(second);
  const began = Date.now();
  await second.goto(site.url);
  assert.ok(Date.now() - began > 3500, 'the server was given its four seconds');
  await becomes(status(second), 'Ready');
  assert.equal(await title(second)(), 'Settings', 'the stored page');
  assert.equal(await second.evaluate(() => window.release), undefined, 'runs with the script that was stored with it');
  assert.deepEqual(problems, []);
  if (!ids) { release(); return; }

  // Each open page keeps the scripts it came with, whatever was opened after it.
  const third = await context.newPage();
  await third.goto(site.url + '?mini=1');   // the server does not take its time over this address
  await becomes(status(third), 'Ready');
  const newScript = tab => tab.evaluate(() => fetch('app.js').then(r => r.text()).then(js => js.startsWith("window.release = 'B'")));
  assert.equal(await newScript(page), false, 'the page that the server sent before the release');
  assert.equal(await newScript(second), false, 'the page from the copy');
  assert.equal(await newScript(third), true, 'the page that the server has sent now');

  // The server's answer does arrive in the end: the whole copy is renewed for the next visit.
  mark = site.served();
  release();
  await renewed(second, mark);
  assert.equal(await newScript(second), false, 'the page from the copy, now that the copy is another one');
  release = site.hold('/');
  await second.reload();
  await becomes(status(second), 'Ready');
  assert.equal(await title(second)(), 'Settings, updated');
  assert.equal(await second.locator('#added').textContent(), 'release B');
  assert.deepEqual(problems, []);
  release();
}
test('a page that takes too long is opened from the stored copy, with the scripts that were stored with it', { skip }, t => slowVisit(t, { ids: true }));
test('…and so it is in a browser that does not say which page asks for a file', { skip }, t => slowVisit(t, { ids: false }));

test('a page that is waited for while the copy is renewed gets the scripts it belongs with', { skip }, async t => {
  const site = await ownSite(t);
  const { page, context } = await visit(t, site);
  publish(site);

  // The first visit after a release reaches the server. The renewal that follows is held up by its last file.
  let mark = site.served(), icon = site.hold('/icons/icon-512.png');
  await page.reload();
  await becomes(() => running(page), 'page B, script B');
  await holds(() => icon.waiting() > 0, 'the copy is being renewed');
  // Meanwhile the Windows helper opens its mic window, and the server takes its time over that page.
  let slow = site.hold('/?mini=1');
  const mic = await context.newPage();
  const problems = watch(mic);
  const going = mic.goto(site.url + '?mini=1');
  await holds(() => slow.waiting() > 0);
  icon();
  await renewed(page, mark);
  await going;
  await becomes(status(mic), 'Ready');
  assert.equal(await running(mic), 'page B, script B', 'the copy as it is when the page is shown, not when it was asked for');
  slow();

  // A renewal that has not begun yet does not begin while a page is on its way.
  mark = site.served();
  await page.reload();
  await becomes(status(page), 'Ready');
  icon = site.hold('/icons/icon-512.png');
  slow = site.hold('/?mini=1');
  await mic.reload();
  await becomes(status(mic), 'Ready');
  assert.equal(icon.waiting(), 0, 'the page took longer than the pause before a renewal, and none began');
  // Nor while a page that has come still asks for its fonts.
  const font = site.hold('/fonts/anek-bangla-latin.woff2');
  slow();
  await page.reload({ waitUntil: 'commit' });
  await holds(() => font.waiting() > 0);
  await pause(2500);
  assert.equal(icon.waiting(), 0, 'the fonts come first');
  font();
  await holds(() => icon.waiting() > 0, 'it begins once everything has come');
  icon();
  await renewed(page, mark);
  assert.deepEqual(problems, []);
});

test('a renewal that cannot get every file leaves the copy as it was', { skip }, async t => {
  const site = await ownSite(t);
  const { page, context, problems } = await visit(t, site);
  publish(site);
  // No page asks for this file, so the visit itself goes well.
  let refused = 0;
  site.fail(pathname => pathname === '/icons/apple-touch-icon.png' ? (refused++, 503) : 0);
  await page.reload();
  await becomes(() => running(page), 'page B, script B');
  await holds(() => refused > 0, 'the renewal was tried');
  await pause(500);
  assert.deepEqual(problems, []);
  await context.setOffline(true);
  await page.reload();
  await becomes(status(page), 'Ready');
  assert.equal(await running(page), 'page A, script A');
});

test('a tab does not mix a page with a script it still has in memory, right after a release', { skip }, async t => {
  // As on GitHub Pages: for ten minutes the browser may use a file again without asking the server.
  const site = await ownSite(t, { caching: 'max-age=600' });
  const { page, context, problems } = await visit(t, site);
  let mark = site.served();
  await page.goto(site.url);
  await renewed(page, mark);

  publish(site);
  for (const when of ['at once', 'and once the copy has been renewed']) {
    mark = site.served();
    await page.goto(site.url);
    await becomes(status(page), 'Ready');
    assert.equal(await running(page), 'page B, script B', when);
    await renewed(page, mark);
  }

  // The other way round: the new release is on the screen, the copy could not be renewed yet, and the connection drops.
  await (await context.newCDPSession(page)).send('Network.clearBrowserCache');   // the last visit was long ago
  site.edit('index.html', html => html.replace('<span id="added" hidden></span>', ''));
  site.edit('app.js', js => js.replace(/^window\.release = 'B';\n.*\n/, "window.release = 'C';\n"));
  site.hold('/icons/icon-512.png');
  const tab = await context.newPage();
  const complaints = watch(tab);
  await tab.goto(site.url);
  await becomes(() => tab.evaluate(() => window.release), 'C');
  await context.setOffline(true);
  await tab.reload();
  await becomes(status(tab), 'Ready');
  assert.equal(await running(tab), 'page B, script B', 'the stored page, with the script stored with it');
  await context.setOffline(false);
  await tab.goto(site.url);
  await becomes(status(tab), 'Ready');
  assert.equal(await tab.evaluate(() => window.release), 'C', 'and the newest page does not get the stored script');
  assert.deepEqual([...problems, ...complaints], []);
});

test('right after a release a page and its scripts are of the same one, whatever the browser still holds', { skip }, async t => {
  // On GitHub Pages the ten minutes count for each file from the moment GitHub's own servers got it.
  const script = pathname => /\.(?:js|css)$/.test(pathname);
  for (const [what, age] of [
    ['its scripts may be kept longer than the page', pathname => script(pathname) ? 0 : 600],
    ['the page may be kept longer than its scripts', pathname => script(pathname) ? 600 : 0],
  ]) await t.test(what, async t => {
    const site = await ownSite(t, { caching: 'max-age=600' });
    site.age(age);
    const { page, context, problems } = await visit(t, site);
    // The Windows helper's mic window is the same page at another address.
    const mic = await context.newPage(), complaints = watch(mic);
    let mark = site.served();
    await mic.goto(site.url + '?mini=1');
    await page.goto(site.url);
    await renewed(page, mark);

    publish(site);
    for (const when of ['at once', 'and once the copy has been renewed']) {
      mark = site.served();
      await mic.goto(site.url + '?mini=1');
      await becomes(status(mic), 'Ready');
      assert.equal(await running(mic), 'page B, script B', 'the mic window ' + when);
      await page.goto(site.url);
      await becomes(status(page), 'Ready');
      assert.equal(await running(page), 'page B, script B', 'the app ' + when);
      await renewed(page, mark);
    }
    assert.deepEqual([...problems, ...complaints], []);
  });
});

test('when the server answers with an error, the stored copy is used', { skip }, async t => {
  const site = await ownSite(t);
  const { page, problems } = await visit(t, site);

  site.fail(() => 503);   // the host is having a bad day
  await page.reload();
  await becomes(status(page), 'Ready');
  assert.equal(await page.locator('#mic').evaluate(el => getComputedStyle(el).borderRadius), '50%');

  // The page arrives, one of its scripts does not.
  site.fail(pathname => pathname === '/app.js' ? 502 : 0);
  await page.reload();
  await becomes(status(page), 'Ready');
  assert.deepEqual(problems, []);

  // Or only a part of it does: the connection breaks off.
  site.fail(pathname => pathname === '/app.js' ? 'half' : 0);
  await page.reload();
  await becomes(status(page), 'Ready');
  assert.deepEqual(problems, []);

  // Fonts and pictures are each on their own: the copy's go with any page.
  let refused = 0;
  site.fail(pathname => /\.(?:woff2|svg|png)$/.test(pathname) ? (refused++, 503) : 0);
  await page.reload();
  await becomes(status(page), 'Ready');
  assert.ok(await page.evaluate(() => document.fonts.ready.then(() => document.fonts.check('16px "Anek Bangla"', 'বাংলা'))));
  assert.ok(refused > 0);
  assert.deepEqual(problems, []);
});

test('a page whose scripts or styles do not come is opened from the stored copy as a whole, instead of waiting', { skip }, async t => {
  for (const when of ['on any visit', 'right after a release']) {
    const site = await ownSite(t);
    const { page, problems } = await visit(t, site);
    if (when !== 'on any visit') publish(site);
    for (const [file, what, atMost] of [['/core/text.js', 502, 3000], ['/core/text.js', 404, 3000], ['/app.js', 'half', 3000], ['/app.css', 'held', 7000], ['/core/live.js', 'stall', 7000]]) {
      const release = what === 'held' && site.hold(file);
      site.fail(pathname => pathname === file && !release ? what : 0);
      const began = Date.now();
      await page.goto(site.url, { timeout: 10000 });
      await becomes(status(page), 'Ready');
      assert.ok(Date.now() - began < atMost, `${when}, ${file} ${what}: after ${Date.now() - began} ms`);
      assert.equal(await running(page), 'page A, script A', `${when}, ${file} ${what}`);
      if (release) release();
    }
    site.fail();
    await page.goto(site.url);
    await becomes(status(page), 'Ready');
    assert.equal(await running(page), when === 'on any visit' ? 'page A, script A' : 'page B, script B');
    assert.deepEqual(problems, []);
  }
});

test('a request that never gets an answer does not stand in the way of the next visits for long', { skip }, async t => {
  // The browser lets a second request for the same file wait for the first one.
  const worker = js => js.replace('const LIMIT = 120000;', 'const LIMIT = 5500;');
  await Promise.all([
    // The page needs this one…
    ['/core/text.js', 'page A, script A'],
    // …and only the renewal of the copy asks for these.
    ['/index.html', 'page B, script B'],
    ['/icons/icon-512.png', 'page B, script B'],
  ].map(async ([file, first]) => {
    const site = await ownSite(t, { worker });
    const { page, problems } = await visit(t, site);
    publish(site);
    const stuck = site.hold(file);
    await page.goto(site.url);
    await becomes(status(page), 'Ready');
    assert.equal(await running(page), first);
    await holds(() => stuck.waiting(), `${file} has been asked for`);
    site.answerNew();   // from here on, only the request that is already held stays without an answer
    await pause(6000);
    const mark = site.served();
    await page.goto(site.url);
    await becomes(() => running(page), 'page B, script B', `the first request for ${file} has been dropped`);
    await renewed(page, mark);
    assert.deepEqual(problems, []);
  }));
});

test('a later release may take a script away', { skip }, async t => {
  const site = await ownSite(t);
  const { page, problems } = await visit(t, site);
  // What was in it is a part of another script now.
  site.edit('core/speech.js', js => js + '\n' + fs.readFileSync(path.join(ROOT, 'core/live.js'), 'utf8'));
  site.edit('index.html', html => html.replace(/<script [^>]*src="core\/live\.js"><\/script>\n/, ''));
  site.fail(pathname => pathname === '/core/live.js' ? 404 : 0);
  publish(site);
  await page.goto(site.url);
  await becomes(status(page), 'Ready');
  assert.equal(await running(page), 'page B, script B', 'the page does not name it, so it is not missed');
  assert.deepEqual(problems, []);
});

test('a later release may bring a script that this one does not know', { skip }, async t => {
  const site = await ownSite(t);
  const { page, context, problems } = await visit(t, site);
  site.add('core/more.js', "window.more = 'more';\n");
  site.edit('index.html', html => html.replace('<script defer src="app.js">', '<script defer src="core/more.js"></script>\n$&'));
  site.edit('app.js', js => 'window.more.trim();\n' + js);
  publish(site);
  // It is waited for like the others…
  const release = site.hold('/core/more.js');
  await page.goto(site.url);
  await becomes(status(page), 'Ready');
  assert.equal(await running(page), 'page A, script A');
  release();
  await page.goto(site.url);
  await becomes(status(page), 'Ready');
  assert.equal(await running(page), 'page B, script B');
  // …but the copy would be useless without it, and only the service worker of that release knows that it belongs to it.
  await pause(4000);
  await context.setOffline(true);
  await page.goto(site.url);
  await becomes(status(page), 'Ready');
  assert.equal(await running(page), 'page A, script A');
  assert.deepEqual(problems, []);
});

test('the scripts and styles are asked for together with the page, not after it', { skip }, async t => {
  const site = await ownSite(t);
  const { page } = await visit(t, site);
  const html = site.hold('/'), parts = ['/app.js', '/core/tokens.css'].map(site.hold);
  const going = page.goto(site.url);
  await holds(() => html.waiting() > 0 && parts.every(part => part.waiting() > 0));
  html();
  for (const part of parts) part();
  await going;
  await becomes(status(page), 'Ready');
  assert.deepEqual(parts.map(part => part.waiting()), [1, 1], 'and only once');
});

test('a page that arrives only in part is opened from the stored copy', { skip }, async t => {
  const site = await ownSite(t);
  const { page, problems } = await visit(t, site);
  for (const [status_, what, atMost] of [['half', 'the connection breaks off', 3000], ['stall', 'nothing more comes', 7000]]) {
    site.fail(pathname => pathname === '/' ? status_ : 0);
    const began = Date.now();
    await page.goto(site.url, { timeout: 10000 });
    assert.ok(Date.now() - began < atMost, `${what}: after ${Date.now() - began} ms`);
    await becomes(status(page), 'Ready');
    assert.equal(await running(page), 'page A, script A', what);
  }
  assert.deepEqual(problems, []);
});

test('if the browser\'s storage stops working, the app still opens from the server', { skip }, async t => {
  const site = await ownSite(t, { caching: 'max-age=600' });
  const { page, context, problems } = await visit(t, site);
  const [worker] = context.serviceWorkers();
  await worker.evaluate(() => { self.caches.open = () => Promise.reject(new Error('storage is failing')); });
  await page.reload();
  await becomes(status(page), 'Ready');
  await page.goto(site.url + 'privacy.html');
  assert.match(await page.locator('h1').textContent(), /Privacy/);

  // A new page does not get the old scripts that the browser may still use.
  publish(site);
  await page.goto(site.url);
  await becomes(status(page), 'Ready');
  assert.equal(await running(page), 'page B, script B');
  assert.deepEqual(problems, []);
});

test('if the browser has trouble reading the stored files, the app still opens with no connection', { skip }, async t => {
  const { page, context, problems } = await visit(t);
  const [worker] = context.serviceWorkers();
  await context.setOffline(true);
  // It cannot read all of them at once…
  await worker.evaluate(() => {
    const all = self.Cache.prototype.matchAll;
    self.Cache.prototype.matchAll = () => Promise.reject(new Error('too much at once'));
    self.mend = () => { self.Cache.prototype.matchAll = all; };
  });
  await page.reload();
  await becomes(status(page), 'Ready');

  // …or it can, but then one of them only at the second try.
  await worker.evaluate(() => {
    self.mend();
    const read = self.Response.prototype.arrayBuffer;
    self.failed = 0;
    self.Response.prototype.arrayBuffer = function () {
      return this.url.endsWith('/app.js') && !self.failed++ ? Promise.reject(new Error('not now')) : read.call(this);
    };
  });
  await page.reload();
  await becomes(status(page), 'Ready');
  assert.equal(await worker.evaluate(() => self.failed), 2);
  assert.deepEqual(problems, []);
});

test('an address that does not exist: the "not found" page online, the app itself with no connection', { skip }, async t => {
  const { page, context } = await visit(t);
  const answer = await page.goto(app.url + 'no/such/page');
  assert.equal(answer.status(), 404);
  assert.equal(await page.locator('h1').textContent(), 'This page does not exist');

  await context.setOffline(true);
  await page.goto(app.url + 'no/such/page');
  await becomes(() => page.url(), app.url);
  await becomes(status(page), 'Ready');
});

test('an address the server sends on to another one shows that one', { skip }, async t => {
  const site = await ownSite(t);
  const { page, problems } = await visit(t, site);
  site.fail(pathname => pathname === '/privacy' ? 301 : 0);
  await page.goto(site.url + 'privacy');
  assert.equal(page.url(), site.url + 'privacy.html');
  assert.match(await page.locator('h1').textContent(), /Privacy/);
  // Also when it is the app itself that has moved, and its scripts are no longer where they were.
  site.fail(pathname => ({ '/': 301, '/privacy.html': 0 })[pathname] ?? 404);
  await page.goto(site.url);
  assert.equal(page.url(), site.url + 'privacy.html');
  assert.deepEqual(problems, []);
});

test('a page that is not part of the stored copy is waited for, however slow the server', { skip }, async t => {
  const site = await ownSite(t);
  const { page } = await visit(t, site);
  const release = site.hold('/404.html');
  const going = page.goto(site.url + '404.html');
  await pause(4600);
  assert.equal(page.url(), site.url, 'still waiting: the app is not shown in its place');
  release();
  await going;
  assert.equal(await page.locator('h1').textContent(), 'This page does not exist');
  // It gets its styles from the server too, even if the page before it came from the copy.
  site.fail(() => 503);
  await page.goto(site.url);
  await becomes(status(page), 'Ready');
  site.fail();
  let there = false;
  const styles = site.hold('/page.css'), again = page.goto(site.url + '404.html').then(() => { there = true; });
  await holds(() => styles.waiting() > 0);
  assert.equal(there, false, 'it waits for them');
  styles();
  await again;
});

test('downloads are never stored, and neither is anything else that is not part of the app', { skip }, async t => {
  const { page } = await visit(t);
  const mark = app.served(), throughWorker = new Map();
  page.on('response', answer => throughWorker.set(path.basename(new URL(answer.url()).pathname), answer.fromServiceWorker()));
  await page.evaluate(() => Promise.all(['AmirusDictatorHelper.exe', 'AmirusDictator.apk', 'AmirusDictatorExtension.zip', 'sw.js', 'boot.js?x=1', '404.html', 'README.md', 'no-such-file.js']
    .map(name => fetch(name).then(r => r.arrayBuffer()))));
  // Downloads may take as long as they need: they do not even go through the service worker.
  assert.deepEqual(['AmirusDictatorHelper.exe', 'AmirusDictator.apk', 'AmirusDictatorExtension.zip', 'README.md'].map(name => throughWorker.get(name)), [false, false, false, true]);
  await page.goto(app.url + '?utm_source=somewhere');
  await renewed(page, mark);
  assert.deepEqual(await stored(page), STORED);
});

test('dictating offline explains that speech needs a connection', { skip }, async t => {
  const { page, context } = await visit(t);
  await context.setOffline(true);
  await page.reload();
  await becomes(status(page), 'Ready');
  const voice = speech(page);
  await page.click('#mic');
  for (let i = 0; i < 4; i++) await voice.error('network');
  await becomes(() => page.locator('#noticeText').textContent(), 'Speech recognition needs an internet connection. Check your connection and try again.');
});

test('Chrome finds the app installable, as a window of its own', { skip }, async t => {
  // An ordinary test browser is a private window, which never installs anything: use a real profile.
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'amirus-install-'));
  const context = await chromium.launchPersistentContext(profile, { channel: 'chromium', headless: true });
  t.after(async () => { await context.close(); fs.rmSync(profile, { recursive: true, force: true }); });
  const page = await context.newPage();
  await page.goto(app.url);
  await page.evaluate(() => navigator.serviceWorker.ready);
  const devtools = await context.newCDPSession(page);
  const manifest = await devtools.send('Page.getAppManifest');
  assert.deepEqual(manifest.errors, []);
  assert.equal(manifest.url, app.url + 'manifest.webmanifest');
  // The manifest says "browser" for Safari on iPhone (see tests/unit/site.test.js) and "standalone" for Chrome.
  assert.deepEqual((await devtools.send('Page.getInstallabilityErrors')).installabilityErrors, []);
});
