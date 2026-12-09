'use strict';
// The web app, end to end, in a real browser: what a person sees and does.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { startApp, openApp, speech, ENGINE } = require('./helpers/app.js');
const { becomes, matches, holds, pause } = require('./helpers/wait.js');

let app;
test.before(async () => { app = await startApp(); });
test.after(async () => { await app.close(); });

/* Opens the app for one test and closes it afterwards. */
async function open(t, options) {
  const opened = await openApp(app, options);
  t.after(() => opened.context.close());
  return opened;
}
const text = page => page.locator('#text').inputValue();
const status = page => page.locator('#status').textContent();
const notice = page => page.locator('#notice').evaluate(el => (el.hidden ? '' : el.textContent.trim()));
const toast = page => page.locator('#toast').evaluate(el => (el.classList.contains('show') ? el.textContent.trim() : ''));
const pressed = page => page.locator('#mic').getAttribute('aria-pressed');

test('opens clean: no errors, an empty page and a mic that says what it does', async t => {
  const { page, problems } = await open(t);
  assert.equal(await page.title(), 'Amirus Dictator: free Bengali and English voice typing');
  assert.equal(await status(page), 'Ready');
  assert.equal(await page.locator('#mic').getAttribute('aria-label'), 'Start dictation');
  assert.equal(await pressed(page), 'false');
  assert.ok(await page.locator('#empty').isVisible(), 'the empty page invites the first phrase');
  assert.equal(await notice(page), '');
  assert.ok(await page.locator('#undo').isDisabled(), 'nothing to undo yet');
  await holds(() => page.evaluate(() => document.fonts.ready.then(() => true)));
  assert.deepEqual(problems, []);
});

test('dictating in Bengali: words appear as they are heard and land with a দাঁড়ি', async t => {
  const { page, problems } = await open(t);
  const voice = speech(page);
  await page.click('#mic');
  await becomes(() => status(page), 'Listening · বাংলা');
  assert.equal(await pressed(page), 'true');
  assert.equal(await page.locator('#mic').getAttribute('aria-label'), 'Stop dictation');
  assert.equal(await voice.lang(), 'bn-BD');

  await voice.hear('আমি ভাত');
  await becomes(() => page.locator('#interim').textContent(), 'আমি ভাত');
  assert.equal(await text(page), '', 'unfinished words are not in the text yet');

  await voice.say('আমি ভাত খাই');
  await becomes(() => text(page), 'আমি ভাত খাই।');
  await becomes(() => page.locator('#interim').textContent(), '');
  assert.equal(await page.locator('#count').textContent(), '3 words · 12 chars');
  assert.ok(await page.locator('#empty').isHidden());

  await voice.say('তুমি কেমন আছো');
  await becomes(() => text(page), 'আমি ভাত খাই। তুমি কেমন আছো?');

  await page.click('#mic');
  await becomes(() => status(page), 'Ready');
  assert.equal(await pressed(page), 'false');
  assert.deepEqual(problems, []);
});

test('English: sentences are capitalized and ended, and the recognizer is told the language', async t => {
  const { page } = await open(t);
  const voice = speech(page);
  await page.locator('#lang label', { hasText: 'English' }).click();
  await page.click('#mic');
  await becomes(() => status(page), 'Listening · English');
  assert.equal(await voice.lang(), 'en-US');
  await voice.say('hello world');
  await voice.say('how are you');
  await becomes(() => text(page), 'Hello world. How are you?');
  await voice.say('i think i am ready new line next line here');
  await becomes(() => text(page), 'Hello world. How are you? I think I am ready\nNext line here.');
});

test('switching language while listening restarts the recognizer in the new language', async t => {
  const { page } = await open(t);
  const voice = speech(page);
  await page.click('#mic');
  await voice.say('আমি ভাত খাই');
  await page.locator('#lang label', { hasText: 'English' }).click();
  await becomes(() => voice.lang(), 'en-US');
  await becomes(() => status(page), 'Listening · English');
  await voice.say('and now english');
  await becomes(() => text(page), 'আমি ভাত খাই। And now english.');
});

