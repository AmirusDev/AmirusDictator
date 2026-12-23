'use strict';
// The Chrome extension, end to end, in a real Chromium with the extension installed.
// helpers/extension.js explains how the copy under test differs from the real one.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { launchExtension, EVERYWHERE, phase, listeningPages, dictateInto } = require('./helpers/extension.js');
const { startServer } = require('../../scripts/serve.js');
const { watch, ENGINE } = require('./helpers/app.js');
const { becomes, matches, holds, pause } = require('./helpers/wait.js');

const skip = ENGINE !== 'chromium' && 'the extension is for Chromium browsers';
let site;
test.before(async () => { if (!skip) site = await startServer({ port: 0, root: path.join(__dirname, 'pages') }); });
test.after(async () => { if (site) await new Promise(done => site.server.close(done)); });

/* A browser with the extension installed, and a page of text boxes open in it. */
async function start(t, { page: name = 'fields.html', hosts, recognizer } = {}) {
  const ext = await launchExtension({ hosts, recognizer });
  t.after(() => ext.close());
  const page = await ext.context.newPage();
  const problems = watch(page);
  await page.goto(site.url + name);
  return { ext, page, problems };
}
const value = (page, selector) => page.locator(selector).inputValue();

test('nothing is in a page until dictation starts there', { skip }, async t => {
  const { ext, page, problems } = await start(t);
  await pause(300);
  assert.equal(await page.locator('amirus-dictator-bar').count(), 0);
  assert.equal(await ext.injected(page), false, 'no script of the extension is in the page');
  assert.equal(await phase(ext), 'idle');
  assert.equal(await listeningPages(ext), 0, 'nothing is listening');
  assert.deepEqual(problems, []);
});

test('dictating into a text box: the bar shows the words, the box gets them, the button stops it', { skip }, async t => {
  const { ext, page, problems } = await start(t);
  await dictateInto(ext, page, '#area');
  await becomes(async () => { const bar = await ext.bar(page); return bar && [bar.shown, bar.phase, bar.lang, bar.note]; }, [true, 'live', 'বাংলা', 'Listening…']);
  assert.equal(await ext.inWorker(() => chrome.action.getTitle({})), 'Stop dictation');
  assert.equal((await ext.speechStatus()).lang, 'bn-BD');

  await ext.speech('hear', 'আমি ভাত');
  await becomes(async () => (await ext.bar(page)).heard, 'আমি ভাত');
  assert.equal(await value(page, '#area'), '', 'unfinished words are not typed');

  await ext.speech('say', 'আমি ভাত খাই');
  await becomes(() => value(page, '#area'), 'আমি ভাত খাই।');
  await ext.speech('say', 'তুমি কেমন আছো');
  await becomes(() => value(page, '#area'), 'আমি ভাত খাই। তুমি কেমন আছো?');
  await becomes(async () => (await ext.bar(page)).heard, '');

  await ext.pressButton(page);
  await becomes(() => phase(ext), 'idle');
  await becomes(async () => { const bar = await ext.bar(page); return !bar || !bar.shown; }, true, 'the bar goes away');
  await becomes(() => listeningPages(ext), 0, 'the microphone is released');
  assert.equal(await ext.inWorker(() => chrome.action.getTitle({})), 'Start dictation');
  assert.deepEqual(problems, []);
});

test('the page hears about the typing like real typing, and Ctrl+Z undoes it', { skip }, async t => {
  const { ext, page } = await start(t);
  await page.evaluate(() => {
    window.__events = [];
    document.getElementById('area').addEventListener('input', e => window.__events.push([e.inputType, e.data, e.isTrusted]));
  });
  await dictateInto(ext, page, '#area');
  await ext.speech('say', 'প্রথম');
  await becomes(() => value(page, '#area'), 'প্রথম।');
  assert.deepEqual(await page.evaluate(() => window.__events), [['insertText', 'প্রথম।', true]]);
  await ext.speech('say', 'দ্বিতীয়');
  await becomes(() => value(page, '#area'), 'প্রথম। দ্বিতীয়।');
  await page.keyboard.press('Control+z');
  await becomes(() => value(page, '#area'), 'প্রথম।');
});

