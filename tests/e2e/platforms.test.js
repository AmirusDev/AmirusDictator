'use strict';
// The web app on the devices it has to work on: iPhone, Android, small screens, and Windows with the helper.
// Phones are emulated (screen, touch, user agent); what only a real phone can show is listed in the README.
const test = require('node:test');
const assert = require('node:assert/strict');
const { devices } = require('playwright');
const { startApp, openApp, speech, watch, ENGINE } = require('./helpers/app.js');
const { startFakeHelper } = require('./helpers/fake-helper.js');
const { becomes, matches, holds, pause } = require('./helpers/wait.js');
const { TIMING } = require('../../core/speech.js');

const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
/* Tests about the other systems name theirs too: the computer that runs the tests may itself be a Windows one. */
const OTHER_SYSTEMS = {
  Mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  Linux: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  ChromeOS: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
};
const noMobile = ENGINE === 'firefox' && 'Firefox cannot emulate a phone';
function phone(name) {
  const { defaultBrowserType, ...device } = devices[name];   // eslint-disable-line no-unused-vars
  return device;
}
/* Phones can share; desktop test browsers have no navigator.share. */
function fakeShare() {
  navigator.share = data => { window.__shared = data; return Promise.resolve(); };
}

let app;
test.before(async () => { app = await startApp(); });
test.after(async () => { await app.close(); });

async function open(t, options) {
  const opened = await openApp(app, options);
  t.after(() => opened.context.close());
  return opened;
}
const text = page => page.locator('#text').inputValue();
const status = page => page.locator('#status').textContent();
const notice = page => page.locator('#notice').evaluate(el => (el.hidden ? '' : el.textContent.trim()));
const box = async locator => {
  const b = await locator.boundingBox();
  return { top: b.y, bottom: b.y + b.height, left: b.x, right: b.x + b.width, width: b.width, height: b.height };
};
/* Nothing sticks out sideways, and the named controls are fully on screen. */
async function fits(page, selectors) {
  const view = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight, scroll: document.documentElement.scrollWidth }));
  assert.ok(view.scroll <= view.width, `the page is ${view.scroll}px wide on a ${view.width}px screen`);
  for (const selector of selectors) {
    const b = await box(page.locator(selector));
    assert.ok(b.left >= 0 && b.right <= view.width + 0.5 && b.top >= 0 && b.bottom <= view.height + 0.5,
      `${selector} is not fully on screen: ${JSON.stringify(b)} in ${view.width}x${view.height}`);
  }
}
const DOCK = ['#undo', '#clear', '#mic', '#copy', '#share', '#openSettings', '#lang'];
/* The fonts the browser really draws the words of an element with: the app's own, or those of the system by their
   names (Chromium only). */
async function drawnWith(page, selector) {
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('DOM.enable');
  await devtools.send('CSS.enable');
  const { root } = await devtools.send('DOM.getDocument');
  const { nodeId } = await devtools.send('DOM.querySelector', { nodeId: root.nodeId, selector });
  const { fonts } = await devtools.send('CSS.getPlatformFontsForNode', { nodeId });
  await devtools.detach();
  return [...new Set(fonts.map(font => (font.isCustomFont ? 'our own' : font.familyName)))];
}
/* Opens the settings and waits until the sheet has finished sliding in. */
async function openSettings(page, tap) {
  await (tap ? page.locator('#openSettings').tap() : page.click('#openSettings'));
  await holds(() => page.locator('#settings').isVisible());
  await page.locator('#settings').evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  return box(page.locator('#settings'));
}