test('spoken punctuation, new lines and paragraphs', async t => {
  const { page } = await open(t);
  const voice = speech(page);
  await page.click('#mic');
  await voice.say('প্রথম লাইন নতুন লাইন দ্বিতীয় লাইন');
  await voice.say('নতুন প্যারাগ্রাফ তৃতীয়');
  await becomes(() => text(page), 'প্রথম লাইন\nদ্বিতীয় লাইন।\n\nতৃতীয়।');
});

test('keyboard: Ctrl+Space is the mic, Ctrl+Shift+L is the language', async t => {
  const { page } = await open(t);
  const voice = speech(page);
  await page.keyboard.press('Control+Space');
  await becomes(() => status(page), 'Listening · বাংলা');
  await page.keyboard.press('Control+Shift+KeyL');
  await becomes(() => status(page), 'Listening · English');
  await becomes(() => voice.lang(), 'en-US');
  assert.ok(await page.locator('#lang input[value="en"]').isChecked(), 'the language switch in the header follows');
  await page.keyboard.press('Control+Space');
  await becomes(() => status(page), 'Ready');
});

test('stopping keeps the words that were still being heard', async t => {
  const { page } = await open(t);
  const voice = speech(page);
  await page.click('#mic');
  await voice.hear('অর্ধেক বাক্য');
  await page.click('#mic');
  await becomes(() => text(page), 'অর্ধেক বাক্য।');
  await becomes(() => status(page), 'Ready');
  assert.equal(await voice.active(), false, 'the recognizer is closed');
});

test('with "Keep listening" off, the mic turns itself off after one phrase', async t => {
  const { page } = await open(t, { storage: { 'ad.settings': { keepListening: false } } });
  const voice = speech(page);
  await page.click('#mic');
  await voice.say('একটা বাক্য');
  await becomes(() => text(page), 'একটা বাক্য।');
  await becomes(() => status(page), 'Ready');
  assert.equal(await pressed(page), 'false');
});

test('a phrase goes in where the cursor is, and stays apart from the next word', async t => {
  const { page } = await open(t, { storage: { 'ad.text': 'প্রথম। তৃতীয়।' } });
  const voice = speech(page);
  await page.locator('#text').evaluate(el => { el.focus(); el.setSelectionRange(7, 7); });
  await page.keyboard.press('Control+Space');
  await voice.say('দ্বিতীয়');
  await becomes(() => text(page), 'প্রথম। দ্বিতীয়। তৃতীয়।');
  await voice.say('আরেকটা');
  await becomes(() => text(page), 'প্রথম। দ্বিতীয়। আরেকটা। তৃতীয়।');
});

test('typing by hand and dictating mix freely', async t => {
  const { page } = await open(t);
  const voice = speech(page);
  await page.locator('#text').fill('Dear Rahim,');
  await page.locator('#text').press('Enter');
  await page.keyboard.press('Control+Space');
  await page.keyboard.press('Control+Shift+KeyL');
  await becomes(() => voice.lang(), 'en-US');
  await voice.say('thank you for the letter');
  await becomes(() => text(page), 'Dear Rahim,\nThank you for the letter.');
  assert.equal(await page.locator('#count').textContent(), '7 words · 37 chars');
});

test('Undo goes back one phrase at a time; Clear can be undone from its message', async t => {
  const { page } = await open(t);
  const voice = speech(page);
  await page.click('#mic');
  await voice.say('এক');
  await voice.say('দুই');
  await becomes(() => text(page), 'এক। দুই।');
  await page.click('#mic');

  await page.click('#undo');
  assert.equal(await text(page), 'এক।');
  await page.click('#undo');
  assert.equal(await text(page), '');
  assert.ok(await page.locator('#undo').isDisabled());
  assert.ok(await page.locator('#empty').isVisible());

  await page.locator('#text').fill('keep me');
  await page.click('#clear');
  assert.equal(await text(page), '');
  await becomes(() => toast(page), 'ClearedUndo');
  await page.click('#toastAction');
  assert.equal(await text(page), 'keep me');
});

