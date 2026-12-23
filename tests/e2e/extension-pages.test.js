'use strict';
// The Chrome extension and what pages do while dictation is on: they go elsewhere, change their address, keep
// their text boxes in frames and components, scroll, and open dialogs.
// helpers/extension.js explains how the copy under test differs from the real one.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { launchExtension, EVERYWHERE, phase, listeningPages, listening, dictateInto } = require('./helpers/extension.js');
const { ENGINE } = require('./helpers/app.js');
const { becomes, matches, holds, pause } = require('./helpers/wait.js');

const skip = ENGINE !== 'chromium' && 'the extension is for Chromium browsers';
const PAGES = path.join(__dirname, 'pages');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.svg': 'image/svg+xml' };
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const html = body => `<!doctype html><html lang="en"><head><meta charset="utf-8"><link rel="icon" href="data:,"><title>Test page</title></head><body>${body}</body></html>`;

/* The test pages on a server of their own, as an ordinary site serves them (the browser may keep them for the
   Back button), plus a few addresses that answer slowly:
     /slow-image?ms=…   a picture that arrives after that long
     /slow-page?ms=…    a page with a text box (#area) that arrives after that long
     /slow-frame?ms=…   the same, for use in a frame
     /loading?ms=…      a page with a text box that shows at once and goes on loading for that long
     /with-frame?ms=…   a page with a text box and a frame that takes that long to arrive
   site.url is its address; site.other is the same server under its other name, which is another site to the
   browser and to the extension. */
async function startSite(t) {
  const open = new Set();
  const later = (ms, fn) => { const timer = setTimeout(() => { open.delete(timer); fn(); }, ms); open.add(timer); };
  const box = '<p><textarea id="area" rows="4" cols="40"></textarea></p>';
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const ms = Number(url.searchParams.get('ms')) || 0;
    const page = body => { res.writeHead(200, { 'Content-Type': TYPES['.html'] }); res.end(html(body)); };
    if (url.pathname === '/slow-image') { later(ms, () => { res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(PIXEL); }); return; }
    if (url.pathname === '/slow-page' || url.pathname === '/slow-frame') { later(ms, () => page(box)); return; }
    if (url.pathname === '/loading') { page(`${box}<img src="/slow-image?ms=${ms}" width="10" height="10" alt="">`); return; }
    if (url.pathname === '/with-frame') { page(`${box}<iframe src="/slow-frame?ms=${ms}" title="Slow"></iframe>`); return; }
    const file = path.join(PAGES, path.basename(url.pathname));
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404).end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => {
    open.forEach(clearTimeout);
    server.closeAllConnections();
    return new Promise(done => server.close(done));
  });
  const port = server.address().port;
  return { url: `http://127.0.0.1:${port}/`, other: `http://localhost:${port}/` };
}

/* A browser with the extension installed, and a page open in it. */
async function start(t, { page: name = 'fields.html', ...options } = {}) {
  const site = await startSite(t);
  const ext = await launchExtension(options);
  t.after(() => ext.close());
  const page = await ext.context.newPage();
  await page.goto(site.url + name);
  return { ext, page, site };
}
const value = (page, selector) => page.locator(selector).inputValue();
const shown = async (ext, page) => { const bar = await ext.bar(page); return !!bar && bar.shown; };
const note = async (ext, page) => { const bar = await ext.bar(page); return bar && bar.shown ? bar.note : null; };
/* Is the recognizer listening? (Once dictation is over, the page it lives in is closed.) */
const hears = async ext => { const now = await ext.speechStatus(); return !!(now && now.active); };
/* What the extension remembers about where the words go. */
const aim = async ext => { const state = await ext.state(); return { hasTarget: state.hasTarget, waiting: state.waiting.length }; };

/* ---------- the page goes somewhere else ---------- */

test('going to another site turns the microphone off at once, however long the new page takes to load', { skip }, async t => {
  // The real thing: a press of the toolbar button, and no access to any page beyond what that press gives.
  const { ext, page, site } = await start(t, { hosts: [], realButton: true });
  await page.click('#area');
  await ext.pressRealButton(page);
  await listening(ext);
  await ext.speech('say', 'প্রথম পাতায়');
  await becomes(() => value(page, '#area'), 'প্রথম পাতায়।');

  await page.goto(site.other + 'loading?ms=6000', { waitUntil: 'domcontentloaded' });
  const left = Date.now();
  await becomes(() => phase(ext), 'idle', 'the extension may not be on the new page, so nothing may listen there');
  assert.ok(Date.now() - left < 3000, `the microphone went off ${Date.now() - left} ms after the page was left`);
  assert.equal(await page.evaluate(() => document.readyState), 'interactive', 'while the new page was still loading');
  await becomes(() => hears(ext), false);
  assert.equal(await ext.inWorker(() => chrome.action.getTitle({})), 'Start dictation');
});