test('iPhone: one phrase per session, Share instead of Save, and the iPhone instructions first', { skip: noMobile }, async t => {
  const { page, problems } = await open(t, { context: phone('iPhone 14'), init: fakeShare });
  const voice = speech(page);
  await fits(page, DOCK);
  assert.equal(await page.locator('#shareLabel').textContent(), 'Share');
  for (const id of ['#mic', '#undo', '#clear', '#copy', '#share', '#openSettings']) {
    const b = await box(page.locator(id));
    assert.ok(b.width >= 44 && b.height >= 44, `${id} is big enough for a finger (${b.width}x${b.height})`);
  }
  assert.ok(parseFloat(await page.locator('#text').evaluate(el => getComputedStyle(el).fontSize)) >= 16, 'text boxes under 16px make iPhone zoom the page');

  await page.locator('#mic').tap();
  await becomes(() => status(page), 'Listening · বাংলা');
  await voice.say('প্রথম');
  await voice.say('দ্বিতীয়');   // Apple ends the session after each phrase: the app must have opened a new one
  await becomes(() => text(page), 'প্রথম। দ্বিতীয়।');
  const starts = async () => (await voice.log()).filter(entry => entry.call === 'start');
  await holds(async () => (await starts()).length >= 3, 'a new session after every phrase');
  assert.ok((await starts()).every(entry => entry.continuous === false), 'never the continuous mode');
  await page.locator('#mic').tap();
  await becomes(() => status(page), 'Ready');

  await page.locator('#share').tap();
  await becomes(() => page.evaluate(() => window.__shared), { text: 'প্রথম। দ্বিতীয়।' });

  const panel = await openSettings(page, true);
  assert.ok(panel.left >= 0 && panel.right <= 390.5 && panel.bottom <= 664.5, 'the settings sheet fits the screen: ' + JSON.stringify(panel));
  assert.deepEqual(await page.locator('#appsHere .card').evaluateAll(cards => cards.map(card => card.dataset.platform)), ['ios']);
  assert.ok(await page.locator('#rowAutoCopy').isHidden(), 'Safari cannot copy without a tap');
  assert.deepEqual(problems, []);
});

test('iPhone: Apple refusing to listen is explained in Apple terms', { skip: noMobile }, async t => {
  const { page } = await open(t, { context: phone('iPhone 14') });
  const voice = speech(page);
  await voice.refuse('service-not-allowed');
  await page.locator('#mic').tap();
  await matches(() => notice(page), /^Apple’s speech service would not start\. In Settings, check that General › Keyboard › Enable Dictation is on, and try English/);
  await page.locator('#noticeClose').tap();

  await voice.refuse('language-not-supported');
  await page.locator('#mic').tap();
  await matches(() => notice(page), /^Apple’s speech service does not offer Bengali \(bn-BD\) on this device\. Switch to English/);

  await voice.refuse('not-allowed');
  await page.locator('#mic').tap();
  await matches(() => notice(page), /^The microphone is not allowed for this site\. In Safari/);
});

test('iPhone: another browser, or the browser inside another app, is sent to Safari', { skip: noMobile }, async t => {
  const others = {
    'Chrome on iPhone': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0.0.0 Mobile/15E148 Safari/604.1',
    // A link opened inside Instagram, Facebook and the like: Apple's web view, which does not call itself Safari.
    'inside another app': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 350.0.0.0.0 (iPhone15,2; iOS 18_0; en_US; en; scale=3.00; 1179x2556; 0)',
  };
  for (const [name, userAgent] of Object.entries(others)) {
    const { page } = await open(t, { context: { ...phone('iPhone 14'), userAgent } });
    await speech(page).refuse('service-not-allowed');
    await page.locator('#mic').tap();
    await matches(() => notice(page), /^On iPhone and iPad, voice typing works in Safari only\. Open this page in Safari\.$/, name);
  }
});

/* A web app opened from its Home Screen icon. */
function fromHomeScreen() {
  Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });
}

test('iPhone, opened from the Home Screen: a recognizer that never answers is given up on, with the way to Safari', { skip: noMobile }, async t => {
  const { page } = await open(t, { context: phone('iPhone 14'), init: fromHomeScreen });
  const voice = speech(page);
  await voice.mute(true);   // Apple's recognizer there: it accepts the start and then does nothing at all
  await page.locator('#mic').tap();
  await becomes(() => status(page), 'Listening · বাংলা');
  await pause(6500);
  assert.equal(await notice(page), '', 'it gets a few seconds: the user may be answering the microphone question');
  await pause(1200);
  await matches(() => notice(page), /^Voice typing could not start from the Home Screen icon\. On iPhone and iPad it usually works in Safari only: open 127\.0\.0\.1:\d+\/AmirusDictator\/ in Safari\. For an icon that opens Safari, remove this one and add it again/);
  await becomes(() => status(page), 'Ready');
  assert.equal(await page.locator('#mic').getAttribute('aria-pressed'), 'false');

  // Where Apple does let it run from the Home Screen, it simply works.
  await voice.mute(false);
  await page.locator('#mic').tap();
  await voice.say('কাজ করছে');
  await becomes(() => text(page), 'কাজ করছে।');
  assert.equal(await notice(page), '', 'and the old message is gone');
});