test('words go in at the cursor, replacing a selection', { skip }, async t => {
  const { ext, page } = await start(t);
  await page.locator('#area').fill('Dear Rahim, WRONG Yours');
  await ext.setSettings({ lang: 'en' });
  await dictateInto(ext, page, '#area');
  await page.locator('#area').evaluate(el => el.setSelectionRange(12, 17));   // "WRONG" is selected
  await ext.speech('say', 'thank you for the letter');
  await becomes(() => value(page, '#area'), 'Dear Rahim, thank you for the letter. Yours');

  // Straight in front of a word: the new words are kept apart from it.
  await page.locator('#area').fill('Dear Rahim, Yours');
  await page.locator('#area').evaluate(el => el.setSelectionRange(12, 12));
  await ext.speech('say', 'thank you');
  await becomes(() => value(page, '#area'), 'Dear Rahim, thank you. Yours');
});

test('every kind of text box: one line, many lines, rich text, a frame', { skip }, async t => {
  const { ext, page } = await start(t);
  await dictateInto(ext, page, '#line');
  await ext.speech('say', 'এক লাইন');
  await becomes(() => value(page, '#line'), 'এক লাইন।');

  await page.click('#rich');
  await ext.speech('say', 'প্রথম লাইন নতুন লাইন দ্বিতীয় লাইন');
  await ext.speech('say', 'নতুন প্যারাগ্রাফ তৃতীয়');
  await becomes(() => page.locator('#rich').innerText(), 'প্রথম লাইন\nদ্বিতীয় লাইন।\n\nতৃতীয়।');
  assert.equal(await page.locator('#rich div, #rich p').count(), 0, 'a new paragraph is an empty line, not what the Enter key makes: Enter sends in chat boxes');

  const inner = page.frameLocator('#frame').locator('#inner');
  await inner.click();
  await ext.speech('say', 'ফ্রেমের ভিতরে');
  await becomes(() => inner.inputValue(), 'ফ্রেমের ভিতরে।');

  await page.click('#area');
  await ext.speech('say', 'আবার বাইরে');
  await becomes(() => value(page, '#area'), 'আবার বাইরে।');
  assert.equal(await value(page, '#line'), 'এক লাইন।', 'earlier boxes are left alone');
});

test('rich text hears about each piece before it is typed, and is never given a key or a new paragraph', { skip }, async t => {
  const { ext, page } = await start(t, { page: 'editors.html' });
  await dictateInto(ext, page, '#recorder');
  await ext.speech('say', 'এক নতুন লাইন দুই');
  await becomes(() => page.locator('#recorder').innerText(), 'এক\nদুই।');
  assert.deepEqual(await page.evaluate(() => window.heard), [
    'beforeinput insertText "এক" can be taken over', 'textInput "এক"', 'input insertText "এক" by the browser',
    'beforeinput insertLineBreak can be taken over', 'input insertLineBreak by the browser',
    'beforeinput insertText "দুই।" can be taken over', 'textInput "দুই।"', 'input insertText "দুই।" by the browser',
  ]);
  await page.evaluate(() => { window.heard.length = 0; });
  await ext.speech('say', 'নতুন প্যারাগ্রাফ তিন');
  await becomes(() => page.locator('#recorder').innerText(), 'এক\nদুই।\n\nতিন।');
  assert.deepEqual(await page.evaluate(() => window.heard.filter(note => !/insertText/.test(note) && !/^textInput/.test(note))), [
    'beforeinput insertLineBreak can be taken over', 'input insertLineBreak by the browser',
    'beforeinput insertLineBreak can be taken over', 'input insertLineBreak by the browser',
  ]);
});

