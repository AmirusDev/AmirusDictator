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
/* Puts the cursor at the end of the text, as a click behind the last word would. */
const toEnd = page => page.locator('#text').evaluate(el => { el.focus(); el.setSelectionRange(el.value.length, el.value.length); });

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

test('a mark spoken after a pause takes the place of the one the pause got by itself', async t => {
  const { page } = await open(t);
  const voice = speech(page);
  await page.click('#mic');
  await voice.say('আমি আজ স্কুলে যাব');
  await becomes(() => text(page), 'আমি আজ স্কুলে যাব।');
  await voice.say('দাঁড়ি');                 // the mark is there already: nothing to add
  await voice.say('কমা তুমি থাকো');          // another mark: the automatic one makes way for it
  await becomes(() => text(page), 'আমি আজ স্কুলে যাব, তুমি থাকো।');
  await voice.say('প্রশ্নবোধক চিহ্ন');
  await becomes(() => text(page), 'আমি আজ স্কুলে যাব, তুমি থাকো?');
  await page.click('#undo');
  await becomes(() => text(page), 'আমি আজ স্কুলে যাব, তুমি থাকো।', 'Undo gives the automatic mark back');
  await voice.say('প্রশ্নবোধক চিহ্ন');     // …as the automatic mark it was: said again, the spoken mark takes its place again
  await becomes(() => text(page), 'আমি আজ স্কুলে যাব, তুমি থাকো?');

  // Several marks in one go: the automatic one counts as the first of them when it is the same, and only then.
  await page.click('#clear');
  await page.click('#lang label:has(input[value="en"])');
  await becomes(() => voice.lang(), 'en-US');
  await voice.say('is it done');
  await voice.say('question mark exclamation mark');
  await becomes(() => text(page), 'Is it done?!');
  await voice.say('i was thinking');
  await voice.say('full stop full stop full stop');
  await becomes(() => text(page), 'Is it done?! I was thinking...');
  await voice.say('you did what');
  await voice.say('exclamation mark question mark');
  await becomes(() => text(page), 'Is it done?! I was thinking... You did what!?');
});

test('a pause in the middle of a decimal or a web address, and a quotation mark typed by hand', async t => {
  const { page } = await open(t);
  const voice = speech(page);
  await page.click('#mic');
  await page.click('#lang label:has(input[value="en"])');
  await becomes(() => voice.lang(), 'en-US');
  await voice.say('it went up by');
  await becomes(() => text(page), 'It went up by.');
  await voice.say('.5 percent');
  await becomes(() => text(page), 'It went up by .5 percent.');
  await voice.say('is it amirus');
  await becomes(() => text(page), 'It went up by .5 percent. Is it amirus?');
  await voice.say('.com');
  await becomes(() => text(page), 'It went up by .5 percent. Is it amirus.com.');

  // In the middle of a text the full stop of the pause goes, and the blank before the number stays.
  await page.locator('#text').fill('A good year. The next one is better.');
  await page.locator('#text').evaluate(el => el.setSelectionRange(13, 13));
  await voice.say('it went up by');
  await becomes(() => text(page), 'A good year. It went up by. The next one is better.');
  await voice.say('.5 percent');
  await becomes(() => text(page), 'A good year. It went up by .5 percent. The next one is better.');

  await page.locator('#text').fill('');
  await voice.say('he said comma');
  await becomes(() => text(page), 'He said,');
  await toEnd(page);
  await page.keyboard.type('"');
  await voice.say('we are going home comma');
  await becomes(() => text(page), 'He said,"we are going home,');
  await toEnd(page);
  await page.keyboard.type('"');
  await voice.say('and left');
  await becomes(() => text(page), 'He said,"we are going home," and left.');
});

test('only the mark the pause itself added makes way, and only where the cursor is', async t => {
  const { page } = await open(t);
  const voice = speech(page);
  await page.click('#mic');
  // A mark the writer typed in its place is theirs: a spoken one is added to it.
  await voice.say('আমি আজ স্কুলে যাব');
  await becomes(() => text(page), 'আমি আজ স্কুলে যাব।');
  await toEnd(page);
  await page.keyboard.press('Backspace');
  await page.keyboard.type('!');
  await voice.say('কমা তুমি থাকো');
  await becomes(() => text(page), 'আমি আজ স্কুলে যাব!, তুমি থাকো।');
  // So is what the writer typed behind the automatic mark.
  await page.keyboard.type(' ইত্যাদি.');
  await voice.say('কমা আরও আছে');
  await becomes(() => text(page), 'আমি আজ স্কুলে যাব!, তুমি থাকো। ইত্যাদি., আরও আছে।');

  // A phrase put in front of other words gets its mark there. A mark spoken later with the cursor at the end
  // of the text belongs to the end.
  await page.locator('#text').fill('শেষ কথা');
  await page.locator('#text').evaluate(el => el.setSelectionRange(0, 0));
  await voice.say('প্রথম কথা');
  await becomes(() => text(page), 'প্রথম কথা। শেষ কথা');
  await toEnd(page);
  await voice.say('কমা তাই না');
  await becomes(() => text(page), 'প্রথম কথা। শেষ কথা, তাই না।');
});