test('with the access of one press: a reload and another page of the same site carry on', { skip }, async t => {
  const { ext, page, site } = await start(t, { hosts: [], realButton: true });
  await page.click('#area');
  await ext.pressRealButton(page);
  await listening(ext);

  await page.reload();
  await becomes(() => note(ext, page), 'Click into a text box');
  await page.click('#area');
  await ext.speech('say', 'আবার একই পাতা');
  await becomes(() => value(page, '#area'), 'আবার একই পাতা।');

  // The bar is there as soon as the new page shows, not only when it has finished loading.
  await page.goto(site.url + 'loading?ms=4000', { waitUntil: 'domcontentloaded' });
  await becomes(() => shown(ext, page), true);
  assert.equal(await page.evaluate(() => document.readyState), 'interactive');
  assert.equal(await phase(ext), 'live');
  await page.click('#area');
  await ext.speech('say', 'একই সাইটের পাতা');
  await becomes(() => value(page, '#area'), 'একই সাইটের পাতা।');
  await page.waitForLoadState('load');
  await pause(300);
  await becomes(() => note(ext, page), 'Listening…', 'the end of the loading changes nothing');
  assert.deepEqual(await aim(ext), { hasTarget: true, waiting: 0 });
});

test('a page that changes its address without loading another page keeps its text box', { skip }, async t => {
  const { ext, page } = await start(t);
  await dictateInto(ext, page, '#area');
  const changes = [
    () => window.history.pushState({}, '', '?step=2'),
    () => window.history.replaceState({}, '', '?q=dhaka'),
    () => { location.hash = '#part'; },
    () => window.history.back(),
  ];
  for (const change of changes) {
    await page.evaluate(change);
    await pause(500);   // Chrome reports it to the extension as a page that loads and has finished loading
    assert.deepEqual(await aim(ext), { hasTarget: true, waiting: 0 }, `after ${change}`);
    assert.equal(await note(ext, page), 'Listening…', `after ${change}`);
    await ext.speech('hear', 'শুনছি');
    await becomes(async () => (await ext.bar(page)).heard, 'শুনছি', `the words being heard show after ${change}`);
    await ext.speech('say', 'শুনছি');
  }
  await becomes(() => value(page, '#area'), 'শুনছি। শুনছি। শুনছি। শুনছি।');

  // The same with the cursor in a text box inside a frame.
  const inner = page.frameLocator('#frame').locator('#inner');
  await inner.click();
  await ext.speech('say', 'ফ্রেমে লিখছি');
  await becomes(() => inner.inputValue(), 'ফ্রেমে লিখছি।');
  await page.evaluate(() => window.history.replaceState({}, '', '?q=sylhet'));
  await pause(500);
  await ext.speech('say', 'আরও কথা');
  await becomes(() => inner.inputValue(), 'ফ্রেমে লিখছি। আরও কথা।');
  assert.deepEqual(await aim(ext), { hasTarget: true, waiting: 0 });
});

test('a frame that is slow to arrive does not hold up the start', { skip }, async t => {
  const { ext, page, site } = await start(t);
  await page.goto(site.url + 'with-frame?ms=5000', { waitUntil: 'domcontentloaded' });
  await page.click('#area');
  const pressed = Date.now();
  await ext.pressButton(page);
  await becomes(() => phase(ext), 'live');
  assert.ok(Date.now() - pressed < 2500, `dictation was on ${Date.now() - pressed} ms after the press`);
  await ext.speech('say', 'ফ্রেম এখনো আসেনি');
  await becomes(() => value(page, '#area'), 'ফ্রেম এখনো আসেনি।');

  // The frame is reached once it is there.
  const inner = page.frameLocator('iframe').locator('#area');
  await inner.click({ timeout: 10000 });
  await ext.speech('say', 'ফ্রেম এসেছে');
  await becomes(() => inner.inputValue(), 'ফ্রেম এসেছে।');
});