test('the text and the settings are still there after closing and reopening', async t => {
  const { page, context } = await open(t);
  const voice = speech(page);
  await page.click('#openSettings');
  await page.locator('#settings label', { hasText: 'Dark' }).click();
  await page.click('#closeSettings');
  await page.locator('#lang label', { hasText: 'English' }).click();
  await page.click('#mic');
  await voice.say('remember this');
  await becomes(() => text(page), 'Remember this.');
  await page.click('#mic');
  await becomes(() => page.evaluate(() => localStorage.getItem('ad.text')), JSON.stringify('Remember this.'));
  await page.close();

  const again = await context.newPage();
  await again.goto(app.url);
  await becomes(() => text(again), 'Remember this.');
  assert.equal(await again.locator('html').getAttribute('data-theme'), 'dark');
  assert.ok(await again.locator('#lang input[value="en"]').isChecked());
  assert.equal(await again.locator('#count').textContent(), '2 words · 14 chars');
});

test('settings: theme, text size and the switches that depend on Auto-correct', async t => {
  const { page } = await open(t, { context: { colorScheme: 'light' } });
  const html = page.locator('html');
  assert.equal(await html.getAttribute('data-theme'), 'light');
  await page.click('#openSettings');
  assert.ok(await page.locator('#settings').isVisible());

  await page.locator('#settings label', { hasText: 'Dark' }).click();
  assert.equal(await html.getAttribute('data-theme'), 'dark');
  assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#0b100f');

  await page.locator('[data-key="fontSize"]').fill('26');
  assert.equal(await page.locator('#sizeValue').textContent(), '26');
  assert.equal(await page.locator('#text').evaluate(el => getComputedStyle(el).fontSize), '26px');

  const capitalize = page.locator('[data-key="capitalize"]');
  assert.ok(await capitalize.isEnabled());
  await page.locator('[data-key="autocorrect"]').uncheck();
  assert.ok(await capitalize.isDisabled(), 'Capitalize needs Auto-correct');
  assert.ok(await page.locator('[data-key="dari"]').isDisabled());
  await page.locator('[data-key="autocorrect"]').check();
  assert.ok(await capitalize.isEnabled());

  await page.keyboard.press('Escape');
  await holds(() => page.locator('#settings').isHidden(), 'Escape closes the settings');
  assert.deepEqual(await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('ad.settings')); return [s.theme, s.fontSize, s.autocorrect]; }), ['dark', 26, true]);
});

test('settings change what is written: digits, auto punctuation, my corrections', async t => {
  const { page } = await open(t);
  const voice = speech(page);
  await page.click('#openSettings');
  await page.locator('[data-key="digits"]').selectOption('bn');
  await page.locator('[data-key="replacements"]').fill('আমিরুস = আমিরুছ');
  await page.click('#closeSettings');
  await page.click('#mic');
  await voice.say('আমিরুস এর বয়স 25 বছর');
  await becomes(() => text(page), 'আমিরুছ এর বয়স ২৫ বছর।');

  await page.click('#openSettings');
  await page.locator('[data-key="autoPunct"]').uncheck();
  await page.click('#closeSettings');
  await voice.say('এখানে কিছু নেই');
  await becomes(() => text(page), 'আমিরুছ এর বয়স ২৫ বছর। এখানে কিছু নেই');
});

test('the system theme is followed until a theme is chosen', async t => {
  const { page } = await open(t, { context: { colorScheme: 'dark' } });
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await becomes(() => page.locator('html').getAttribute('data-theme'), 'light');
});

test('Copy puts the whole text on the clipboard', { skip: ENGINE !== 'chromium' && 'only Chromium lets a test read the clipboard back' }, async t => {
  const { page, context } = await open(t);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.click('#copy');
  await becomes(() => toast(page), 'Nothing to copy');
  await page.locator('#text').fill('বাংলা and English');
  await page.click('#copy');
  await becomes(() => toast(page), 'Copied');
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'বাংলা and English');
});

test('Save downloads the text as a file', async t => {
  const { page } = await open(t);
  assert.equal(await page.locator('#shareLabel').textContent(), 'Save');
  await page.locator('#text').fill('প্রথম লাইন\nsecond line');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#share')]);
  assert.match(download.suggestedFilename(), /^dictation-\d{4}-\d\d-\d\d-\d\d-\d\d\.txt$/);
  assert.equal(fs.readFileSync(await download.path(), 'utf8'), 'প্রথম লাইন\nsecond line');
  await matches(() => toast(page), /^Saved as dictation-/);
});