/* The editors of large sites keep the text themselves. editors.js has a small stand-in for each way they follow
   typing; tests/editors/ runs the same against the real ones. */
for (const [id, kind] of [
  ['model', 'takes typing over before it happens (Lexical, Slate, CKEditor)'],
  ['keys', 'takes line breaks from the keyboard (ProseMirror)'],
  ['react', 'hears about text the way React does (Draft.js)'],
]) {
  test(`an editor that ${kind} gets the words and the line breaks, and nothing is sent`, { skip }, async t => {
    const { ext, page, problems } = await start(t, { page: 'editors.html' });
    await dictateInto(ext, page, '#' + id);
    const editor = () => page.evaluate(which => {
      const e = window.editors[which];
      return { text: e.text, sent: e.sent.length, brokenInto: e.broken, enterKey: e.keys.includes('Enter') };
    }, id);
    const text = 'আমি ভাত খাই। প্রথম লাইন\nদ্বিতীয় লাইন।\n\nধন্যবাদ।';
    await ext.speech('say', 'আমি ভাত খাই');
    await ext.speech('say', 'প্রথম লাইন নতুন লাইন দ্বিতীয় লাইন');
    await ext.speech('say', 'নতুন প্যারাগ্রাফ');
    await ext.speech('say', 'ধন্যবাদ');
    await becomes(editor, { text, sent: 0, brokenInto: 0, enterKey: false });
    await becomes(() => page.locator('#' + id).innerText(), text, 'the page shows what the editor holds');
    assert.deepEqual(problems, []);
  });
}

test('where an editor has no line breaks, a space keeps the words apart', { skip }, async t => {
  const { ext, page } = await start(t, { page: 'editors.html' });
  await dictateInto(ext, page, '#title');
  await ext.speech('say', 'এক নতুন লাইন দুই');
  await ext.speech('say', 'নতুন প্যারাগ্রাফ');
  await ext.speech('say', 'তিন');
  await becomes(() => page.evaluate(() => window.editors.title.text), 'এক দুই। তিন।');
  assert.equal(await page.evaluate(() => window.editors.title.sent.length), 0);
});

test('a chat box where Enter sends: new lines and paragraphs never send the message', { skip }, async t => {
  const { ext, page } = await start(t, { page: 'editors.html' });
  await dictateInto(ext, page, '#chat');
  await ext.speech('say', 'হ্যালো নতুন লাইন কেমন আছো');
  await ext.speech('say', 'নতুন প্যারাগ্রাফ');
  await ext.speech('say', 'ধন্যবাদ');
  await becomes(() => page.locator('#chat').innerText(), 'হ্যালো\nকেমন আছো?\n\nধন্যবাদ।');
  assert.deepEqual(await page.evaluate(() => window.editors.chat), { sent: [], keys: [] }, 'a plain text box is not sent keys at all');
});

test('an editor that keeps every line in a block of its own (CodeMirror) gets one new block for a new line', { skip }, async t => {
  const { ext, page } = await start(t, { page: 'editors.html' });
  await dictateInto(ext, page, '#lines');
  const text = () => page.evaluate(() => window.editors.lines.text);
  await ext.speech('say', 'প্রথম লাইন নতুন লাইন');
  await becomes(text, 'প্রথম লাইন\n', 'one new line, and nothing left behind the cursor');
  await ext.speech('say', 'দ্বিতীয় লাইন');
  await ext.speech('say', 'নতুন প্যারাগ্রাফ');
  await ext.speech('say', 'ধন্যবাদ');
  await becomes(text, 'প্রথম লাইন\nদ্বিতীয় লাইন।\n\nধন্যবাদ।');
  assert.deepEqual(await page.evaluate(() => [window.editors.lines.sent, window.editors.lines.keys]), [[], []], 'it is not sent keys at all');
});

