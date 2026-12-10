'use strict';
// Loads the Chrome extension into a real Chromium for the end-to-end tests.
//
// Two things about the real extension cannot be driven by a test, so the copy under test differs in exactly
// these ways (see buildTestExtension):
//  - The toolbar button and keyboard shortcut cannot be pressed from outside the browser. The tests fire the
//    same event by hand, which does not come with the one-off access to the page ("activeTab") that a real
//    press grants. The test copy therefore has access to the test server's pages (http://127.0.0.1) from the
//    start. Pages on any other address, http://localhost included, stay out of its reach, as they should.
//  - Headless Chromium has no speech service. The page that listens gets the fake recognizer from
//    fake-speech.js, which the tests steer with messages.
//  - Nobody is there to answer Chrome's "allow the microphone?" box, and Chromium will not let a test grant a
//    permission to an extension. The browser is started so that it always allows (and has a fake microphone);
//    to test the asking, the two pages involved get PERMISSION below, which lets a test play Chrome's box.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const { collect } = require('../../../scripts/build-extension.js');

const BRIDGE = `
/* Tests reach the fake recognizer in this hidden page with chrome.runtime.sendMessage({to: 'test-speech', ...}). */
chrome.runtime.onMessage.addListener(function (msg, sender, reply) {
  if (!msg || msg.to !== 'test-speech') return undefined;
  var s = window.__speech, done = true;
  if (msg.set) Object.assign(s, msg.set);
  if (msg.call) done = s[msg.call].apply(s, msg.args || []);
  reply({ done: done, active: s.active, lang: s.lang, sessions: s.sessions, log: s.log });
  return undefined;
});
`;

const PERMISSION = `
/* The microphone permission as a test wants it: localStorage 'test-mic' = 'prompt' | 'denied' | 'granted'.
   Not set: the browser's own answer. While it is 'prompt', asking for the microphone waits, like Chrome's box,
   until the test changes the value from another page of the extension. */
(function () {
  var wanted = function () { return localStorage.getItem('test-mic'); };
  var realQuery = navigator.permissions.query.bind(navigator.permissions);
  navigator.permissions.query = function (what) {
    if (!what || what.name !== 'microphone' || !wanted()) return realQuery(what);
    var status = new EventTarget();
    Object.defineProperty(status, 'state', { get: function () { return wanted() || 'granted'; } });
    window.addEventListener('storage', function (e) { if (e.key === 'test-mic') status.dispatchEvent(new Event('change')); });
    return Promise.resolve(status);
  };
  if (!navigator.mediaDevices) return;
  var realAsk = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  var refused = function () { return new DOMException('Permission denied', 'NotAllowedError'); };
  navigator.mediaDevices.getUserMedia = function (constraints) {
    if (!wanted() || wanted() === 'granted') return realAsk(constraints);
    if (wanted() === 'denied') return Promise.reject(refused());
    return new Promise(function (resolve, reject) {
      window.addEventListener('storage', function answered(e) {
        if (e.key !== 'test-mic') return;
        window.removeEventListener('storage', answered);
        if (e.newValue === 'granted' || e.newValue === null) realAsk(constraints).then(resolve, reject);
        else reject(refused());
      });
    });
  };
})();
`;

const TEST_HOSTS = ['http://127.0.0.1/*'];
const EVERYWHERE = ['<all_urls>'];   // as after the user switched on "Allow on all websites"