test('iPhone, opened from the Home Screen: a refusal is explained the same way', { skip: noMobile }, async t => {
  const { page } = await open(t, { context: phone('iPhone 14'), init: fromHomeScreen });
  await speech(page).refuse('service-not-allowed');
  await page.locator('#mic').tap();
  await matches(() => notice(page), /^Voice typing could not start from the Home Screen icon\./);
});

test('iPhone, in Safari itself: a slow start is waited for, however long the microphone question stays open', { skip: noMobile }, async t => {
  const { page } = await open(t, { context: phone('iPhone 14') });
  const voice = speech(page);
  await voice.mute(true);
  await page.locator('#mic').tap();
  await becomes(() => status(page), 'Listening · বাংলা');
  await pause(9500);
  assert.equal(await notice(page), '');
  assert.equal(await status(page), 'Listening · বাংলা');
});

test('iPhone: when the keyboard covers the page, the app shrinks to what is visible', { skip: noMobile }, async t => {
  const { page } = await open(t, {
    context: phone('iPhone 14'),
    // iOS does not resize the page for its keyboard; it only reports a smaller "visual viewport". Do the same.
    init: () => {
      let covered = 0;
      const view = new EventTarget();
      for (const key of ['offsetTop', 'offsetLeft', 'pageTop', 'pageLeft']) view[key] = 0;
      view.scale = 1;
      Object.defineProperty(view, 'width', { get: () => window.innerWidth });
      Object.defineProperty(view, 'height', { get: () => window.innerHeight - covered });
      Object.defineProperty(window, 'visualViewport', { get: () => view, configurable: true });
      window.__keyboard = height => { covered = height; view.dispatchEvent(new Event('resize')); };
    },
  });
  const height = await page.evaluate(() => window.innerHeight);
  await page.evaluate(() => window.__keyboard(336));
  await holds(() => page.evaluate(() => document.documentElement.classList.contains('kb')));
  const visible = height - 336;
  assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--app-h')), visible + 'px');
  for (const id of ['#mic', '#text', '#lang']) {
    const b = await box(page.locator(id));
    assert.ok(b.top >= 0 && b.bottom <= visible + 0.5, `${id} stays above the keyboard (${b.top}–${b.bottom} of ${visible})`);
  }
  await page.evaluate(() => window.__keyboard(0));
  await holds(() => page.evaluate(() => !document.documentElement.classList.contains('kb')));
  assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--app-h')), '');
});

test('zooming in with two fingers does not switch to the compact layout', { skip: noMobile }, async t => {
  const { page } = await open(t, {
    context: phone('iPhone 14'),
    // A pinch zoom leaves the page as it is and only reports a smaller "visual viewport" with a scale. Do the same.
    // Safari, unlike Chrome, also reports the window itself as that much smaller (__pinch(2, true)).
    init: () => {
      let scale = 1, windowToo = false;
      const full = Object.getOwnPropertyDescriptor(window, 'innerHeight').get.bind(window);
      const view = new EventTarget();
      for (const key of ['offsetTop', 'offsetLeft', 'pageTop', 'pageLeft']) view[key] = 0;
      Object.defineProperty(view, 'scale', { get: () => scale });
      Object.defineProperty(view, 'width', { get: () => window.innerWidth / scale });
      Object.defineProperty(view, 'height', { get: () => full() / scale });
      Object.defineProperty(window, 'visualViewport', { get: () => view, configurable: true });
      Object.defineProperty(window, 'innerHeight', { get: () => (windowToo ? full() / scale : full()), configurable: true });
      window.__pinch = (factor, shrinkWindow) => { scale = factor; windowToo = !!shrinkWindow; view.dispatchEvent(new Event('resize')); };
    },
  });
  const look = () => page.evaluate(() => [document.documentElement.className.replace(/\s+/g, ' ').trim(), document.getElementById('mic').offsetHeight]);
  const before = await look();
  await page.evaluate(() => window.__pinch(2));
  await pause(100);
  assert.deepEqual(await look(), before, 'someone who zooms in to see better does not get smaller controls');
  await page.evaluate(() => window.__pinch(2, true));
  await pause(100);
  assert.equal(await page.evaluate(() => window.innerHeight < 400), true);
  assert.deepEqual(await look(), before, 'nor in Safari, where the window itself counts as smaller while zoomed in');
});

