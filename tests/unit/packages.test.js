'use strict';
// What npm installs: the tools at the top, and the editors for `npm run test:editors` in tests/editors/. Nothing
// of it ships. Each package is named at one exact version, and the lockfile beside it says the same.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const read = file => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));

for (const folder of ['', 'tests/editors']) {
  const name = folder || 'the repository';
  const manifest = read(path.join(folder, 'package.json')), wanted = manifest.devDependencies;
  const lock = read(path.join(folder, 'package-lock.json'));

  test(`${name}: every package is named at one exact version, and the lockfile agrees`, () => {
    assert.equal(manifest.dependencies, undefined, 'nothing here is needed to run the app: tools and tests only');
    assert.deepEqual(lock.packages[''].devDependencies, wanted);
    for (const [pkg, version] of Object.entries(wanted)) {
      assert.match(version, /^\d+\.\d+\.\d+$/, pkg);
      assert.equal(lock.packages['node_modules/' + pkg].version, version, pkg);
    }
  });

  test(`${name}: everything in the lockfile comes from the npm registry, with a checksum`, () => {
    for (const [where, pkg] of Object.entries(lock.packages)) {
      if (!where) continue;
      assert.match(pkg.resolved, /^https:\/\/registry\.npmjs\.org\//, where);
      assert.match(pkg.integrity, /^sha512-/, where);
    }
  });
}