test('when dictation cannot run, the page says why and what to do', async t => {
  const { page } = await open(t);
  const voice = speech(page);

  await voice.refuse('not-allowed');
  await page.click('#mic');
  await matches(() => notice(page), /^The microphone is blocked\. .*allow Microphone/);
  await becomes(() => pressed(page), 'false');
  await page.click('#noticeClose');
  assert.equal(await notice(page), '');

  await voice.refuse('audio-capture');
  await page.click('#mic');
  await matches(() => notice(page), /^No microphone found/);

  await voice.refuse('');
  await page.click('#mic');
  await becomes(() => status(page), 'Listening · বাংলা');
  assert.equal(await notice(page), '', 'starting again clears the old message');
  // The connection to the speech service drops: a few tries, then an explanation.
  for (let i = 0; i < 4; i++) await voice.error('network');
  await matches(() => notice(page), /^The speech service could not be reached/);
  await becomes(() => status(page), 'Ready');
});

test('Microsoft Edge: when its speech service keeps failing, the page names it and suggests Chrome', async t => {
  const edge = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0';
  const { page } = await open(t, { context: { userAgent: edge } });
  const voice = speech(page);
  await page.click('#mic');
  await becomes(() => status(page), 'Listening · বাংলা');
  for (let i = 0; i < 4; i++) await voice.error('network');
  await matches(() => notice(page), /^Microsoft Edge’s speech service could not be reached\. .* open this page in Google Chrome\.$/);
  await becomes(() => status(page), 'Ready');
});

test('a browser without speech recognition is told so at once', async t => {
  const { page } = await open(t, {
    speech: false,
    init: () => {
      for (const name of ['SpeechRecognition', 'webkitSpeechRecognition']) Object.defineProperty(window, name, { value: undefined, configurable: true });
    },
  });
  await matches(() => notice(page), /^This browser has no speech recognition\. Open this page in Google Chrome, or in Safari on a Mac\.$/);
  await page.click('#mic');
  assert.equal(await pressed(page), 'false');
});

test('two tabs: the other tab follows the text and the settings', async t => {
  const { page, context } = await open(t);
  const other = await context.newPage();
  await other.goto(app.url);
  await becomes(() => status(other), 'Ready');

  const voice = speech(page);
  await page.bringToFront();
  await page.locator('#lang label', { hasText: 'English' }).click();
  await page.click('#mic');
  await voice.say('written in the first tab');
  await page.click('#mic');
  await becomes(() => text(other), 'Written in the first tab.');
  await holds(() => other.locator('#lang input[value="en"]').isChecked());
});

test('the privacy page and the not-found page open and link home', async t => {
  const privacy = await open(t, { path: 'privacy.html' });
  assert.match(await privacy.page.locator('h1').textContent(), /Privacy/);
  assert.deepEqual(privacy.problems, []);
  await privacy.page.locator('a.home').click();
  await becomes(() => status(privacy.page), 'Ready');

  const page = await privacy.context.newPage();
  const response = await page.goto(app.url + 'no-such-page');
  assert.equal(response.status(), 404);
  assert.equal(await page.locator('h1').textContent(), 'This page does not exist');
  await page.locator('a.btn').click();
  await becomes(() => status(page), 'Ready');
});

test('storage that refuses to save is reported once, and dictation carries on', async t => {
  const { page } = await open(t, {
    init: () => {
      const real = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === 'ad.text') throw new DOMException('full', 'QuotaExceededError');
        return real.call(this, key, value);
      };
    },
  });
  const voice = speech(page);
  await page.click('#mic');
  await voice.say('এটা সেভ হবে না');
  await becomes(() => text(page), 'এটা সেভ হবে না।');
  await matches(() => notice(page), /^This browser is not saving your text/);
  await voice.say('তবুও লেখা চলে');
  await becomes(() => text(page), 'এটা সেভ হবে না। তবুও লেখা চলে।');
  await pause(100);
});
