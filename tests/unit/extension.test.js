'use strict';
// Checks the Chrome extension as a package: the manifest asks for no more than it says, every file it and its
// pages name is there, nothing in it could run code or load anything from elsewhere, and the zip that is
// committed for download is what the sources build.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { collect, SHARED, ZIP } = require('../../scripts/build-extension.js');
const { writeZip, readZip, crc32 } = require('../../scripts/zip.js');

const ROOT = path.resolve(__dirname, '../..');
const files = collect();
const text = name => files.get(name).toString('utf8');
const manifest = JSON.parse(text('manifest.json'));
const pages = [...files.keys()].filter(name => name.endsWith('.html'));
const scripts = [...files.keys()].filter(name => name.endsWith('.js'));

test('the manifest: Manifest V3, and only the permissions the extension explains', () => {
  assert.equal(manifest.manifest_version, 3);
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(manifest.permissions, ['activeTab', 'scripting', 'offscreen', 'storage', 'contextMenus']);
  assert.deepEqual(manifest.optional_host_permissions, ['<all_urls>'], 'every website only if the user turns that on');
  // Nothing that would put the extension into pages by itself, or let pages or other extensions reach it.
  for (const key of ['host_permissions', 'content_scripts', 'web_accessible_resources', 'externally_connectable',
    'optional_permissions', 'content_security_policy', 'sandbox', 'update_url', 'key']) {
    assert.equal(manifest[key], undefined, `the manifest has no "${key}"`);
  }
});

test('the manifest: what the Chrome Web Store requires', () => {
  assert.ok(manifest.name.length <= 75, 'the name fits (75 characters)');
  assert.ok(manifest.description.length <= 132, 'the description fits (132 characters)');
  assert.deepEqual(Object.keys(manifest.icons), ['16', '32', '48', '128']);
  assert.ok(Number(manifest.minimum_chrome_version) >= 116, 'chrome.runtime.getContexts needs Chrome 116');
});

test('the manifest: every file it names is in the package', () => {
  const named = [
    ...Object.values(manifest.icons), ...Object.values(manifest.action.default_icon),
    manifest.background.service_worker, manifest.options_ui.page,
  ];
  for (const name of named) assert.ok(files.has(name), `${name} is in the package`);
});

test('icons are PNGs of the size their name says', () => {
  for (const name of [...files.keys()].filter(n => /^icons\/.+\.png$/.test(n))) {
    const png = files.get(name), size = Number(/-(\d+)\.png$/.exec(name)[1]);
    assert.equal(png.toString('latin1', 1, 4), 'PNG', name);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [size, size], name);
  }
});

test('the keyboard shortcuts in the manifest are the ones the code and the settings page know', () => {
  assert.deepEqual(Object.keys(manifest.commands), ['_execute_action', 'toggle-language']);
  assert.match(text('background.js'), /command === 'toggle-language'/);
  assert.match(text('options.js'), /_execute_action/);
  assert.match(text('options.js'), /toggle-language/);
});

for (const page of pages) {
  test(`${page}: loads only files of the package, and has no code of its own`, () => {
    const html = text(page);
    const loaded = [...html.matchAll(/<(?:script|link|img)\b[^>]*?\s(?:src|href)="([^"]+)"/g)].map(m => m[1]);
    assert.ok(loaded.length > 0);
    for (const ref of loaded) {
      assert.doesNotMatch(ref, /^(?:[a-z]+:)?\/\//i, `${ref} comes from the package, not from the web`);
      assert.ok(files.has(ref), `${page} loads ${ref}, which is not in the package`);
    }
    // Chrome's policy for extension pages refuses these anyway; they would be silent failures.
    assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)[^>]*>/i, 'no inline script');
    assert.doesNotMatch(html, /\son[a-z]+="/i, 'no inline event handler');
    assert.doesNotMatch(html, /javascript:/i);
    for (const m of html.matchAll(/<a\b[^>]*\shref="(https?:[^"]+)"[^>]*>/g)) {
      assert.match(m[1], /^https:\/\/(?:amirusdev\.github\.io|github\.com\/AmirusDev)\//, 'links go to the project’s own pages');
      assert.match(m[0], /rel="noopener"/);
    }
  });
}

