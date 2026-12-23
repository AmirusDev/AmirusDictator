'use strict';
// Accessibility: every screen of the web app is checked with axe-core against WCAG 2.2 A and AA plus axe's
// best-practice rules, in both themes. Automated checks find perhaps half of all problems (contrast, names,
// roles, structure); they do not replace trying the app with a screen reader.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { devices } = require('playwright');
const { startApp, openApp, speech, ENGINE } = require('./helpers/app.js');
const { holds } = require('./helpers/wait.js');

const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const RULES = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

let app;
test.before(async () => { app = await startApp(); });
test.after(async () => { await app.close(); });

async function open(t, options) {
  const opened = await openApp(app, options);
  t.after(() => opened.context.close());
  return opened;
}
/* Runs axe on the page as it is now and fails with a readable list of what it found. */
async function check(page, what) {
  // Colors in the middle of a fade are not the real colors: let every animation that ends, end.
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter(a => Number.isFinite(a.effect.getComputedTiming().endTime))
    .map(a => a.finished.catch(() => {}))));
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(AXE);   // evaluated, not added as a script: the page's policy stays in force
  const result = await page.evaluate(rules => window.axe.run(document, { runOnly: { type: 'tag', values: rules } }), RULES);
  const found = result.violations.map(v => `${v.id} (${v.impact}): ${v.help}\n` +
    v.nodes.map(n => `    ${n.target.join(' ')}\n      ${n.failureSummary.replace(/\n\s*/g, ' ')}`).join('\n'));
  assert.deepEqual(found, [], `${what}: ${found.length} accessibility problem(s)\n${found.join('\n')}`);
  assert.ok(result.passes.length > 10, 'axe really ran');
}
async function openSettings(page) {
  await page.click('#openSettings');
  await holds(() => page.locator('#settings').isVisible());
  for (const fold of await page.locator('#settings details').all()) await fold.evaluate(el => { el.open = true; });
}

for (const scheme of ['light', 'dark']) {
  test(`the main page, ${scheme}: empty, listening, and with a notice`, async t => {
    const { page } = await open(t, { context: { colorScheme: scheme } });
    const voice = speech(page);
    await check(page, 'empty page');

    await page.click('#mic');
    await voice.say('আমি ভাত খাই');
    await voice.hear('তুমি কেমন');
    await check(page, 'while listening');

    await page.click('#mic');
    await voice.refuse('not-allowed');
    await page.click('#mic');
    await holds(() => page.locator('#notice').isVisible());
    await check(page, 'with a notice');

    await page.locator('#text').fill('x');
    await page.click('#clear');
    await holds(() => page.locator('#toast.show').isVisible());
    await check(page, 'with a message and its Undo button');
  });

  test(`settings, ${scheme}: every section, with the folded parts open`, async t => {
    const { page } = await open(t, { context: { colorScheme: scheme } });
    await openSettings(page);
    await check(page, 'settings');
    await page.locator('[data-key="autocorrect"]').uncheck();   // greys out the two switches that depend on it
    await check(page, 'settings with disabled switches');
  });

  test(`the mic window, ${scheme}`, async t => {
    const { page } = await open(t, { query: '?mini=1', context: { colorScheme: scheme, viewport: { width: 340, height: 168 } } });
    await check(page, 'mic window, idle');
    await page.click('#fm');
    await speech(page).hear('কিছু কথা');
    await check(page, 'mic window, listening');
  });

  test(`the privacy and not-found pages, ${scheme}`, async t => {
    const { page } = await open(t, { path: 'privacy.html', context: { colorScheme: scheme } });
    await check(page, 'privacy page');
    await page.goto(app.url + 'nowhere');
    await check(page, 'not-found page');
  });
}

test('on a phone: the main page and the settings sheet', { skip: ENGINE === 'firefox' && 'Firefox cannot emulate a phone' }, async t => {
  const { defaultBrowserType, ...iphone } = devices['iPhone 14'];   // eslint-disable-line no-unused-vars
  const { page } = await open(t, { context: iphone });
  await check(page, 'phone, main page');
  await openSettings(page);
  await check(page, 'phone, settings');
});

test('the keyboard alone reaches every control, in a sensible order', async t => {
  const { page } = await open(t);
  const order = [];
  for (let i = 0; i < 7; i++) {
    await page.keyboard.press('Tab');
    order.push(await page.evaluate(() => { const el = document.activeElement; return el.id || el.value || el.tagName; }));
  }
  // Language first, then the text, then the actions. (Undo joins in once there is something to undo.)
  assert.deepEqual(order, ['bn', 'openSettings', 'text', 'clear', 'mic', 'copy', 'share']);

  // The settings sheet keeps the keyboard inside itself and gives the focus back when it closes.
  await page.focus('#openSettings');
  await page.keyboard.press('Enter');
  await holds(() => page.locator('#settings').isVisible());
  assert.ok(await page.evaluate(() => document.getElementById('settings').contains(document.activeElement)), 'the focus moved into the sheet');
  for (let i = 0; i < 60; i++) await page.keyboard.press('Tab');
  assert.ok(await page.evaluate(() => document.getElementById('settings').contains(document.activeElement)), 'and stays there');
  await page.keyboard.press('Escape');
  await holds(() => page.locator('#settings').isHidden());
  assert.equal(await page.evaluate(() => document.activeElement.id), 'openSettings');
});

test('reduced motion: nothing keeps moving', async t => {
  const { page } = await open(t, { context: { reducedMotion: 'reduce' } });
  await page.click('#mic');
  await speech(page).hear('কিছু কথা');
  const running = await page.evaluate(() => document.getAnimations().filter(a => a.playState === 'running' && a.effect.getComputedTiming().duration > 50).length);
  assert.equal(running, 0);
});
