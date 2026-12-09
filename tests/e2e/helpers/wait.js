'use strict';
// Assertions that give the page a moment: what a test reads from a browser is often true a few frames later.

const assert = require('node:assert/strict');
const { isDeepStrictEqual } = require('node:util');

const TIMEOUT = 5000;
const pause = ms => new Promise(done => setTimeout(done, ms));

async function poll(read, good) {
  const deadline = Date.now() + TIMEOUT;
  for (;;) {
    let got, failed = null;
    try { got = await read(); } catch (err) { failed = err; }   // e.g. the page is between two documents
    if (!failed && good(got)) return got;
    if (Date.now() > deadline) { if (failed) throw failed; return got; }
    await pause(40);
  }
}

/* Waits until read() gives the expected value, then asserts it (so a failure shows what was there instead). */
async function becomes(read, expected, message) {
  assert.deepStrictEqual(await poll(read, got => isDeepStrictEqual(got, expected)), expected, message);
}
async function matches(read, pattern, message) {
  assert.match(String(await poll(read, got => pattern.test(String(got)))), pattern, message);
}
async function holds(read, message) {
  assert.ok(await poll(read, Boolean), message);
}

module.exports = { becomes, matches, holds, pause };