test('a frame that appears after dictation started is reached too', { skip }, async t => {
  const { ext, page } = await start(t);
  await dictateInto(ext, page, '#area');
  await page.evaluate(() => new Promise(done => {
    const frame = document.createElement('iframe');
    frame.id = 'late';
    frame.src = 'frame.html';
    frame.onload = done;
    document.body.append(frame);
  }));
  const inner = page.frameLocator('#late').locator('#inner');
  await inner.click();
  await ext.speech('say', 'দেরিতে আসা ফ্রেম');
  await becomes(() => inner.inputValue(), 'দেরিতে আসা ফ্রেম।');
});

test('a password box is never typed into; the words wait for the next text box', { skip }, async t => {
  const { ext, page } = await start(t);
  await dictateInto(ext, page, '#secret');
  await becomes(async () => (await ext.bar(page)).note, 'Click into a text box');
  await ext.speech('say', 'গোপন কথা');
  await becomes(async () => (await ext.bar(page)).note, 'Click into a text box to place your words');
  assert.equal(await value(page, '#secret'), '');
  await ext.speech('say', 'আরও কথা');
  await page.click('#area');
  await becomes(() => value(page, '#area'), 'গোপন কথা। আরও কথা।');
  await becomes(async () => (await ext.bar(page)).note, 'Listening…');
  assert.equal(await value(page, '#secret'), '');
});

test('started with no text box chosen: says so, then types where the user clicks', { skip }, async t => {
  const { ext, page } = await start(t);
  await page.click('#plain');
  await ext.pressButton(page);
  await becomes(() => phase(ext), 'live');
  await becomes(async () => (await ext.bar(page)).note, 'Click into a text box');
  await page.click('#rich');
  await ext.speech('say', 'এখন লিখছি');
  await becomes(() => page.locator('#rich').innerText(), 'এখন লিখছি।');
});

test('the language shortcut and the bar\'s language button switch between Bengali and English', { skip }, async t => {
  const { ext, page } = await start(t);
  await dictateInto(ext, page, '#area');
  await ext.pressLanguageShortcut();
  await becomes(async () => (await ext.speechStatus()).lang, 'en-US');
  await becomes(async () => (await ext.bar(page)).lang, 'English');
  await ext.speech('say', 'hello world');
  await becomes(() => value(page, '#area'), 'Hello world.');

  await ext.clickBar(page, 'lang');
  await becomes(async () => (await ext.speechStatus()).lang, 'bn-BD');
  await becomes(async () => (await ext.bar(page)).lang, 'বাংলা');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'area', 'pressing the bar leaves the cursor in the text box');
  await ext.speech('say', 'আবার বাংলা');
  await becomes(() => value(page, '#area'), 'Hello world. আবার বাংলা।');
  assert.equal((await ext.settings()).lang, 'bn', 'the choice is remembered');
});

test('the bar\'s stop button stops, and words still being heard are typed', { skip }, async t => {
  const { ext, page } = await start(t);
  await dictateInto(ext, page, '#area');
  await ext.speech('hear', 'অর্ধেক বাক্য');
  await becomes(async () => (await ext.bar(page)).heard, 'অর্ধেক বাক্য');
  await ext.clickBar(page, 'stop');
  await becomes(() => value(page, '#area'), 'অর্ধেক বাক্য।');
  await becomes(() => phase(ext), 'idle');
});

test('after the recognizer has started over in the middle of a run, stopping still types the words being heard', { skip }, async t => {
  const { ext, page } = await start(t);
  await dictateInto(ext, page, '#area');
  await ext.speech('say', 'প্রথম বাক্য');
  await becomes(() => value(page, '#area'), 'প্রথম বাক্য।');
  // Chrome ends a session by itself after every silence, and the extension opens the next one.
  await ext.speech('end');
  await becomes(async () => { const now = await ext.speechStatus(); return [now.sessions, now.active]; }, [2, true]);
  // After stop() the real recognizer waits for the speech service before it hands over its last words.
  await ext.speechSet({ slow: 400 });
  await ext.speech('hear', 'শেষ কথা');
  await becomes(async () => (await ext.bar(page)).heard, 'শেষ কথা');
  await ext.clickBar(page, 'stop');
  await becomes(() => phase(ext), 'idle');
  await becomes(() => value(page, '#area'), 'প্রথম বাক্য। শেষ কথা।');
  await becomes(() => listeningPages(ext), 0, 'the listening page is closed once the last words are in');
});

