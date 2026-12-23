'use strict';
// Checks that the static site hangs together: every file a page asks for exists, the service worker knows about
// the ones needed offline, and nothing would be stopped by the Content-Security-Policy.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const exists = file => fs.existsSync(path.join(ROOT, file));
const PAGES = ['index.html', 'privacy.html'];

/* The local files a page loads or links to. */
function references(html) {
  const found = new Set();
  for (const m of html.matchAll(/\s(?:href|src)="([^"#]+)"/g)) {
    const url = m[1];
    if (/^(?:https?:|mailto:|data:)/.test(url) || url === './') continue;
    found.add(url.replace(/^\/AmirusDictator\//, '').replace(/[?#].*$/, ''));
  }
  return [...found];
}
function shell() {
  const m = /const SHELL = \[([\s\S]*?)\];/.exec(read('sw.js'));
  assert.ok(m, 'sw.js lists its SHELL files');
  return [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]);
}
function pngSize(file) {
  const buf = fs.readFileSync(path.join(ROOT, file));
  assert.equal(buf.toString('latin1', 1, 4), 'PNG', file + ' is a PNG');
  return buf.readUInt32BE(16) + 'x' + buf.readUInt32BE(20);
}

for (const page of [...PAGES, '404.html']) {
  test(`${page}: every file it refers to exists`, () => {
    for (const ref of references(read(page))) assert.ok(exists(ref), `${page} refers to ${ref}, which does not exist`);
  });
}

for (const page of PAGES) {
  test(`${page}: nothing the Content-Security-Policy would block`, () => {
    const html = read(page);
    const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html);
    assert.ok(csp, 'the page declares a policy');
    assert.doesNotMatch(csp[1], /unsafe-inline|unsafe-eval|\*/, 'the policy has no loopholes');
    assert.match(csp[1], /default-src 'self'/);
    assert.match(csp[1], /object-src 'none'/);
    assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)[^>]*>/i, 'no inline script');
    assert.doesNotMatch(html, /<style[\s>]/i, 'no inline style sheet');
    assert.doesNotMatch(html, /\sstyle="/i, 'no style attribute');
    assert.doesNotMatch(html, /\son[a-z]+="/i, 'no inline event handler');
    assert.doesNotMatch(html, /(?:href|src)="https?:\/\/(?!amirusdev\.github\.io|github\.com)[^"]+\.(?:js|css|woff2?)"/i, 'no script, style or font from another site');
  });
}

test('the page may only talk to itself and the Windows helper', () => {
  const csp = /Content-Security-Policy" content="([^"]+)"/.exec(read('index.html'))[1];
  const helper = /const HELPER = '([^']+)'/.exec(read('app.js'))[1];
  assert.match(csp, new RegExp(`connect-src 'self' ${helper.replace(/[.]/g, '\\.')};`));
});

test('the service worker keeps every file the app needs to start', () => {
  const list = shell();
  assert.equal(new Set(list).size, list.length, 'no file is listed twice');
  for (const file of list) if (file !== './') assert.ok(exists(file), `sw.js lists ${file}, which does not exist`);
  for (const page of PAGES) {
    const needed = references(read(page)).filter(ref => /\.(?:js|css|woff2|webmanifest|html|svg)$/.test(ref) || /^icons\/(?:favicon|apple)/.test(ref));
    for (const ref of needed) assert.ok(list.includes(ref), `${ref} is used by ${page} but missing from SHELL in sw.js`);
    // It reads from the page which scripts and styles belong to it, and has to find all of them.
    const pattern = /html\.match\(\/(.+)\/g\)/.exec(read('sw.js'));
    assert.ok(pattern, 'sw.js looks for them');
    const parts = read(page).match(new RegExp(pattern[1], 'g')).map(found => found.split('"')[1]);
    assert.deepEqual(parts.sort(), needed.filter(ref => /\.(?:js|css)$/.test(ref)).sort(), `the parts of ${page}`);
  }
  for (const m of read('core/tokens.css').matchAll(/url\(\.\.\/([^)]+)\)/g)) assert.ok(list.includes(m[1]), `${m[1]} is used by tokens.css but missing from SHELL`);
});

test('fonts named in the style sheet exist', () => {
  const fonts = [...read('core/tokens.css').matchAll(/url\(\.\.\/([^)]+)\)/g)].map(m => m[1]);
  assert.equal(fonts.length, 3);
  for (const font of fonts) assert.ok(exists(font), font);
  assert.ok(exists('fonts/OFL.txt'), 'the font license ships with the fonts');
});

test('the web app manifest is valid and its icons are the size they claim', () => {
  const manifest = JSON.parse(read('manifest.webmanifest'));
  for (const key of ['name', 'short_name', 'start_url', 'display', 'background_color', 'theme_color']) assert.ok(manifest[key], key);
  // Changing these would make an installed copy look like a different app to the browser.
  assert.equal(manifest.start_url, '.');
  assert.equal(manifest.scope, '.');
  // Chrome and Edge read display_override and install the app as a window of its own. Safari on iPhone and iPad
  // does not, sees "browser", and makes a Home Screen icon that opens Safari: the one place where Apple lets a
  // page recognize speech. (tests/e2e/offline.test.js checks that Chrome still finds the app installable.)
  assert.equal(manifest.display, 'browser');
  assert.deepEqual(manifest.display_override, ['standalone']);
  assert.doesNotMatch(read('index.html'), /web-app-capable/, 'nothing that would force a web app window on iPhone');
  assert.ok(manifest.icons.some(i => i.sizes === '512x512' && i.purpose === 'any'));
  assert.ok(manifest.icons.some(i => i.sizes === '192x192' && i.purpose === 'any'));
  assert.ok(manifest.icons.some(i => i.purpose === 'maskable'));
  for (const icon of manifest.icons) assert.equal(pngSize(icon.src), icon.sizes, icon.src);
  assert.equal(pngSize('icons/apple-touch-icon.png'), '180x180');
});

test('the page fits phones: it reaches under the notch and makes room for the Android keyboard', () => {
  const viewport = read('index.html').match(/<meta name="viewport" content="([^"]*)">/)[1].split(/,\s*/);
  assert.ok(viewport.includes('width=device-width'));
  assert.ok(viewport.includes('viewport-fit=cover'));
  // Safari reports this key as unknown in its console; the end-to-end tests expect exactly that line
  // (tests/e2e/helpers/app.js). If the key goes, that allowance has to go with it.
  assert.ok(viewport.includes('interactive-widget=resizes-content'));
  assert.ok(!viewport.some(part => /user-scalable|maximum-scale/.test(part)), 'zooming is never switched off');
});

test('files other parts of the project depend on are still in place', () => {
  // android/build.sh copies the launcher icon from here; the helper and the app link to the downloads.
  for (const file of ['icon-192.png', 'icon-512.png', 'AmirusDictatorHelper.exe', 'AmirusDictator.apk', '.nojekyll']) assert.ok(exists(file), file);
});

test('one version number everywhere', () => {
  const version = require('../../package.json').version;
  assert.equal(/const VERSION = '([^']+)'/.exec(read('app.js'))[1], version, 'app.js');
});

test('the helper window is recognized before the page is drawn', () => {
  // The Windows helper looks for a window with this title (helper/Program.cs, MiniTitle).
  assert.match(read('helper/Program.cs'), /MiniTitle = "Amirus Dictator Mic"/);
  assert.match(read('boot.js'), /document\.title = 'Amirus Dictator Mic'/);
});