test('with "Allow on all websites": Stop is obeyed at once while a new tab is still waiting for its page', { skip }, async t => {
  const { ext, page, site } = await start(t, { hosts: EVERYWHERE });
  await page.evaluate(url => {
    const link = document.createElement('a');
    Object.assign(link, { id: 'link', href: url, target: '_blank', textContent: 'A link that opens in a new tab' });
    document.body.prepend(link);
  }, site.other + 'slow-page?ms=8000');   // (a tab for a page of the same site would be within reach at once)
  await dictateInto(ext, page, '#area');
  await page.click('#link', { noWaitAfter: true });
  await pause(1000);
  const pressed = Date.now();
  // (Not ext.pressButton, and no waiting for the new tab: Playwright has no page to give until one has arrived.)
  await ext.inWorker(async () => { chrome.action.onClicked.dispatch((await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]); });
  await becomes(() => phase(ext), 'idle');
  assert.ok(Date.now() - pressed < 3000, `the microphone went off ${Date.now() - pressed} ms after the press`);
  await becomes(() => hears(ext), false);
});

test('Back to a page that was left while dictating: its bar does not come back saying "Listening…"', { skip }, async t => {
  const { ext, page, site } = await start(t, { backForwardCache: true });
  await page.evaluate(() => { window.addEventListener('pageshow', event => { window.cameBack = event.persisted; }); });
  await dictateInto(ext, page, '#area');
  await becomes(() => note(ext, page), 'Listening…');

  // Another site, where the extension may not follow: dictation is over.
  await page.goto(site.other + 'chat.html');
  await becomes(() => phase(ext), 'idle');
  await page.goBack({ waitUntil: 'commit' });
  await becomes(() => page.evaluate(() => window.cameBack), true, 'the browser brought the page back as it was left');
  await pause(500);
  assert.equal(await shown(ext, page), false, 'no bar that says the microphone is on');
  assert.equal(await phase(ext), 'idle');

  // Left for a page of the same site, where dictation carries on, and back: it carries on here again.
  await dictateInto(ext, page, '#area');
  await page.goto(site.url + 'chat.html');
  await becomes(() => shown(ext, page), true);
  assert.equal(await phase(ext), 'live');
  await page.goBack({ waitUntil: 'commit' });
  await becomes(() => page.evaluate(() => window.cameBack), true);
  await becomes(() => note(ext, page), 'Listening…', 'the cursor is still in the text box of the page that came back');
  await ext.speech('say', 'ফিরে এসেছি');
  await becomes(() => value(page, '#area'), 'ফিরে এসেছি।');
  await ext.clickBar(page, 'stop');
  await becomes(() => phase(ext), 'idle');
  await becomes(() => shown(ext, page), false);
});

test('documents that are not web pages (a feed, a picture): the popup says dictation cannot type there, and nothing listens', { skip }, async t => {
  const { ext, page, site } = await start(t);
  const popup = () => ext.inWorker(async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return (await chrome.action.getPopup({ tabId: tab.id })).replace(/^.*\//, '');
  });
  for (const name of ['feed.xml', 'picture.svg']) {
    await page.goto(site.url + name);
    await becomes(popup, '', name);
    await ext.pressButton(page);
    await becomes(popup, 'blocked.html', name);
    assert.equal(await phase(ext), 'idle', name);
    assert.equal(await listeningPages(ext), 0, name);
  }
});

/* ---------- where the words go ---------- */

test('a frame that is a text box (the classic kind of editor) takes the words only while the cursor is in it', { skip }, async t => {
  const { ext, page } = await start(t, { page: 'frame-editor.html' });
  const editor = page.frameLocator('#editor').locator('body');
  // The cursor is in a password box, and the editor has never been clicked.
  await dictateInto(ext, page, '#secret');
  await becomes(() => note(ext, page), 'Click into a text box');
  await ext.speech('say', 'গোপন কথা');
  await becomes(() => note(ext, page), 'Click into a text box to place your words');
  assert.equal(await editor.innerText(), '', 'nothing went into the editor that the user never clicked');
  assert.equal(await value(page, '#secret'), '');

  // Clicked into, it is the text box, and gets what waited.
  await editor.click();
  await becomes(() => editor.innerText(), 'গোপন কথা।');
  await becomes(() => note(ext, page), 'Listening…');
  await ext.speech('say', 'এডিটরে লিখছি');
  await becomes(() => editor.innerText(), 'গোপন কথা। এডিটরে লিখছি।');

  // The cursor leaves it for a button, then for the password box: the words wait again.
  await page.click('#like');
  await becomes(() => note(ext, page), 'Click into a text box');
  await ext.speech('say', 'বোতামে থাকা অবস্থায়');
  await page.click('#secret');
  await ext.speech('say', 'পাসওয়ার্ড বাক্সে থাকা অবস্থায়');
  await becomes(async () => (await aim(ext)).waiting, 2);
  assert.equal(await editor.innerText(), 'গোপন কথা। এডিটরে লিখছি।', 'the editor that was left gets no more');
  assert.equal(await value(page, '#secret'), '');
  await page.click('#area');
  await becomes(() => value(page, '#area'), 'বোতামে থাকা অবস্থায়। পাসওয়ার্ড বাক্সে থাকা অবস্থায়।');
});