test('Android: one phrase per session, Share, and the Android app first', { skip: noMobile }, async t => {
  const { page, problems } = await open(t, { context: phone('Pixel 7'), init: fakeShare });
  const voice = speech(page);
  await fits(page, DOCK);
  await page.locator('#mic').tap();
  await voice.say('এক');
  await voice.say('দুই');
  await becomes(() => text(page), 'এক। দুই।');
  assert.ok((await voice.log()).filter(entry => entry.call === 'start').every(entry => entry.continuous === false));
  assert.equal(await page.locator('#shareLabel').textContent(), 'Share');
  await page.locator('#mic').tap();
  await page.locator('#openSettings').tap();
  assert.deepEqual(await page.locator('#appsHere .card').evaluateAll(cards => cards.map(card => card.dataset.platform)), ['android']);
  assert.deepEqual(problems, []);
});

for (const [name, viewport] of [['a small phone', { width: 320, height: 568 }], ['a phone on its side', { width: 740, height: 360 }], ['a tablet', { width: 820, height: 1180 }], ['a wide desktop', { width: 1920, height: 1080 }]]) {
  test(`everything fits on ${name} (${viewport.width}x${viewport.height})`, async t => {
    const { page } = await open(t, { context: { viewport }, storage: { 'ad.text': 'আমি ভাত খাই। '.repeat(60) } });
    await fits(page, DOCK);
    await page.click('#mic');
    await speech(page).hear('অনেক লম্বা একটা বাক্য যেটা এখনো শেষ হয়নি এবং চলতেই থাকছে চলতেই থাকছে');
    await fits(page, DOCK);
    await page.click('#mic');
    const panel = await openSettings(page);
    assert.ok(panel.left >= -0.5 && panel.right <= viewport.width + 0.5 && panel.bottom <= viewport.height + 0.5, 'the settings sheet fits: ' + JSON.stringify(panel));
    await fits(page, ['#closeSettings']);
  });
}

test('the mic window (?mini=1) is only the mic', async t => {
  // (Without the helper: on Windows the window would look for it. The tests with the helper are further down.)
  const { page, problems } = await open(t, { query: '?mini=1', context: { userAgent: OTHER_SYSTEMS.Linux, viewport: { width: 340, height: 168 } } });
  assert.equal(await page.title(), 'Amirus Dictator Mic', 'the Windows helper finds its window by this title');
  assert.ok(await page.locator('#fm').isVisible());
  assert.ok(await page.locator('#mic').isHidden() && await page.locator('#text').isHidden());
  await fits(page, ['#fm', '#fl']);
  await page.click('#fm');
  await becomes(() => page.locator('#fs').textContent(), 'Listening · বাংলা');
  await speech(page).say('কিছু কথা');
  await page.click('#fl');
  await becomes(() => page.locator('#fs').textContent(), 'Listening · English');
  assert.equal(await page.locator('#fl').textContent(), 'Switch to বাংলা');
  await page.click('#fm');
  await becomes(() => page.locator('#fs').textContent(), 'Ready');
  assert.equal(await page.evaluate(() => localStorage.getItem('ad.text')), null, 'the mic window keeps no text of its own');
  assert.deepEqual(problems, []);
});

