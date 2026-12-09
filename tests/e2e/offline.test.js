'use strict';
// The installed app has to open with no connection: the service worker keeps a copy of everything it needs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const { startApp, openApp, speech, ENGINE } = require('./helpers/app.js');
const { becomes, holds } = require('./helpers/wait.js');

const skip = ENGINE !== 'chromium' && 'going offline is only emulated reliably in Chromium; the service worker itself is the same code everywhere';
const SHELL = [.../const SHELL = \[([\s\S]*?)\];/.exec(fs.readFileSync(path.join(__dirname, '../../sw.js'), 'utf8'))[1].matchAll(/'([^']+)'/g)].map(m => m[1]);

let app;
test.before(async () => { app = await startApp(); });
test.after(async () => { await app.close(); });

/* Opens the app and waits until the service worker has stored its copy. */
async function visit(t) {
  const opened = await openApp(app);
  t.after(() => opened.context.close());
  const { page } = opened;
  await page.evaluate(() => navigator.serviceWorker.ready);
  await holds(async () => (await page.evaluate(async () => {
    const names = await caches.keys();
    return names.length === 1 ? (await (await caches.open(names[0])).keys()).length : 0;
  })) >= SHELL.length, 'the app shell is stored');
  await holds(() => page.evaluate(() => !!navigator.serviceWorker.controller), 'the service worker has taken over the page');
  return opened;
}

test('after one visit the app opens and works with no connection', { skip }, async t => {
  const { page, context } = await visit(t);
  assert.deepEqual(await page.evaluate(() => caches.keys()), ['amirus-dictator-v2']);
  await context.setOffline(true);

  await page.reload();
  await becomes(() => page.locator('#status').textContent(), 'Ready');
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

  await page.goto(app.url);
  await becomes(() => page.locator('#text').inputValue(), 'written offline');
});

test('an update on the server reaches the user on the next online visit, and stays when they go offline', { skip }, async t => {
  // A copy of the site that the test may change.
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'amirus-site-'));
  const root = path.join(__dirname, '../..');
  for (const file of [...SHELL.filter(name => name !== './'), 'sw.js']) {
    fs.mkdirSync(path.dirname(path.join(copy, file)), { recursive: true });
    fs.copyFileSync(path.join(root, file), path.join(copy, file));
  }
  const site = await startApp({ root: copy });
  t.after(async () => { await site.close(); fs.rmSync(copy, { recursive: true, force: true }); });
  const { page, context } = await openApp(site);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await holds(() => page.evaluate(() => !!navigator.serviceWorker.controller));
  assert.equal(await page.locator('#settingsTitle').textContent(), 'Settings');

  // A new version is published.
  const index = path.join(copy, 'index.html');
  fs.writeFileSync(index, fs.readFileSync(index, 'utf8').replace('<h2 id="settingsTitle">Settings</h2>', '<h2 id="settingsTitle">Settings, updated</h2>'));
  await page.reload();
  await becomes(() => page.locator('#settingsTitle').textContent(), 'Settings, updated', 'the page came from the server, not from the stored copy');

  await holds(() => page.evaluate(async () => (await (await (await caches.open('amirus-dictator-v2')).match('./')).text()).includes('Settings, updated')), 'and the stored copy was refreshed');
  await context.setOffline(true);
  await page.reload();
  await becomes(() => page.locator('#settingsTitle').textContent(), 'Settings, updated');
});

test('downloads are never stored, and other sites are left alone', { skip }, async t => {
  const { page } = await visit(t);
  await page.evaluate(() => fetch('AmirusDictatorExtension.zip').then(r => r.arrayBuffer()));
  const stored = await page.evaluate(async () => (await (await caches.open('amirus-dictator-v2')).keys()).map(r => new URL(r.url).pathname));
  assert.ok(!stored.some(name => /\.(zip|exe|apk)$/.test(name)), 'no download in the cache');
  assert.ok(stored.every(name => name.startsWith('/AmirusDictator/')), 'only this app\'s own files');
});

test('dictating offline explains that speech needs a connection', { skip }, async t => {
  const { page, context } = await visit(t);
  await context.setOffline(true);
  await page.reload();
  await becomes(() => page.locator('#status').textContent(), 'Ready');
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