test('the app does not say it is ready before it is', async t => {
  let arrive;
  const slow = new Promise(done => { arrive = done; });
  const context = await app.browser.newContext();
  t.after(() => context.close());
  await context.route('**/app.js', async route => { await slow; await route.continue(); });
  const page = await context.newPage();
  await page.goto(app.url, { waitUntil: 'commit' });
  await becomes(() => page.locator('#status').textContent(), 'Loading…');
  arrive();
  await becomes(() => page.locator('#status').textContent(), 'Ready');
});

test('stopping and starting again at once loses nothing', async t => {
  for (const [browser, cutsOff] of [['Chrome: the old session answers while the new one listens', false], ['Safari: the new session cuts the old one off', true]]) {
    const { page, problems } = await open(t);
    const voice = speech(page);
    await voice.set({ slow: 400, cutsOff });
    await page.click('#mic');
    await voice.hear('আমি ভাত খাই');
    await becomes(() => page.locator('#interim').textContent(), 'আমি ভাত খাই');
    await page.click('#mic');
    await page.click('#mic');
    await becomes(() => status(page), 'Listening · বাংলা');
    assert.equal(await page.locator('#interim').textContent(), '', 'the preview is ready for the next words');
    await voice.hear('তারপর');
    await becomes(() => text(page), 'আমি ভাত খাই।', browser);
    assert.equal(await page.locator('#interim').textContent(), 'তারপর');
    await voice.say('তারপর ঘুমাই');
    await becomes(() => text(page), 'আমি ভাত খাই। তারপর ঘুমাই।', browser);
    assert.deepEqual(problems, []);
  }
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

  // A key that is held down repeats. Only the press itself counts, or the mic would flicker on and off.
  const starts = async () => (await voice.log()).filter(entry => entry.call === 'start').length;
  const before = await starts();
  await page.keyboard.down('Control');
  for (let i = 0; i < 4; i++) await page.keyboard.down('Space');
  await page.keyboard.up('Space');
  await becomes(() => status(page), 'Listening · English');
  await page.keyboard.down('Shift');
  for (let i = 0; i < 4; i++) await page.keyboard.down('KeyL');
  await page.keyboard.up('KeyL');
  await page.keyboard.up('Shift');
  await page.keyboard.up('Control');
  await becomes(() => status(page), 'Listening · বাংলা');
  await pause(150);
  assert.equal(await status(page), 'Listening · বাংলা');
  assert.equal(await starts() - before, 2, 'one session for the press of the mic key, one more for the new language');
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

  // Once a message has faded, its button is out of reach of the keyboard and of screen readers as well.
  await page.click('#clear');
  await becomes(() => toast(page), 'ClearedUndo');
  await page.locator('#toast').evaluate(el => el.classList.remove('show'));   // what happens by itself after six seconds
  await holds(() => page.locator('#toastAction').evaluate(el => getComputedStyle(el).visibility === 'hidden'));
  await page.locator('#toastAction').evaluate(el => el.focus());
  assert.notEqual(await page.evaluate(() => document.activeElement.id), 'toastAction');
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

test('settings close with a click beside them, but not when a drag from inside ends out there', async t => {
  const { page } = await open(t);
  const settings = page.locator('#settings');
  const opened = async () => {
    await page.click('#openSettings');
    await holds(() => settings.isVisible());
    await settings.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  };
  await opened();
  const field = page.locator('[data-key="replacements"]');
  await field.fill('whats app = WhatsApp');
  const box = await field.boundingBox();
  // Selecting the text backwards, the mouse easily ends up on the dimmed page beside the panel.
  await page.mouse.move(box.x + box.width - 10, box.y + 14);
  await page.mouse.down();
  await page.mouse.move(120, box.y + 14, { steps: 5 });
  await page.mouse.up();
  await pause(250);
  assert.ok(await settings.isVisible(), 'still open');
  assert.equal(await field.inputValue(), 'whats app = WhatsApp');

  await page.mouse.click(120, 300);
  await holds(() => settings.isHidden(), 'a click on the dimmed page closes them');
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

test('Copy where the browser has no clipboard API: the cursor stays where it was', async t => {
  const { page } = await open(t, {
    storage: { 'ad.text': 'প্রথম বাক্য। দ্বিতীয় বাক্য।' },
    init: () => { Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }); },
  });
  const voice = speech(page);
  await page.locator('#text').evaluate(el => { el.focus(); el.setSelectionRange(13, 13); el.blur(); });
  await page.click('#copy');
  await matches(() => toast(page), /^(?:Copied|Could not copy)/);
  assert.deepEqual(await page.locator('#text').evaluate(el => [el.selectionStart, el.selectionEnd, document.activeElement === el]), [13, 13, false],
    'copying the old way selects everything for a moment; the cursor is put back');
  // Pressed from the keyboard, the button still has the focus afterwards.
  await page.locator('#copy').focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'copy');
  assert.deepEqual(await page.locator('#text').evaluate(el => [el.selectionStart, el.selectionEnd]), [13, 13]);
  await page.click('#mic');
  await voice.say('মাঝখানে');
  await becomes(() => text(page), 'প্রথম বাক্য। মাঝখানে। দ্বিতীয় বাক্য।');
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

test('with "Keep listening" off, a speech service that cannot be reached is explained, not just switched off', async t => {
  const { page } = await open(t, { storage: { 'ad.settings': { keepListening: false } } });
  const voice = speech(page);
  await page.click('#mic');
  await voice.error('network');
  await matches(() => notice(page), /^The speech service could not be reached\./);
  assert.equal(await pressed(page), 'false');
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
  await other.click('#text');   // the cursor stays in its text box while the tab is in the background

  const voice = speech(page);
  await page.bringToFront();
  await page.locator('#lang label', { hasText: 'English' }).click();
  await page.click('#mic');
  await voice.say('written in the first tab');
  await page.click('#mic');
  await becomes(() => text(other), 'Written in the first tab.');
  await holds(() => other.locator('#lang input[value="en"]').isChecked());
});

test('two tabs: a tab that missed what the other one saved never puts its old copy over it', async t => {
  const { page: older, context } = await open(t, {
    storage: { 'ad.text': 'old text' },
    // A tab the browser has put to sleep hears nothing from the other tabs. This switch stands for the sleep.
    init: () => { window.addEventListener('storage', e => { if (window.__asleep) e.stopImmediatePropagation(); }, true); },
  });
  const saved = page => page.evaluate(() => JSON.parse(localStorage.getItem('ad.text')));
  await older.click('#text');
  await older.evaluate(() => { window.__asleep = true; });

  const newer = await context.newPage();
  await newer.goto(app.url);
  await becomes(() => text(newer), 'old text');
  await toEnd(newer);
  await newer.keyboard.type(' and a long dictation in the newer tab');
  await becomes(() => saved(newer), 'old text and a long dictation in the newer tab');
  await newer.locator('#lang label', { hasText: 'English' }).click();
  assert.equal(await text(older), 'old text', 'the sleeping tab has not heard of it');

  // The old tab goes into the background without having been changed: it has nothing to save.
  await older.evaluate(() => {
    Object.defineProperty(document, 'hidden', { get: () => true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pagehide'));
  });
  assert.equal(await saved(newer), 'old text and a long dictation in the newer tab');

  // Looked at again, it catches up with what it missed.
  await older.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await becomes(() => text(older), 'old text and a long dictation in the newer tab');
  await holds(() => older.locator('#lang input[value="en"]').isChecked(), 'the language chosen meanwhile, too');

  // Closed while it is behind once more: the newer text stays.
  await toEnd(newer);
  await newer.keyboard.type('. More');
  await becomes(() => saved(newer), 'old text and a long dictation in the newer tab. More');
  assert.equal(await text(older), 'old text and a long dictation in the newer tab');
  await older.close();
  await pause(250);
  assert.equal(await saved(newer), 'old text and a long dictation in the newer tab. More');
  assert.equal(await text(newer), 'old text and a long dictation in the newer tab. More');
});

test('a browser without <dialog> (Safari before 15.4): the page is whole, and the settings open as a plain panel', async t => {
  const { page, problems } = await open(t, {
    // Such a browser takes <dialog> for an unknown element: it has no showModal(), and nothing hides it while closed.
    prepare: context => context.route(app.url, async route => {
      const response = await route.fetch();
      const html = (await response.text()).replace(/<dialog\b/g, '<x-dialog').replace(/<\/dialog>/g, '</x-dialog>');
      await route.fulfill({ response, body: html });
    }),
  });
  const settings = page.locator('#settings');
  assert.equal(await settings.evaluate(el => el.tagName), 'X-DIALOG');
  assert.ok(await settings.isHidden(), 'the closed settings take no room');
  const view = page.viewportSize();
  const area = await page.locator('#text').boundingBox(), mic = await page.locator('#mic').boundingBox();
  assert.ok(area.height > view.height / 3, `the text area has its room (${area.height}px of ${view.height})`);
  assert.ok(mic.y > view.height / 2, 'the mic sits at the bottom');

  await page.click('#openSettings');
  await holds(() => settings.isVisible());
  assert.equal(await settings.evaluate(el => getComputedStyle(el).position), 'fixed');
  const panel = await settings.boundingBox();
  assert.ok(panel.y >= 0 && panel.y + panel.height <= view.height + 0.5, 'the panel fits the window');
  await page.locator('#settings label', { hasText: 'Dark' }).click();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  await page.click('#closeSettings');
  await holds(() => settings.isHidden());
  assert.ok((await page.locator('#text').boundingBox()).height > view.height / 3);
  assert.deepEqual(problems, []);
});

test('two tabs: a tab that took its own change back catches up with the other tab', async t => {
  const { page } = await open(t, { storage: { 'ad.text': 'shopping list' } });
  // A letter is typed here; before this tab has saved it, the other tab saves its text; then the letter is
  // deleted again. (All inside the 0.4 s a tab waits before it saves: played in one go, so that it always is.)
  await page.locator('#text').evaluate(el => {
    const type = value => { el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); };
    type('shopping listx');
    const theirs = JSON.stringify('shopping list\nmilk and eggs, dictated in the other tab');
    localStorage.setItem('ad.text', theirs);
    window.dispatchEvent(new window.StorageEvent('storage', { key: 'ad.text', newValue: theirs, storageArea: localStorage }));
    type('shopping list');
  });
  assert.equal(await text(page), 'shopping list', 'its own change is not thrown away while it lasts');
  await becomes(() => text(page), 'shopping list\nmilk and eggs, dictated in the other tab');
  await page.locator('#text').pressSequentially(' and bread');
  await becomes(() => page.evaluate(() => JSON.parse(localStorage.getItem('ad.text'))), 'shopping list\nmilk and eggs, dictated in the other tab and bread');
});

test('two tabs: what is typed in the other tab does not use up this tab\'s Undo', async t => {
  const { page, context } = await open(t);
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('ad.text')));
  await page.locator('#text').fill('my own text');
  await becomes(saved, 'my own text');
  await page.click('#clear');   // by mistake, and the Undo message is missed
  await becomes(saved, '');
  const other = await context.newPage();
  await other.goto(app.url);
  await becomes(() => status(other), 'Ready');
  // A tab that is typed in saves again and again: seventy times here.
  await other.locator('#text').evaluate(el => {
    for (let i = 1; i <= 70; i++) {
      el.value += i + ' ';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      window.dispatchEvent(new Event('pagehide'));   // saves at once, as leaving the page does
    }
  });
  await matches(() => text(page), / 70 $/);
  await page.click('#undo');
  assert.equal(await text(page), 'my own text');
});

test('back from another page: the language switch shows the language chosen meanwhile, and works', async t => {
  const { page, context } = await open(t);
  await page.goto(app.url + 'privacy.html');
  const other = await context.newPage();
  await other.goto(app.url);
  await other.locator('#lang label', { hasText: 'English' }).click();
  await becomes(() => other.evaluate(() => JSON.parse(localStorage.getItem('ad.settings')).lang), 'en');
  await other.close();

  await page.goBack();
  await becomes(() => status(page), 'Ready');
  await holds(() => page.locator('#lang input[value="en"]').isChecked());
  await page.locator('#lang label', { hasText: 'বাংলা' }).click();
  await becomes(() => page.evaluate(() => JSON.parse(localStorage.getItem('ad.settings')).lang), 'bn');
  await page.click('#mic');
  await becomes(() => status(page), 'Listening · বাংলা');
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
  await page.click('#noticeClose');
  await voice.say('তবুও লেখা চলে');
  await becomes(() => text(page), 'এটা সেভ হবে না। তবুও লেখা চলে।');
  await pause(700);   // longer than the page waits before it tries to save again
  assert.equal(await notice(page), '', 'said once, not after every phrase');
});