test('stopped, started and stopped again within a moment: the words being heard are still typed', { skip }, async t => {
  const { ext, page } = await start(t);
  await dictateInto(ext, page, '#area');
  await ext.speechSet({ slow: 1500 });
  await ext.speech('hear', 'প্রথম কথা');
  await becomes(async () => (await ext.bar(page)).heard, 'প্রথম কথা');
  await ext.pressButton(page);
  await becomes(() => phase(ext), 'idle');
  await ext.pressButton(page);
  await becomes(() => phase(ext), 'live');
  await ext.speechSet({ slow: 0 });   // the second session closes at once, while the first one still has to answer
  await ext.pressButton(page);
  await becomes(() => phase(ext), 'idle');
  await becomes(() => value(page, '#area'), 'প্রথম কথা।');
  await becomes(() => listeningPages(ext), 0, 'and only then is the listening page closed');
});

test('the bar stays out of the way of a text box at the bottom of the window', { skip }, async t => {
  const { ext, page } = await start(t, { page: 'chat.html' });
  await dictateInto(ext, page, '#message');
  await becomes(async () => (await ext.bar(page)).top, true);
  const bar = await ext.bar(page), message = await page.locator('#message').boundingBox();
  assert.ok(bar.box.bottom < message.y, 'the bar does not cover the message box');
  await ext.speech('say', 'কেমন আছো');
  await becomes(() => page.locator('#message').innerText(), 'কেমন আছো?');
  await ext.clickBar(page, 'stop');
  await becomes(() => phase(ext), 'idle');

  // Started before the message box was clicked into: the bar does not sit on the box either, where it would
  // take the very click it asks for.
  await page.evaluate(() => { document.activeElement.blur(); document.getElementById('message').textContent = ''; });
  await ext.pressButton(page);
  await becomes(async () => { const now = await ext.bar(page); return !!now && now.shown && [now.note, now.top]; }, ['Click into a text box', true]);
  await page.mouse.click(500, message.y + message.height / 2);   // the middle of the box, where the bar would be
  await becomes(async () => (await ext.bar(page)).note, 'Listening…');
  await ext.speech('say', 'ভালো আছি');
  await becomes(() => page.locator('#message').innerText(), 'ভালো আছি।');
});

test('settings shape what is typed: digits, corrections, no automatic punctuation', { skip }, async t => {
  const { ext, page } = await start(t);
  await ext.setSettings({ digits: 'bn', replacements: 'আমিরুস = আমিরুছ' });
  await dictateInto(ext, page, '#area');
  await ext.speech('say', 'আমিরুস এর বয়স 25 বছর');
  await becomes(() => value(page, '#area'), 'আমিরুছ এর বয়স ২৫ বছর।');
  await ext.setSettings({ autoPunct: false });   // takes effect at once, while dictating
  await ext.speech('say', 'এখানে কিছু নেই');
  await becomes(() => value(page, '#area'), 'আমিরুছ এর বয়স ২৫ বছর। এখানে কিছু নেই');
});

test('with "Keep listening" off, dictation ends after one phrase', { skip }, async t => {
  const { ext, page } = await start(t);
  await ext.setSettings({ keepListening: false });
  await dictateInto(ext, page, '#area');
  assert.equal((await ext.speechStatus()).log[0].continuous, false);
  await ext.speech('say', 'একটা বাক্য');
  await becomes(() => value(page, '#area'), 'একটা বাক্য।');
  await becomes(() => phase(ext), 'idle');
  await becomes(async () => { const bar = await ext.bar(page); return !bar || !bar.shown; }, true);
});