/* recognizer: 'real' leaves the listening page exactly as it ships, with Chrome's own recognizer. */
function buildTestExtension(dir, { hosts = TEST_HOSTS, recognizer = 'fake' } = {}) {
  const files = collect();
  const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
  manifest.host_permissions = hosts;
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2)));
  const offscreen = files.get('offscreen.html').toString('utf8');
  const marker = '<script src="core/speech.js"></script>';
  if (!offscreen.includes(marker)) throw new Error('offscreen.html no longer loads core/speech.js the way the tests expect');
  if (recognizer !== 'real') files.set('offscreen.html', Buffer.from(offscreen.replace(marker,
    '<script src="test-permission.js"></script>\n<script src="test-speech.js"></script>\n<script src="test-bridge.js"></script>\n' + marker)));
  for (const name of ['mic.html', 'options.html']) {
    const html = files.get(name).toString('utf8');
    const first = html.indexOf('<script');
    if (first < 0) throw new Error(name + ' has no script to put the test permission before');
    files.set(name, Buffer.from(html.slice(0, first) + '<script src="test-permission.js"></script>\n' + html.slice(first)));
  }
  files.set('test-permission.js', Buffer.from(PERMISSION));
  files.set('test-speech.js', fs.readFileSync(path.join(__dirname, 'fake-speech.js')));
  files.set('test-bridge.js', Buffer.from(BRIDGE));
  for (const [name, data] of files) {
    const target = path.join(dir, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
  }
  return dir;
}