test('with "Allow on all websites": a frame from another site that only claims to have the cursor is offered no words', { skip }, async t => {
  const { ext, page } = await start(t, { page: 'frame-editor.html?other', hosts: EVERYWHERE });
  const greedy = () => page.frames().find(frame => frame.url().includes('frame-body.html'));
  await holds(() => greedy(), 'the frame from the other site is there');
  await dictateInto(ext, page, '#area');
  await ext.speech('say', 'নোটে লিখছি');
  await becomes(() => value(page, '#area'), 'নোটে লিখছি।');

  await page.click('#like');
  await becomes(() => note(ext, page), 'Click into a text box');
  await pause(400);   // the frame repeats its claim ten times a second
  await ext.speech('say', 'কার্ডের নম্বর এক দুই তিন');
  await becomes(async () => (await aim(ext)).waiting, 1);
  assert.equal(await note(ext, page), 'Click into a text box to place your words');
  assert.deepEqual(await greedy().evaluate(() => window.offered), [], 'the frame was offered nothing');
  await page.click('#area');
  await becomes(() => value(page, '#area'), 'নোটে লিখছি। কার্ডের নম্বর এক দুই তিন।');
  assert.deepEqual(await greedy().evaluate(() => window.offered), []);
});

test('the right-click menu in a text box of another site\'s frame: the bar says why nothing can be typed there', { skip }, async t => {
  const { ext, page } = await start(t, { page: 'embed.html' });
  const other = () => page.frames().find(frame => frame.url().includes('frame.html'));
  await holds(() => other());
  await other().locator('#inner').click();
  await ext.pressMenu(page, other());
  await listening(ext);
  await matches(() => note(ext, page), /^This text box belongs to another site shown inside this page\. .*Allow on all websites/);
  assert.ok((await ext.bar(page)).at.settings, 'with a way to the settings');

  // The same when the menu is used while dictation is already on.
  await page.click('#own');
  await becomes(() => note(ext, page), 'Listening…');
  await other().locator('#inner').click();
  await ext.pressMenu(page, other());
  await matches(() => note(ext, page), /^This text box belongs to another site/);
});

test('a text box that gets the cursor without the page hearing of it is noticed, and words that waited keep their order', { skip }, async t => {
  const { ext, page } = await start(t, { page: 'shadow.html' });
  const box = page.locator('#open textarea');
  // The button and the text box of one component: going from one to the other makes no focus event in the page.
  await page.locator('#open button').click();
  await ext.pressButton(page);
  await listening(ext);
  await becomes(() => note(ext, page), 'Click into a text box');
  await ext.speech('say', 'প্রথম কথা');
  await becomes(async () => (await aim(ext)).waiting, 1);
  await box.click();
  await becomes(() => box.inputValue(), 'প্রথম কথা।', 'what waited is typed as soon as the user has clicked');
  await becomes(() => note(ext, page), 'Listening…');
  await ext.speech('say', 'দ্বিতীয় কথা');
  await becomes(() => box.inputValue(), 'প্রথম কথা। দ্বিতীয় কথা।');

  // The page moves the cursor by itself, without a click or a key: nothing tells the extension. The next
  // phrase finds the text box, behind the one that waited.
  await page.evaluate(() => { window.parts.open.box.value = ''; window.parts.open.button.focus(); });
  await page.locator('#open button').click();
  await becomes(() => note(ext, page), 'Click into a text box');
  await ext.speech('say', 'তৃতীয় কথা');
  await becomes(async () => (await aim(ext)).waiting, 1);
  await page.evaluate(() => window.parts.open.box.focus());
  await pause(300);
  assert.equal((await aim(ext)).waiting, 1, 'nobody has told the extension yet');
  await ext.speech('say', 'চতুর্থ কথা');
  await becomes(() => box.inputValue(), 'তৃতীয় কথা। চতুর্থ কথা।');
  await becomes(() => note(ext, page), 'Listening…');
  assert.deepEqual(await aim(ext), { hasTarget: true, waiting: 0 });

  // Something that turns into a text box when it is clicked: the cursor was there before.
  await page.click('#area');
  await page.click('#title', { delay: 120 });   // (held as long as a person holds a mouse button)
  await page.evaluate(() => { document.getElementById('title').textContent = ''; });
  await becomes(async () => (await aim(ext)).hasTarget, true);
  await ext.speech('say', 'শিরোনাম');
  await becomes(() => page.locator('#title').innerText(), 'শিরোনাম।');
});