test('the right-click menu starts dictation in the box that was clicked, also inside a frame', { skip }, async t => {
  const { ext, page } = await start(t);
  const frame = page.frames().find(f => f.url().endsWith('frame.html'));
  await frame.locator('#inner').click();
  await ext.pressMenu(page, frame);
  await becomes(() => phase(ext), 'live');
  await ext.speech('say', 'মেনু থেকে');
  await becomes(() => frame.locator('#inner').inputValue(), 'মেনু থেকে।');
  assert.deepEqual(await ext.inWorker(() => new Promise(done => chrome.contextMenus.update('dictate', {}, () => done(chrome.runtime.lastError ? 'missing' : 'there')))), 'there');
});

test('first use: the microphone is asked for in a tab, then dictation starts where the user was', { skip }, async t => {
  const { ext, page } = await start(t);
  await ext.setMicrophone('prompt');
  await page.click('#area');
  const [micPage] = await Promise.all([ext.context.waitForEvent('page'), ext.pressButton(page)]);
  await micPage.waitForLoadState();
  assert.match(micPage.url(), /\/mic\.html$/);
  assert.equal(await micPage.locator('h1').textContent(), 'Allow the microphone');
  assert.equal(await phase(ext), 'idle', 'nothing listens before the microphone is allowed');

  await ext.setMicrophone('granted');   // the user answers Chrome's box with Allow
  await micPage.waitForEvent('close');
  await becomes(() => phase(ext), 'live');
  assert.equal(await page.evaluate(() => document.visibilityState), 'visible', 'back on the page where dictation was started');
  await ext.speech('say', 'অনুমতির পরে');
  await becomes(() => value(page, '#area'), 'অনুমতির পরে।');
});

test('microphone refused: the tab explains how to allow it, and nothing listens', { skip }, async t => {
  const { ext, page } = await start(t);
  await ext.setMicrophone('denied');
  await page.click('#area');
  const [micPage] = await Promise.all([ext.context.waitForEvent('page'), ext.pressButton(page)]);
  await becomes(() => micPage.locator('h1').textContent(), 'The microphone is blocked');
  assert.ok(await micPage.locator('#settings').isVisible());
  assert.ok(await micPage.locator('#ask').isHidden());
  assert.equal(await phase(ext), 'idle');

  // Allowed in Chrome's settings while the tab is open: it notices and carries on.
  await ext.setMicrophone('granted');
  await micPage.waitForEvent('close');
  await becomes(() => phase(ext), 'live');
});

test('a microphone permission that does not stick is reported instead of asking in circles', { skip }, async t => {
  const { ext, page } = await start(t);
  await ext.setMicrophone('prompt');
  await page.click('#area');
  const [micPage] = await Promise.all([ext.context.waitForEvent('page'), ext.pressButton(page)]);
  await micPage.waitForLoadState();
  // The tab reports success, but the hidden page still finds the microphone not allowed.
  await micPage.evaluate(() => { chrome.runtime.sendMessage({ to: 'background', type: 'mic-granted' }); });
  await matches(async () => { const bar = await ext.bar(page); return bar ? bar.note : ''; }, /^Chrome did not keep the microphone permission/);
  assert.equal(await phase(ext), 'idle');
  await pause(300);
  assert.equal(ext.context.pages().filter(p => /mic\.html/.test(p.url())).length, 0, 'no second permission tab');
});

test('speech service errors are explained in the bar, which can be closed', { skip }, async t => {
  const { ext, page } = await start(t);
  await dictateInto(ext, page, '#area');
  for (let i = 0; i < 4; i++) {
    await holds(async () => (await ext.speechStatus()).active);
    await ext.speech('error', 'network');
  }
  await matches(async () => (await ext.bar(page)).note, /^The speech service could not be reached/);
  const bar = await ext.bar(page);
  assert.equal(bar.phase, 'error');
  assert.equal(bar.lang, '', 'only the message and a close button');
  assert.equal(await phase(ext), 'idle');
  await ext.clickBar(page, 'close');
  await becomes(async () => { const now = await ext.bar(page); return !now || !now.shown; }, true);
});