test('Windows helper', async t => {
  const helper = await startFakeHelper();
  if (!helper) { t.skip('port 48219 is in use: the real helper is running on this computer'); return; }
  t.after(() => helper.close());
  const windows = { userAgent: WINDOWS };

  await t.test('the mic window types what is said into the other app, word by word', async t => {
    helper.forget();
    const { page } = await open(t, { query: '?mini=1', context: windows });
    const voice = speech(page);
    await holds(() => helper.listeners === 1);
    assert.equal(helper.requests[0].path, '/events?mini=1');
    helper.press('toggle');   // the hotkey that opened the window also starts the mic
    await becomes(() => page.locator('#fs').textContent(), 'Listening · বাংলা');
    await becomes(() => helper.sent('/state?mini=1'), ['on']);

    for (const heard of ['আমি', 'আমি ভাত', 'আমি ভাত খাই', 'আমি ভাত খাই রোজ', 'আমি ভাত খাই রোজ সকালে', 'আমি ভাত খাই রোজ সকালে']) await voice.hear(heard);
    await holds(() => helper.sent('/type').length >= 1, 'words are typed while the sentence is still being spoken');
    await voice.say('আমি ভাত খাই রোজ সকালে');
    await becomes(() => helper.sent('/type').join(''), 'আমি ভাত খাই রোজ সকালে।');
    assert.ok(helper.sent('/type').length >= 2, 'in more than one piece');

    helper.press('lang');
    await becomes(() => page.locator('#fs').textContent(), 'Listening · English');
    await voice.say('second sentence');
    await becomes(() => helper.sent('/type').join(''), 'আমি ভাত খাই রোজ সকালে। Second sentence.');

    helper.press('toggle');
    await becomes(() => page.locator('#fs').textContent(), 'Ready');
    await becomes(() => helper.sent('/state?mini=1'), ['on', 'off']);
  });

  await t.test('the hotkey pressed twice in the middle of a sentence types nothing twice', async t => {
    helper.forget();
    const { page } = await open(t, { query: '?mini=1', context: windows });
    const voice = speech(page);
    await holds(() => helper.listeners === 1);
    helper.press('toggle');
    await voice.set({ slow: 400 });
    for (const heard of ['আমি', 'আমি ভাত', 'আমি ভাত খাই', 'আমি ভাত খাই রোজ', 'আমি ভাত খাই রোজ সকালে', 'আমি ভাত খাই রোজ সকালে']) await voice.hear(heard);
    await holds(() => helper.sent('/type').length >= 1);
    helper.press('toggle');
    helper.press('toggle');
    await becomes(() => helper.sent('/state?mini=1'), ['on', 'off', 'on']);
    await becomes(() => helper.sent('/type').join(''), 'আমি ভাত খাই রোজ সকালে।');
    await voice.say('তারপর ঘুমাই');
    await becomes(() => helper.sent('/type').join(''), 'আমি ভাত খাই রোজ সকালে। তারপর ঘুমাই।');
  });

  await t.test('with live typing off, each phrase is typed when it is finished', async t => {
    helper.forget();
    const { page } = await open(t, { query: '?mini=1', context: windows, storage: { 'ad.settings': { liveType: false } } });
    const voice = speech(page);
    await holds(() => helper.listeners === 1);
    helper.press('toggle');
    await becomes(() => helper.sent('/state?mini=1'), ['on']);
    for (const heard of ['আমি', 'আমি ভাত', 'আমি ভাত খাই', 'আমি ভাত খাই', 'আমি ভাত খাই']) await voice.hear(heard);
    await voice.say('আমি ভাত খাই');
    await becomes(() => helper.sent('/type'), ['আমি ভাত খাই।']);
  });

  await t.test('a failure in the mic window is reported, so the helper keeps the window up to be read', async t => {
    helper.forget();
    const { page } = await open(t, { query: '?mini=1', context: { userAgent: WINDOWS, viewport: { width: 340, height: 168 } } });
    const voice = speech(page);
    await holds(() => helper.listeners === 1);
    await voice.refuse('not-allowed');
    helper.press('toggle');
    await becomes(() => helper.sent('/state?mini=1').slice(-1), ['error']);
    assert.equal(await page.locator('#fs').textContent(), 'Needs attention');
    await matches(() => page.locator('#fi').textContent(), /^The microphone is blocked/);
    // The strip holds two lines of the helper's small window. A message is longer: it is read from its first
    // words, which say what happened, and the whole of it is a tooltip.
    const strip = await page.locator('#fi').evaluate(el => {
      const box = el.getBoundingClientRect(), words = el.firstChild, range = document.createRange();
      const shown = at => {
        range.setStart(words, at);
        range.setEnd(words, at + 1);
        const letter = range.getBoundingClientRect(), middle = (letter.top + letter.bottom) / 2;
        return middle > box.top && middle < box.bottom;
      };
      return { first: shown(0), last: shown(words.length - 1), title: el.title, text: el.textContent };
    });
    assert.deepEqual([strip.first, strip.last, strip.title], [true, false, strip.text]);
    helper.press('lang');
    await becomes(() => page.locator('#fl').textContent(), 'Switch to বাংলা');
    assert.equal(await page.locator('#fs').textContent(), 'Needs attention', 'switching language leaves the message up');
    // Starting again clears it.
    await voice.refuse('');
    helper.press('toggle');
    await becomes(() => page.locator('#fs').textContent(), 'Listening · English');
    assert.deepEqual(await page.locator('#fi').evaluate(el => [el.textContent, el.title, el.classList.contains('note')]), ['', '', false]);
    await voice.hear('some words');
    await becomes(() => page.locator('#fi').textContent(), 'some words');
  });

  await t.test('from the full page: connects when "Type into other apps" is on, and says so', async t => {
    helper.forget();
    const { page } = await open(t, { context: windows, storage: { 'ad.settings': { typeOut: true } } });
    const voice = speech(page);
    await holds(() => helper.listeners === 1);
    assert.equal(helper.requests[0].path, '/events');
    await becomes(() => helper.sent('/state'), ['off']);
    await page.click('#openSettings');
    assert.equal(await page.locator('#helperStatus').textContent(), 'Helper connected');
    assert.ok(await page.locator('#winSwitches').isVisible());
    await page.click('#closeSettings');

    helper.press('toggle');   // Ctrl+Alt+D
    await becomes(() => status(page), 'Listening · বাংলা · typing into other apps');
    await becomes(() => helper.sent('/state'), ['off', 'on']);
    // The page itself has the cursor, so the words are written here and nothing is typed elsewhere.
    await voice.say('এই পাতায়');
    await becomes(() => text(page), 'এই পাতায়।');
    await pause(150);
    assert.deepEqual(helper.sent('/type'), []);
    helper.press('toggle');
    await becomes(() => helper.sent('/state'), ['off', 'on', 'off']);
  });

  await t.test('"Type into other apps" switched in one tab reaches the other open tabs', async t => {
    helper.forget();
    const { page, context } = await open(t, { context: windows, storage: { 'ad.settings': { typeOut: true } } });
    const other = await context.newPage();
    await other.goto(app.url);
    await holds(() => helper.listeners === 2, 'both tabs are connected');
    // The helper's mic window is open as well. It is connected whatever the switch says.
    const mic = await context.newPage();
    await mic.goto(app.url + '?mini=1');
    await holds(() => helper.listeners === 3);
    await page.bringToFront();
    await page.click('#openSettings');
    await page.locator('[data-key="typeOut"]').uncheck();
    await holds(() => helper.listeners === 1, 'both let go of the helper');
    assert.equal(await other.locator('#helperStatus').textContent(), 'Off');
    await page.locator('[data-key="typeOut"]').check();
    await holds(() => helper.listeners === 3, 'and both connect again');
    await becomes(() => other.locator('#helperStatus').textContent(), 'Helper connected');
    await pause(200);
    assert.equal(helper.requests.filter(r => r.path === '/events?mini=1').length, 1,
      'the mic window kept its one connection: the helper takes a new one for a newly opened window');
  });

  await t.test('the mic button opens the always-on-top mic window', { skip: ENGINE !== 'chromium' && 'only Chromium has always-on-top windows' }, async t => {
    helper.forget();
    const { page, context } = await open(t, { context: windows, storage: { 'ad.settings': { typeOut: true, theme: 'dark' } } });
    await holds(() => helper.listeners === 1);
    const [floating] = await Promise.all([context.waitForEvent('page'), page.click('#mic')]);
    const problems = watch(floating);
    await becomes(() => floating.locator('#fs').textContent(), 'Listening · বাংলা');
    assert.equal(await floating.locator('html').getAttribute('data-theme'), 'dark');
    const look = (frame, selector) => frame.locator(selector).evaluate(el => {
      const style = getComputedStyle(el);
      return [style.width, style.borderRadius, style.backgroundColor, style.fontFamily];
    });
    assert.equal((await look(floating, '#fm'))[0], '64px');
    assert.equal((await look(floating, 'body'))[2], (await look(page, 'body'))[2], 'the colors of the page');
    assert.equal((await look(floating, 'body'))[3], (await look(page, 'body'))[3], 'and its fonts');
    await becomes(() => drawnWith(floating, '#fs'), ['our own'], 'which its words are really drawn with');
    assert.deepEqual(await floating.evaluate(() => performance.getEntriesByType('resource').map(file => file.name).filter(name => name.endsWith('.css'))), [],
      'it has its looks from the page: the service worker does not serve this window, and the server may be slow');
    assert.equal(await floating.title(), 'Amirus Dictator');
    await speech(floating).ready();   // the little window listens itself, so it keeps going behind other apps
    assert.equal(await speech(page).active(), false);
    await floating.locator('#fl').click();
    await becomes(() => floating.locator('#fs').textContent(), 'Listening · English');
    await floating.locator('#fm').click();
    await becomes(() => floating.locator('#fs').textContent(), 'Ready');
    await becomes(() => status(page), 'Ready');
    assert.deepEqual(problems, []);
    // Closing the little window while it listens turns the mic off.
    await floating.locator('#fm').click();
    await becomes(() => status(page), 'Listening · English · typing into other apps');
    await floating.close();
    await becomes(() => status(page), 'Ready');
  });

  await t.test('a dictation after the always-on-top mic window was closed begins a new text', { skip: ENGINE !== 'chromium' && 'only Chromium has always-on-top windows' }, async t => {
    helper.forget();
    const { page, context } = await open(t, {
      context: windows, storage: { 'ad.settings': { typeOut: true, lang: 'en' } },
      init: () => { window.Document.prototype.hasFocus = () => false; },   // another app has the cursor
    });
    await holds(() => helper.listeners === 1);
    for (const [said, typed] of [['hello there', 'Hello there.'], ['how are you', 'How are you?']]) {
      helper.forget();
      const [floating] = await Promise.all([context.waitForEvent('page'), page.click('#mic')]);
      await speech(floating).set({ slow: 500 });
      await speech(floating).say(said);
      await becomes(() => helper.sent('/type').join(''), typed);
      await floating.close();   // before its recognizer has said that it has ended, which it never will
      await becomes(() => status(page), 'Ready');
      await pause(TIMING.stopGrace + 200);
    }
  });

  await t.test('other systems never call the helper', async t => {
    helper.forget();
    for (const [system, userAgent] of Object.entries(OTHER_SYSTEMS)) {
      const { page } = await open(t, { context: { userAgent }, storage: { 'ad.settings': { typeOut: true } } });
      await page.click('#openSettings');
      await page.locator('#appsElsewhere summary').click();
      assert.ok(await page.locator('#winSwitches').isHidden(), system);
      await pause(200);
      assert.deepEqual(helper.requests, [], system);
    }
  });
});

test('Windows without the helper running: the page says how to start it', async t => {
  const helper = await startFakeHelper();
  if (!helper) { t.skip('port 48219 is in use: the real helper is running on this computer'); return; }
  await helper.close();   // the port is known to be free now
  const { page } = await open(t, { context: { userAgent: WINDOWS }, storage: { 'ad.settings': { typeOut: true } } });
  await page.click('#openSettings');
  await becomes(() => page.locator('#helperStatus').textContent(), 'Helper not running. Start AmirusDictatorHelper.exe');
  assert.deepEqual(await page.locator('#appsHere .card').evaluateAll(cards => cards.map(card => card.dataset.platform)), ['windows', 'extension']);
});