test('the scripts the service worker loads and puts into pages are in the package', () => {
  const background = text('background.js');
  const imported = [...background.matchAll(/importScripts\(([^)]*)\)/g)].flatMap(m => [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]));
  assert.deepEqual(imported, ['shared.js']);
  const injected = /executeScript\(\{[^}]*\}, files: \[([^\]]+)\]/.exec(background);
  assert.ok(injected, 'background.js injects a list of files');
  const list = [...injected[1].matchAll(/'([^']+)'/g)].map(x => x[1]);
  assert.deepEqual(list, ['core/text.js', 'shared.js', 'content.js']);
  for (const name of [...imported, ...list]) assert.ok(files.has(name), `${name} is in the package`);
  // The settings page cannot be injected into, so it loads the same scripts itself, in the same order.
  const own = [...text('options.html').matchAll(/<script defer src="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(own.slice(0, list.length), list);
  for (const page of ['offscreen.html', 'mic.html', 'blocked.html']) assert.match(background + text('mic.js'), new RegExp(page.replace('.', '\\.')));
});

test('nothing in the package sends anything anywhere, or runs text as code', () => {
  for (const name of scripts) {
    const code = text(name);
    assert.doesNotMatch(code, /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|\bimport\s*\(/, `${name} makes no network request`);
    assert.doesNotMatch(code, /\beval\s*\(|new Function|setTimeout\s*\(\s*['"`]/, `${name} does not run text as code`);
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/, `${name} never builds HTML from text`);
    for (const m of code.matchAll(/https?:\/\/[^\s'"`)]+/g)) {
      assert.match(m[0], /^https:\/\/(?:amirusdev\.github\.io\/AmirusDictator|github\.com\/AmirusDev\/AmirusDictator)/, `${name} names only the project’s own pages`);
    }
  }
});

test('the package holds the extension’s files and the files it shares with the web app, and no others', () => {
  for (const name of SHARED) assert.deepEqual(files.get(name), fs.readFileSync(path.join(ROOT, name)), `${name} is the web app’s copy`);
  const extras = [...files.keys()].filter(name => !SHARED.includes(name) && !fs.existsSync(path.join(ROOT, 'extension', name)));
  assert.deepEqual(extras, []);
  for (const name of files.keys()) assert.doesNotMatch(name, /(?:^|\/)\.|\.map$|\.test\.js$|node_modules/, `${name} belongs in a release`);
});

test('zip: the same files always make the same archive, and it reads back unchanged', () => {
  const sample = new Map([
    ['b/two.txt', Buffer.from('দ্বিতীয় ফাইল\n'.repeat(50), 'utf8')],
    ['a.bin', Buffer.from([0, 255, 1, 254, 2, 253])],
    ['empty.txt', Buffer.alloc(0)],
    ['নাম.txt', Buffer.from('a name that is not ASCII')],
  ]);
  const archive = writeZip(sample);
  assert.deepEqual(writeZip(new Map([...sample].reverse())), archive, 'the order the files are given in does not matter');
  const back = readZip(archive);
  assert.deepEqual([...back.keys()], [...sample.keys()].sort());
  for (const [name, data] of sample) assert.deepEqual(back.get(name), data, name);
  assert.equal(crc32(Buffer.from('123456789')), 0xCBF43926);
  assert.throws(() => writeZip(new Map([['../outside.txt', Buffer.from('x')]])), /Bad path/);
  assert.throws(() => writeZip(new Map([['/absolute.txt', Buffer.from('x')]])), /Bad path/);
});

test('zip: a damaged archive is refused', () => {
  const archive = writeZip(new Map([['a.txt', Buffer.from('hello hello hello hello hello hello')]]));
  const damaged = Buffer.from(archive);
  damaged[30 + 'a.txt'.length + 3] ^= 0xFF;   // inside the packed contents of the entry
  assert.throws(() => readZip(damaged));
  assert.throws(() => readZip(Buffer.from('not a zip file at all')));
});

test('AmirusDictatorExtension.zip is what the sources build (run "npm run build:extension" after changing them)', () => {
  assert.ok(fs.existsSync(ZIP), 'the zip is in the repository');
  const packed = readZip(fs.readFileSync(ZIP));
  assert.deepEqual([...packed.keys()], [...files.keys()].sort(), 'the same list of files');
  for (const [name, data] of files) assert.ok(packed.get(name).equals(data), `${name} in the zip is up to date`);
});