test('pages Chrome keeps extensions out of: a small popup says so, and normal pages work again', { skip }, async t => {
  const { ext, page } = await start(t);
  await page.goto('chrome://version/');
  await ext.pressButton(page);
  const popup = () => ext.inWorker(async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return (await chrome.action.getPopup({ tabId: tab.id })).replace(/^.*\//, '');
  });
  await becomes(popup, 'blocked.html');
  assert.equal(await phase(ext), 'idle');

  await page.goto(site.url + 'fields.html');
  await becomes(popup, '', 'the button is a button again');
  await dictateInto(ext, page, '#area');
  await ext.speech('say', 'আবার কাজ করছে');
  await becomes(() => value(page, '#area'), 'আবার কাজ করছে।');
});

test('switching to another tab turns the microphone off', { skip }, async t => {
  const { ext, page } = await start(t);
  await dictateInto(ext, page, '#area');
  const other = await ext.context.newPage();
  await other.goto(site.url + 'chat.html');
  await becomes(() => phase(ext), 'idle');
  assert.equal(await ext.injected(other), false, 'the other tab is not touched');
  await page.bringToFront();
  await becomes(async () => { const bar = await ext.bar(page); return !bar || !bar.shown; }, true);
});

test('closing the tab, or leaving the page, ends dictation cleanly', { skip }, async t => {
  const { ext, page } = await start(t);
  await dictateInto(ext, page, '#area');
  // A reload keeps going: the new page gets the bar and the words.
  await page.reload();
  await becomes(async () => { const bar = await ext.bar(page); return !!bar && bar.shown; }, true);
  assert.equal(await phase(ext), 'live');
  await page.click('#area');
  await ext.speech('say', 'নতুন পাতায়');
  await becomes(() => value(page, '#area'), 'নতুন পাতায়।');

  const spare = await ext.context.newPage();   // keeps the browser open
  await becomes(() => phase(ext), 'idle');
  await page.bringToFront();
  await dictateInto(ext, page, '#area');
  await page.close();
  await becomes(() => phase(ext), 'idle');
  await becomes(() => listeningPages(ext), 0);
  await spare.close();
});

test('a text box that another site shows inside the page: out of reach, and the bar says how to change that', { skip }, async t => {
  const { ext, page } = await start(t, { page: 'embed.html' });
  const inner = page.frameLocator('#other').locator('#inner');
  await inner.click();
  await ext.pressButton(page);
  await becomes(() => phase(ext), 'live');
  await matches(async () => (await ext.bar(page)).note, /^This text box belongs to another site shown inside this page\. .*Allow on all websites/);
  assert.ok((await ext.bar(page)).at.settings, 'with a way to the settings');
  await ext.speech('say', 'এটা অপেক্ষা করবে');
  assert.equal(await inner.inputValue(), '');

  // The page's own box works as always, and gets what was said meanwhile.
  await page.click('#own');
  await becomes(() => value(page, '#own'), 'এটা অপেক্ষা করবে।');
  await becomes(async () => (await ext.bar(page)).note, 'Listening…');

  // The Settings link in the bar brings up the extension's settings page.
  await inner.click();
  await holds(async () => !!(await ext.bar(page)).at.settings);
  const settingsTab = await ext.welcome.evaluate(async () => (await chrome.tabs.getCurrent()).id);
  const frontTab = () => ext.inWorker(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0].id);
  assert.notEqual(await frontTab(), settingsTab);
  await ext.clickBar(page, 'settings');
  await becomes(frontTab, settingsTab);
});