/* Starts Chromium with the extension installed. */
async function launchExtension({ hosts, recognizer } = {}) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'amirus-ext-'));
  const dir = buildTestExtension(path.join(work, 'extension'), { hosts, recognizer });
  const context = await chromium.launchPersistentContext(path.join(work, 'profile'), {
    channel: 'chromium',   // the full browser: the headless shell cannot load extensions
    headless: true,
    viewport: { width: 1000, height: 720 },
    args: [
      `--disable-extensions-except=${dir}`,
      `--load-extension=${dir}`,
      '--use-fake-ui-for-media-stream',       // "Allow" is answered for the test
      '--use-fake-device-for-media-stream',   // and there is a microphone to allow
    ],
  });
  const worker = async () => context.serviceWorkers()[0] || context.waitForEvent('serviceworker', { timeout: 15000 });
  const id = (await worker()).url().split('/')[2];
  const origin = `chrome-extension://${id}`;
  // A fresh install opens the settings page as a welcome, in whatever empty tab it finds. Wait for it, so it
  // cannot take over a tab a test has just opened.
  let welcome = null;
  for (const deadline = Date.now() + 15000; !welcome; ) {
    welcome = context.pages().find(page => page.url() === origin + '/options.html');
    if (welcome) break;
    if (Date.now() > deadline) throw new Error('The extension did not open its settings page after installing');
    await new Promise(done => setTimeout(done, 50));
  }
  await welcome.waitForLoadState();

  const ext = {
    context, id, origin, dir, worker,
    welcome,   // the settings page that opened after installing
    /* Runs a function inside the background worker. */
    async inWorker(fn, arg) { return (await worker()).evaluate(fn, arg); },
    /* What pressing the toolbar button (or Alt+Shift+D) does while the given page is the active tab. */
    async pressButton(page) {
      await page.bringToFront();
      await ext.inWorker(async () => {
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        chrome.action.onClicked.dispatch(tab);
      });
    },
    async pressLanguageShortcut() {
      await ext.inWorker(() => chrome.commands.onCommand.dispatch('toggle-language'));
    },
    /* Steers the fake recognizer: speech('say', 'hello'), speech('hear', 'hel'), speech('error', 'network')… */
    async speech(call, ...args) {
      return ext.inWorker(msg => chrome.runtime.sendMessage(msg).catch(() => null), { to: 'test-speech', call, args });
    },
    async speechStatus() {
      return ext.inWorker(msg => chrome.runtime.sendMessage(msg).catch(() => null), { to: 'test-speech' });
    },
    /* Changes how the fake recognizer behaves from now on, e.g. speechSet({ slow: 300 }). */
    async speechSet(values) {
      return ext.inWorker(msg => chrome.runtime.sendMessage(msg).catch(() => null), { to: 'test-speech', set: values });
    },
    async state() { return (await ext.inWorker(() => chrome.storage.session.get('state'))).state || { phase: 'idle' }; },
    async settings() { return (await ext.inWorker(() => chrome.storage.local.get('settings'))).settings || {}; },
    async setSettings(values) {
      await ext.inWorker(async change => {
        const now = (await chrome.storage.local.get('settings')).settings || {};
        await chrome.storage.local.set({ settings: Object.assign({}, AmirusExt.cleanSettings(now), change) });
      }, values);
    },
    /* What choosing "Dictate here" from the right-click menu of a text box does. frame: a Playwright Frame. */
    async pressMenu(page, frame) {
      await page.bringToFront();
      const url = frame ? frame.url() : null;
      await ext.inWorker(async frameUrl => {
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        let frameId = 0;
        if (frameUrl) {
          const frames = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: () => location.href });
          frameId = frames.find(f => f.result === frameUrl && f.frameId !== 0).frameId;
        }
        chrome.contextMenus.onClicked.dispatch({ menuItemId: 'dictate', editable: true, frameId }, tab);
      }, url);
    },
    /* The mic bar the extension shows in a page, read from inside the extension's own script world (the page
       itself cannot see into it). null when there is no bar. */
    async bar(page) {
      const session = await context.newCDPSession(page);
      try {
        const worlds = [];
        session.on('Runtime.executionContextCreated', event => worlds.push(event.context));
        await session.send('Runtime.enable');
        const main = (await session.send('Page.getFrameTree')).frameTree.frame.id;
        const world = worlds.find(w => w.origin === origin && w.auxData && w.auxData.frameId === main && w.auxData.type === 'isolated');
        if (!world) return null;
        const { result, exceptionDetails } = await session.send('Runtime.evaluate', { contextId: world.id, returnByValue: true, expression: BAR });
        if (exceptionDetails) throw new Error('Reading the mic bar failed: ' + exceptionDetails.text);
        return result.value;
      } finally {
        await session.detach().catch(() => {});
      }
    },
    /* Clicks a part of the mic bar with the mouse: 'stop', 'lang' or 'settings'. */
    async clickBar(page, part) {
      const bar = await ext.bar(page);
      const at = bar && bar.at[part];
      if (!at) throw new Error(`The mic bar has no ${part} button right now`);
      await page.mouse.click(at.x, at.y);
    },
    /* Plays Chrome's permission box: 'prompt' (it is showing), 'granted', 'denied', or null for the browser's own answer. */
    async setMicrophone(answer) {
      await welcome.evaluate(value => (value === null ? localStorage.removeItem('test-mic') : localStorage.setItem('test-mic', value)), answer);
    },
    async close() {
      await context.close();
      fs.rmSync(work, { recursive: true, force: true });
    },
  };
  return ext;
}

/* Runs in the extension's script world of a page. */
const BAR = `(() => {
  const host = document.querySelector('amirus-dictator-bar');
  if (!host || !host.isConnected) return null;
  const root = chrome.dom.openOrClosedShadowRoot(host);
  const get = selector => root.querySelector(selector);
  const seen = el => !!el && !el.hidden;
  const middle = el => { if (!seen(el)) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; };
  const bar = get('.bar'), box = bar.getBoundingClientRect();
  return {
    shown: bar.classList.contains('show'),
    phase: bar.dataset.phase,
    hearing: bar.classList.contains('hearing'),
    lang: seen(get('.lang')) ? get('.lang').textContent : '',
    note: seen(get('.note')) ? get('.note').textContent : '',
    heard: get('.heard').textContent,
    top: get('.wrap').classList.contains('top'),
    box: { top: box.top, bottom: box.bottom, left: box.left, right: box.right },
    at: { stop: middle(get('.stop')), close: middle(get('.close')), lang: middle(get('.lang')), settings: middle(get('.more')) },
  };
})()`;

module.exports = { launchExtension, buildTestExtension, TEST_HOSTS, EVERYWHERE };
