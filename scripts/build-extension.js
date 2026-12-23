'use strict';
// Builds the Chrome extension.
//
//   node scripts/build-extension.js
//
// The extension's own files live in extension/. It also uses a few files the web app uses (the text clean-up,
// the speech engine, the design tokens and the font), which are copied in here so there is only one copy to edit.
// Output: dist/extension/ (load this folder with "Load unpacked") and AmirusDictatorExtension.zip in the
// repository root (the download offered by the web app, and the file to upload to the Chrome Web Store).

const fs = require('node:fs');
const path = require('node:path');
const { writeZip } = require('./zip.js');

const ROOT = path.join(__dirname, '..');
const SHARED = [
  'core/text.js',
  'core/speech.js',
  'core/tokens.css',
  'fonts/anek-bangla-bengali.woff2',
  'fonts/anek-bangla-latin-ext.woff2',
  'fonts/anek-bangla-latin.woff2',
  'fonts/OFL.txt',
];
const ZIP = path.join(ROOT, 'AmirusDictatorExtension.zip');

function walk(dir, base = dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, base, out);
    else out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

/* Every file of the built extension: Map of path inside the extension -> contents. */
function collect(root = ROOT) {
  const files = new Map();
  for (const name of walk(path.join(root, 'extension'))) files.set(name, fs.readFileSync(path.join(root, 'extension', name)));
  for (const name of SHARED) {
    if (files.has(name)) throw new Error(name + ' exists in extension/ and is also copied from the web app');
    files.set(name, fs.readFileSync(path.join(root, name)));
  }
  return files;
}

function build({ root = ROOT, out = path.join(root, 'dist', 'extension'), zip = ZIP } = {}) {
  const files = collect(root);
  fs.rmSync(out, { recursive: true, force: true });
  for (const [name, data] of files) {
    const target = path.join(out, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
  }
  if (zip) fs.writeFileSync(zip, writeZip(files));
  return { out, zip, files };
}

module.exports = { build, collect, SHARED, ZIP };

if (require.main === module) {
  const { out, zip, files } = build();
  const version = JSON.parse(files.get('manifest.json').toString('utf8')).version;
  const kb = n => (n / 1024).toFixed(0) + ' KB';
  console.log(`Amirus Dictator extension ${version}: ${files.size} files`);
  console.log(`  ${path.relative(ROOT, out)}${path.sep}   load this folder at chrome://extensions with "Load unpacked"`);
  console.log(`  ${path.relative(ROOT, zip)}   ${kb(fs.statSync(zip).size)}`);
}