test('with "Allow on all websites": frames from other sites work, and dictation follows to other tabs', { skip }, async t => {
  const { ext, page } = await start(t, { page: 'embed.html', hosts: EVERYWHERE });
  const other = await ext.context.newPage();
  await other.goto(site.url + 'fields.html');
  await page.bringToFront();
  const inner = page.frameLocator('#other').locator('#inner');
  await inner.click();
  await ext.pressButton(page);
  await becomes(() => phase(ext), 'live');
  await ext.speech('say', 'অন্য সাইটের বাক্সে');
  await becomes(() => inner.inputValue(), 'অন্য সাইটের বাক্সে।');

  await other.bringToFront();
  await other.click('#area');
  await becomes(async () => { const bar = await ext.bar(other); return !!bar && bar.shown && bar.note; }, 'Listening…');
  assert.equal(await phase(ext), 'live');
  await ext.speech('say', 'নতুন ট্যাবে');
  await becomes(() => value(other, '#area'), 'নতুন ট্যাবে।');
  await page.bringToFront();
  await becomes(async () => { const bar = await ext.bar(page); return !!bar && bar.shown; }, true, 'and back again');
});

test('with "Allow on all websites": dictation waits for a link that opens in a new tab, and gives up on a tab it cannot type in', { skip }, async t => {
  // A page that takes its time, like a link on a slow connection.
  const slow = http.createServer((req, res) => {
    setTimeout(() => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><title>Slow page</title><textarea id="area"></textarea>');
    }, 1500);
  });
  await new Promise(done => slow.listen(0, '127.0.0.1', done));
  t.after(() => slow.close());

  const { ext, page } = await start(t, { hosts: EVERYWHERE });
  const browserPage = await ext.context.newPage();
  await browserPage.goto('chrome://version/');
  await page.bringToFront();
  await dictateInto(ext, page, '#area');

  const [other] = await Promise.all([
    ext.context.waitForEvent('page'),
    page.evaluate(url => { window.open(url, '_blank'); }, `http://127.0.0.1:${slow.address().port}/`),
  ]);
  await ext.speech('say', 'পাতা আসার আগে');   // said while the new tab is still empty
  await pause(400);
  assert.equal(await phase(ext), 'live', 'still listening while the page is on its way');
  await becomes(async () => { const bar = await ext.bar(other); return !!bar && bar.shown && bar.note; }, 'Click into a text box to place your words');
  await other.click('#area');
  await becomes(() => value(other, '#area'), 'পাতা আসার আগে।');
  assert.equal(await value(page, '#area'), '', 'nothing went into the tab that was left');

  // A page of the browser itself: nothing can be typed there and no other page is on its way.
  await browserPage.bringToFront();
  await pause(7000);
  await becomes(() => phase(ext), 'idle', 'the microphone goes off after a short wait');
  await becomes(() => listeningPages(ext), 0);
});

test('Chrome lets its own recognizer start in the hidden page of the extension', { skip }, async t => {
  // Every other test uses a stand-in recognizer. This one uses Chrome's own, to see that Chrome allows it to run
  // in an offscreen page at all. A test machine has no microphone and a test browser no speech service, so it
  // cannot get further than starting: "no microphone" or "service not reached" is what success looks like here.
  // "Blocked" or "not available" would mean that Chrome has closed this door.
  const { ext, page } = await start(t, { recognizer: 'real' });
  await page.click('#area');
  await ext.pressButton(page);
  const told = async () => { const bar = await ext.bar(page); return bar && bar.shown ? bar.note : ''; };
  const allowed = /^(?:Listening…|No microphone found\.|The speech service could not be reached\.)/;
  await matches(told, allowed, 'the bar says how far Chrome let it get');
  // "Listening…" shows as soon as dictation starts, before Chrome has answered: watch what follows it.
  for (const until = Date.now() + 4000; Date.now() < until; await pause(100)) {
    const now = await told();
    if (now) assert.match(now, allowed, 'Chrome does not refuse a moment later either');
  }
});