test('a text box that a component keeps to itself (a closed shadow root) is typed into', { skip }, async t => {
  const { ext, page } = await start(t, { page: 'shadow.html' });
  const at = await page.evaluate(() => { const r = window.parts.closed.box.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await page.mouse.click(at.x, at.y);
  await ext.pressButton(page);
  await listening(ext);
  await becomes(() => note(ext, page), 'Listening…');
  await ext.speech('say', 'বন্ধ ঘরে লিখছি');
  await becomes(() => page.evaluate(() => window.parts.closed.box.value), 'বন্ধ ঘরে লিখছি।');
});

test('a part of a rich-text box that cannot be edited (a name chip) is left alone', { skip }, async t => {
  const { ext, page } = await start(t);
  await page.evaluate(() => {
    const rich = document.getElementById('rich');
    rich.innerHTML = 'Hello <span id="chip" contenteditable="false">@Rahim Uddin</span> there';
    Object.assign(document.getElementById('chip').style, { display: 'inline', margin: '0', padding: '0', border: '0' });   // not a box of its own
    window.changes = [];
    rich.addEventListener('input', event => window.changes.push(event.inputType));
  });
  await dictateInto(ext, page, '#rich');
  // The cursor is on the chip, where keys typed by hand do nothing.
  await page.evaluate(() => { window.getSelection().collapse(document.getElementById('chip').firstChild, 6); });
  await ext.speech('say', 'ভুল জায়গা নতুন লাইন আরও');
  await pause(500);
  assert.equal(await page.locator('#chip').innerText(), '@Rahim Uddin');
  assert.equal(await page.locator('#rich').innerText(), 'Hello @Rahim Uddin there');
  assert.deepEqual(await page.evaluate(() => window.changes), [], 'and the page is not told of a change that was not made');
  // Beside the chip, typing works as always.
  await page.evaluate(() => { const rich = document.getElementById('rich'); window.getSelection().collapse(rich.lastChild, rich.lastChild.length); });
  await ext.speech('say', 'ঠিক জায়গা');
  await becomes(() => page.locator('#rich').innerText(), 'Hello @Rahim Uddin there ঠিক জায়গা।');
});

test('a one-line rich-text box that refuses line breaks gets a space instead', { skip }, async t => {
  const { ext, page } = await start(t);
  await page.evaluate(() => {
    document.getElementById('rich').addEventListener('beforeinput', event => {
      if (event.inputType === 'insertLineBreak' || event.inputType === 'insertParagraph') event.preventDefault();
    });
  });
  await dictateInto(ext, page, '#rich');
  await ext.speech('say', 'প্রথম লাইন নতুন লাইন দ্বিতীয় লাইন');
  await becomes(() => page.locator('#rich').innerText(), 'প্রথম লাইন দ্বিতীয় লাইন।');
  await ext.speech('say', 'নতুন প্যারাগ্রাফ');
  await ext.speech('say', 'তৃতীয়');
  await becomes(() => page.locator('#rich').innerText(), 'প্রথম লাইন দ্বিতীয় লাইন। তৃতীয়।');
});

/* ---------- what the user sees ---------- */

/* Is the cursor of a rich-text box inside the visible part of that box and of the window? */
const cursorInView = (page, selector) => page.locator(selector).evaluate(el => {
  const range = window.getSelection().getRangeAt(0).cloneRange();
  range.collapse(false);
  const cursor = range.getClientRects()[0] || range.startContainer.parentElement.getBoundingClientRect();
  const box = el.getBoundingClientRect();
  return cursor.bottom <= Math.min(box.bottom, window.innerHeight) + 1 && cursor.top >= Math.max(box.top, 0) - 1;
});

test('what is dictated stays in view: the text box and the page scroll with it, as they do for typing', { skip }, async t => {
  const { ext, page } = await start(t);
  const lines = 'এক নতুন লাইন দুই নতুন লাইন তিন নতুন লাইন চার নতুন লাইন পাঁচ নতুন লাইন ছয় নতুন লাইন সাত নতুন লাইন আট নতুন লাইন নয় নতুন লাইন দশ';

  // A box of four lines.
  await dictateInto(ext, page, '#area');
  await ext.speech('say', lines);
  await becomes(() => page.locator('#area').evaluate(el => el.value.split('\n').length), 10);
  await holds(() => page.locator('#area').evaluate(el => el.scrollHeight > el.clientHeight && el.scrollTop + el.clientHeight >= el.scrollHeight - 2), 'the box shows its last line');

  // A one-line box with a long sentence.
  await page.click('#line');
  await ext.speech('say', 'এই বাক্যটি এক লাইনের বাক্সের চেয়ে অনেক লম্বা তাই এর শেষটা দেখাতে বাক্সটিকে ডান দিকে সরে যেতে হবে এবং আরও কিছু শব্দ যোগ করা হলো যাতে এটি যথেষ্ট লম্বা হয়');
  await holds(() => page.locator('#line').evaluate(el => el.scrollWidth > el.clientWidth && el.scrollLeft + el.clientWidth >= el.scrollWidth - 2), 'the box shows the end of the sentence');

  // Rich text in a box of fixed height.
  await page.evaluate(() => { Object.assign(document.getElementById('rich').style, { height: '80px', minHeight: '0', overflow: 'auto' }); });
  await page.click('#rich');
  await ext.speech('say', lines);
  await becomes(() => page.locator('#rich').innerText(), 'এক\nদুই\nতিন\nচার\nপাঁচ\nছয়\nসাত\nআট\nনয়\nদশ।');
  await holds(() => cursorInView(page, '#rich'), 'the box has scrolled to the cursor');

  // Rich text in a box that grows past the bottom of the window.
  await page.evaluate(() => { const rich = document.getElementById('rich'); Object.assign(rich.style, { height: 'auto', overflow: 'visible' }); rich.textContent = ''; });
  await page.click('#rich');
  await ext.speech('say', lines);
  await ext.speech('say', 'নতুন লাইন ' + lines);
  await ext.speech('say', 'নতুন লাইন ' + lines);
  await becomes(() => page.locator('#rich').evaluate(el => el.innerText.split('\n').length), 30);
  await holds(() => cursorInView(page, '#rich'), 'the page has scrolled to the cursor');
  const bar = await ext.bar(page);
  const cursor = await page.evaluate(() => { const range = window.getSelection().getRangeAt(0).cloneRange(); range.collapse(false); return range.getClientRects()[0].bottom; });
  assert.ok(bar.top || cursor <= bar.box.top, 'and the bar does not cover the line being written');
});

test('a text box that reaches below the window: the page scrolls to its last line, and never away from the words', { skip }, async t => {
  const { ext, page } = await start(t);
  const lines = 'এক নতুন লাইন দুই নতুন লাইন তিন নতুন লাইন চার নতুন লাইন পাঁচ নতুন লাইন ছয়';
  await page.evaluate(() => {
    const space = document.createElement('div');
    space.style.height = '900px';
    document.body.prepend(space);
  });
  const edges = selector => page.locator(selector).evaluate(el => { const r = el.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), window: window.innerHeight }; });

  // A box that holds more than it shows, cut off by the bottom of the window: its last line is down there.
  await dictateInto(ext, page, '#area');
  await page.locator('#area').evaluate(el => window.scrollBy(0, el.getBoundingClientRect().bottom - window.innerHeight - 30));
  assert.equal((await edges('#area')).bottom, 750);
  await ext.speech('say', lines);
  await becomes(() => page.locator('#area').evaluate(el => el.value.split('\n').length), 6);
  await holds(async () => { const at = await edges('#area'); return at.bottom <= at.window; }, 'the page has scrolled to the last line');
  const low = await edges('#area'), bar = await ext.bar(page);
  assert.ok(bar.top || low.bottom <= bar.box.top, 'and the bar is not on it');

  // A box taller than the window with a few words at its top: nobody knows how far down its text reaches, so
  // the page scrolls no further than its first line.
  await page.evaluate(() => {
    const area = document.getElementById('area');
    area.value = '';
    area.style.height = '1100px';
    area.scrollIntoView({ block: 'start' });
    window.scrollBy(0, -200);
  });
  assert.equal((await edges('#area')).top, 200);
  await page.mouse.click(300, 230);
  await ext.speech('say', 'উপরের দিকে কয়েকটি শব্দ');
  await becomes(() => value(page, '#area'), 'উপরের দিকে কয়েকটি শব্দ।');
  await pause(200);
  const tall = await edges('#area');
  assert.ok(tall.top >= 0 && tall.top <= 200, `the words are still in the window (the box starts at ${tall.top})`);
  await ext.speech('say', 'আরও কিছু');
  await becomes(() => value(page, '#area'), 'উপরের দিকে কয়েকটি শব্দ। আরও কিছু।');
  await pause(200);
  assert.equal((await edges('#area')).top, tall.top, 'and the next phrase moves nothing');
});

