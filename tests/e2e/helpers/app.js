'use strict';
// Opens the web app in a real browser for the end-to-end tests.
//
//   BROWSER=webkit npm run test:e2e      chromium (default), webkit or firefox
//
// The app is served the way GitHub Pages serves it, under /AmirusDictator/, and the browser's speech recognizer
// is replaced by the stand-in from fake-speech.js (the real one needs a microphone and a speech service).

const path = require('node:path');
const playwright = require('playwright');
const { startServer } = require('../../../scripts/serve.js');

const ENGINE = process.env.BROWSER || 'chromium';
const FAKE_SPEECH = path.join(__dirname, 'fake-speech.js');

/* Starts the server and the browser. One per test file. root: serve this folder instead of the repository.
   before, caching: see scripts/serve.js. */
async function startApp({ root, before, caching } = {}) {
  if (!playwright[ENGINE]) throw new Error(`BROWSER=${ENGINE}: use chromium, webkit or firefox`);
  const served = await startServer({ port: 0, root, before, caching });
  const browser = await playwright[ENGINE].launch();
  return {
    engine: ENGINE,
    browser,
    origin: served.url.replace(/\/$/, ''),
    url: served.url + 'AmirusDictator/',
    async close() {
      await browser.close();
      await new Promise(done => served.server.close(done));
    },
  };
}

/* Opens the app in a new, empty browser profile.
   query: added to the address, such as '?mini=1'
   speech: false leaves the browser's own recognizer in place (or none)
   context: Playwright context options (a phone to emulate, a user agent, a color scheme…)
   storage: values to put in localStorage before the app starts, e.g. {'ad.text': 'hello'}
   init: a function, or [function, argument], to run in the page before the app starts
   prepare: a function that gets the Playwright context before the page opens, e.g. to change what the server sends */
async function openApp(app, { query = '', speech = true, context: options = {}, storage, init, prepare, path: page_ = '' } = {}) {
  const context = await app.browser.newContext(options);
  if (prepare) await prepare(context);
  if (speech) await context.addInitScript({ path: FAKE_SPEECH });
  if (storage) {
    await context.addInitScript(values => {
      if (sessionStorage.getItem('test-seeded')) return;   // only the first page load of a tab starts from these
      sessionStorage.setItem('test-seeded', '1');
      for (const key of Object.keys(values)) localStorage.setItem(key, JSON.stringify(values[key]));
    }, storage);
  }
  if (init) await (Array.isArray(init) ? context.addInitScript(init[0], init[1]) : context.addInitScript(init));
  const page = await context.newPage();
  const problems = watch(page);
  await page.goto(app.url + page_ + query);
  if (!page_) await page.waitForFunction(() => document.getElementById('version').textContent !== '');   // app.js has run
  return { context, page, problems };
}

/* The one thing a browser may say about the app. index.html asks Android browsers to make room for their on-screen
   keyboard with the viewport key interactive-widget. Safari does not know that key yet and reports it in its console
   every time the page loads, which changes nothing in Safari. Anything else it says is still a problem. */
const EXPECTED = ENGINE === 'webkit' ? ['error: Viewport argument key "interactive-widget" not recognized and ignored.'] : [];

/* Collects everything a page complains about: script errors, console errors and warnings, failed requests. */
function watch(page) {
  const problems = [];
  const note = problem => { if (!EXPECTED.includes(problem)) problems.push(problem); };
  page.on('pageerror', err => problems.push('error: ' + err.message));
  page.on('console', msg => { if (msg.type() === 'error' || msg.type() === 'warning') note(msg.type() + ': ' + msg.text()); });
  page.on('requestfailed', req => problems.push('failed: ' + req.url() + ' ' + (req.failure() ? req.failure().errorText : '')));
  page.on('response', res => { if (res.status() >= 400) problems.push(res.status() + ': ' + res.url()); });
  return problems;
}

/* The stand-in recognizer of a page. Each call waits until a session is open, because the app restarts the
   recognizer between phrases on phones and in Safari. */
function speech(page) {
  const ready = () => page.waitForFunction(() => window.__speech.active);
  return {
    async hear(text) { await ready(); await page.evaluate(t => window.__speech.hear(t), text); },
    async say(text) { await ready(); await page.evaluate(t => window.__speech.say(t), text); },
    async error(code) { await ready(); await page.evaluate(c => window.__speech.error(c), code); },
    async end() { await ready(); await page.evaluate(() => window.__speech.end()); },
    refuse(code) { return page.evaluate(c => { window.__speech.refuse = c; }, code); },
    mute(on) { return page.evaluate(m => { window.__speech.mute = m; }, on); },
    set(options) { return page.evaluate(o => { Object.assign(window.__speech, o); }, options); },
    ready,
    log() { return page.evaluate(() => window.__speech.log); },
    lang() { return page.evaluate(() => window.__speech.lang); },
    active() { return page.evaluate(() => window.__speech.active); },
  };
}

module.exports = { startApp, openApp, watch, speech, ENGINE, FAKE_SPEECH };
