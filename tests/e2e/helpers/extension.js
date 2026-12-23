'use strict';
// Loads the Chrome extension into a real Chromium for the end-to-end tests.
//
// Some things about the real extension cannot be driven by a test, so the copy under test differs in exactly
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
//  - A click in the right-click menu tells the extension which frame of the page it was made in, by a number
//    that only Chrome knows. The test copy may ask Chrome for these numbers (the "webNavigation" permission,
//    which the extension itself never uses), so that a test can play such a click in any frame.
//
// A test that needs the real one-off access can have it: launchExtension({ hosts: [], realButton: true }) gives a
// copy with no access to any page, and ext.pressRealButton(page) presses the toolbar button through the
// browser's debugging protocol, which Chrome takes for a press by the user. The same protocol reloads the
// extension the way Chrome's own "Reload" button does (ext.reload).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const { collect } = require('../../../scripts/build-extension.js');
const { becomes, holds } = require('./wait.js');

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
  manifest.permissions = manifest.permissions.concat('webNavigation');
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

/* Starts Chromium with the extension installed.
   realButton: Chrome takes orders about its extensions from the test, so the toolbar button can be pressed for
   real (pressRealButton) and the extension reloaded (reload).
   backForwardCache: pages that are left are kept for the Back button, as in every real Chrome (Playwright
   switches that off unless told otherwise). */
async function launchExtension({ hosts, recognizer, realButton = false, backForwardCache = false } = {}) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'amirus-ext-'));
  const dir = buildTestExtension(path.join(work, 'extension'), { hosts, recognizer });
  const context = await chromium.launchPersistentContext(path.join(work, 'profile'), {
    channel: 'chromium',   // the full browser: the headless shell cannot load extensions
    headless: true,
    viewport: { width: 1000, height: 720 },
    ignoreDefaultArgs: backForwardCache ? ['--disable-back-forward-cache'] : [],
    args: [
      `--disable-extensions-except=${dir}`,
      `--load-extension=${dir}`,
      '--use-fake-ui-for-media-stream',       // "Allow" is answered for the test
      '--use-fake-device-for-media-stream',   // and there is a microphone to allow
      ...(realButton ? ['--enable-unsafe-extension-debugging'] : []),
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
    /* Presses the toolbar button for real. Unlike pressButton this is a press by the user to Chrome, so it
       comes with the one-off access to the page. The page's address must be the only one of its kind among the
       open tabs. Needs launchExtension({ realButton: true }). */
    async pressRealButton(page) {
      await page.bringToFront();
      const session = await context.browser().newBrowserCDPSession();
      try {
        const { targetInfos } = await session.send('Target.getTargets', { filter: [{ type: 'tab', exclude: false }] });
        const tabs = targetInfos.filter(target => target.type === 'tab' && target.url === page.url());
        if (tabs.length !== 1) throw new Error('Cannot tell which tab is meant: ' + JSON.stringify(targetInfos.map(target => target.url)));
        await session.send('Extensions.triggerAction', { id, targetId: tabs[0].targetId });
      } finally {
        await session.detach().catch(() => {});
      }
    },
    /* Reloads the extension, as "Reload" on Chrome's extensions page does, and as an update does: every part of
       it starts anew (its own pages close, the welcome page among them), and what it had put into web pages is
       left behind. Needs launchExtension({ realButton: true }). */
    async reload() {
      const session = await context.browser().newBrowserCDPSession();
      const fresh = context.waitForEvent('serviceworker', { timeout: 15000 });
      fresh.catch(() => {});   // reported below, if the reload itself did not fail first
      try {
        await session.send('Extensions.loadUnpacked', { path: dir });
        await fresh;
      } finally {
        await session.detach().catch(() => {});
      }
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
          const frames = await chrome.webNavigation.getAllFrames({ tabId: tab.id });
          frameId = frames.find(f => f.url === frameUrl && f.frameId !== 0).frameId;
        }
        chrome.contextMenus.onClicked.dispatch({ menuItemId: 'dictate', editable: true, frameId }, tab);
      }, url);
    },
    /* Runs an expression in the script world that the extension has in a page (the page itself cannot see into
       it). Gives {there: false} when the extension has no script in the page. */
    async inPage(page, expression) {
      const session = await context.newCDPSession(page);
      try {
        const worlds = [];
        session.on('Runtime.executionContextCreated', event => worlds.push(event.context));
        await session.send('Runtime.enable');
        const main = (await session.send('Page.getFrameTree')).frameTree.frame.id;
        const world = worlds.find(w => w.origin === origin && w.auxData && w.auxData.frameId === main && w.auxData.type === 'isolated');
        if (!world) return { there: false };
        const { result, exceptionDetails } = await session.send('Runtime.evaluate', { contextId: world.id, returnByValue: true, expression });
        if (exceptionDetails) throw new Error('Reading from the extension\'s side of the page failed: ' + exceptionDetails.text);
        return { there: true, value: result.value };
      } finally {
        await session.detach().catch(() => {});
      }
    },
    /* Has the extension put a script into this page? */
    async injected(page) { return (await ext.inPage(page, 'true')).there; },
    /* The mic bar the extension shows in a page. null when there is no bar. */
    async bar(page) {
      const got = await ext.inPage(page, BAR);
      return got.there ? got.value : null;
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

/* What several test files ask of a browser with the extension. */
const phase = ext => ext.state().then(state => state.phase);
/* How many hidden listening pages the extension has open: one while dictation is on. */
const listeningPages = ext => ext.inWorker(async () => (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length);
/* Waits until dictation is on and the recognizer listens. */
async function listening(ext) {
  await becomes(() => phase(ext), 'live');
  await holds(async () => (await ext.speechStatus()).active, 'the recognizer is listening');
}
/* Clicks into a text box and starts dictation there, as the toolbar button or Alt+Shift+D would. */
async function dictateInto(ext, page, selector) {
  await page.click(selector);
  await ext.pressButton(page);
  await listening(ext);
}

module.exports = { launchExtension, buildTestExtension, TEST_HOSTS, EVERYWHERE, phase, listeningPages, listening, dictateInto };