test('in a dialog that covers the page, the bar is inside it, and its buttons work', { skip }, async t => {
  const { ext, page } = await start(t);
  await page.evaluate(() => {
    const dialog = document.createElement('dialog');
    dialog.id = 'dialog';
    dialog.innerHTML = '<p>A dialog</p><textarea id="within" rows="3" cols="30"></textarea>';
    dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });   // a click beside it closes it
    document.body.append(dialog);
    dialog.showModal();
  });
  await dictateInto(ext, page, '#within');
  await ext.speech('say', 'ডায়ালগে লিখছি');
  await becomes(() => value(page, '#within'), 'ডায়ালগে লিখছি।');
  await ext.clickBar(page, 'lang');
  await becomes(async () => (await ext.bar(page)).lang, 'English');
  assert.equal(await page.evaluate(() => document.getElementById('dialog').open), true, 'the press went to the bar, not to the dialog behind it');

  // When the dialog closes, the bar is back in the page.
  await page.evaluate(() => document.getElementById('dialog').close());
  await page.click('#area');
  await becomes(() => shown(ext, page), true);
  assert.equal(await page.evaluate(() => document.querySelector('amirus-dictator-bar').parentNode === document.documentElement), true);
  await ext.clickBar(page, 'lang');
  await becomes(async () => (await ext.speechStatus()).lang, 'bn-BD');
  await ext.speech('say', 'আবার পাতায়');
  await becomes(() => value(page, '#area'), 'আবার পাতায়।');

  // The same in the dialog again, down to Stop.
  await page.evaluate(() => document.getElementById('dialog').showModal());
  await page.click('#within');
  await becomes(async () => { const bar = await ext.bar(page); return !!bar && !!bar.at.stop; }, true);
  await ext.clickBar(page, 'stop');
  await becomes(() => phase(ext), 'idle');
  assert.equal(await page.evaluate(() => document.getElementById('dialog').open), true);
});

test('with a part of the page shown full screen, the bar is shown with it', { skip }, async t => {
  const { ext, page } = await start(t);
  await page.evaluate(() => {
    const whole = document.createElement('div');
    whole.id = 'whole';
    whole.style.background = '#fff';
    whole.innerHTML = '<button id="grow" type="button">Full screen</button><textarea id="big" rows="6" cols="40"></textarea>';
    document.body.prepend(whole);
    document.getElementById('grow').addEventListener('click', () => whole.requestFullscreen());
  });
  await dictateInto(ext, page, '#big');
  await page.click('#grow');
  await becomes(() => page.evaluate(() => document.fullscreenElement && document.fullscreenElement.id), 'whole');
  await page.click('#big');
  await ext.speech('say', 'পুরো পর্দায়');
  await becomes(() => value(page, '#big'), 'পুরো পর্দায়।');
  await becomes(() => page.evaluate(() => { const bar = document.querySelector('amirus-dictator-bar'); return !!bar && document.fullscreenElement.contains(bar); }), true, 'the bar is inside what fills the screen');
  await ext.clickBar(page, 'stop');
  await becomes(() => phase(ext), 'idle');
});

test('when the extension is reloaded, updated or switched off while dictating, its bar leaves the page', { skip }, async t => {
  const { ext, page } = await start(t, { realButton: true });
  await dictateInto(ext, page, '#area');
  await ext.speech('say', 'আগের কপি');
  await becomes(() => value(page, '#area'), 'আগের কপি।');
  await ext.reload();
  await becomes(() => page.locator('amirus-dictator-bar').count(), 0, 'nothing listens any more, so nothing may say it does');
  assert.equal(await phase(ext), 'idle');

  // Started again in the same page: one bar, and every phrase once.
  await dictateInto(ext, page, '#area');
  await ext.speech('say', 'নতুন কপি');
  await becomes(() => value(page, '#area'), 'আগের কপি। নতুন কপি।');
  await pause(300);
  assert.equal(await value(page, '#area'), 'আগের কপি। নতুন কপি।');
  assert.equal(await page.locator('amirus-dictator-bar').count(), 1);

  // Switched off or removed: gone for good. (In the test browser, an extension that restarts itself stays away.)
  await ext.inWorker(() => { chrome.runtime.reload(); }).catch(() => {});   // the worker goes away under the call
  await becomes(() => page.locator('amirus-dictator-bar').count(), 0);
});

/* ---------- more than one window ---------- */

test('another window: a tab that only comes to the front there changes nothing; going there counts as leaving', { skip }, async t => {
  const { ext, page, site } = await start(t);
  await dictateInto(ext, page, '#area');
  // Dragged out into a window of its own, the tab goes on dictating. (Its old window shows a neighbour instead,
  // which is not the user going to another tab.)
  await ext.inWorker(async () => {
    const { state } = await chrome.storage.session.get('state');
    await chrome.windows.create({ tabId: state.tabId, focused: false });
  });
  await pause(500);
  assert.equal(await phase(ext), 'live', 'moving the tab to another window is not leaving it');
  await ext.speech('say', 'নিজের জানালায়');
  await becomes(() => value(page, '#area'), 'নিজের জানালায়।');
  // A second window with two tabs. (Opened in the background: the test browser tells nobody which window the user is in.)
  const second = await ext.inWorker(async url => {
    const made = await chrome.windows.create({ url: [url + 'chat.html', url + 'fields.html?second'], focused: false });
    return { id: made.id, tabs: made.tabs.map(tab => tab.id) };
  }, site.url);
  await pause(500);
  assert.equal(await phase(ext), 'live', 'a new window in the background changes nothing');
  await ext.inWorker(tabs => chrome.tabs.update(tabs[1], { active: true }), second.tabs);
  await pause(500);
  assert.equal(await phase(ext), 'live', 'nor does a tab that comes to the front in it');
  await ext.speech('say', 'এখনো প্রথম জানালায়');
  await becomes(() => value(page, '#area'), 'নিজের জানালায়। এখনো প্রথম জানালায়।');

  // The user goes to that window. (Chrome reports this to the extension; the test browser does not, so the test does.)
  await ext.inWorker(id => { chrome.windows.onFocusChanged.dispatch(id); }, second.id);
  await becomes(() => phase(ext), 'idle', 'the microphone does not stay on in a window the user has left');
  await becomes(() => shown(ext, page), false);
});

test('with "Allow on all websites": dictation follows the user to another window and back', { skip }, async t => {
  const { ext, page, site } = await start(t, { hosts: EVERYWHERE });
  await dictateInto(ext, page, '#area');
  const first = await ext.inWorker(async () => (await chrome.windows.getCurrent()).id);
  const [other, second] = await Promise.all([
    ext.context.waitForEvent('page'),
    ext.inWorker(async url => (await chrome.windows.create({ url: url + 'fields.html?second', focused: false })).id, site.url),
  ]);
  await other.waitForLoadState();
  assert.equal(await phase(ext), 'live');
  await ext.inWorker(id => { chrome.windows.onFocusChanged.dispatch(id); }, second);
  await becomes(() => shown(ext, other), true);
  await other.click('#area');
  await ext.speech('say', 'অন্য জানালায়');
  await becomes(() => value(other, '#area'), 'অন্য জানালায়।');
  assert.equal(await shown(ext, page), false, 'the bar has left the first window');

  await ext.inWorker(id => { chrome.windows.onFocusChanged.dispatch(id); }, first);
  await becomes(() => shown(ext, page), true);
  await ext.speech('say', 'আবার প্রথম জানালায়');
  await becomes(() => value(page, '#area'), 'আবার প্রথম জানালায়।');
  // Leaving Chrome for another program is not leaving the tab.
  await ext.inWorker(() => { chrome.windows.onFocusChanged.dispatch(chrome.windows.WINDOW_ID_NONE); });
  await pause(300);
  assert.equal(await phase(ext), 'live');
});
