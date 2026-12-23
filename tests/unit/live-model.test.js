'use strict';
// The live typer against a recognizer that keeps changing its mind at random, in the ways real ones do: it joins words
// or puts a hyphen between them, turns spoken numbers into digits, mishears the last word at first, and goes on with the
// next phrase before it has finished this one. Whatever it does, each word has to be typed once and in its place. Only
// where it is not certain that all of a number was typed, it may come again, and then with everything that follows it.
// Each run follows from its number alone.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createLiveTyper } = require('../../core/live.js');
const { DEFAULTS } = require('../../core/text.js');
const { random } = require('./helpers/random.js');

const RUNS = 3000;
const NUMBERS = [['two hundred and fifty', '250'], ['nineteen hundred and ninety nine', '1999'], ['thirty six', '36'],
  ['0 1 7 1 2 3 4 5 6 7 8', '01712345678'], ['8 3 4', '834'], ['ninety', '90']];

function run(seed) {
  const next = random(seed), history = [];
  const chance = p => next() < p, between = (a, b) => a + Math.floor(next() * (b - a + 1)), pick = list => list[between(0, list.length - 1)];
  const fail = why => { throw new assert.AssertionError({ message: `run ${seed}: ${why}\n${history.join('\n')}` }); };
  const numbers = NUMBERS.slice();
  let made = 0;
  const word = () => { made++; return pick('bdfgklmnprst') + pick('aeiou') + pick('bdfgklmnprst') + 'aeiou'[made % 5] + 'xzvwjq'[made % 6] + String.fromCharCode(97 + made % 26, 97 + (made / 26 | 0)); };

  /* A part of a phrase: `spoken` are the words it is reported as at first, `written` those that take their place once
     `after` more words have been said, or at the end of the phrase. `words`: what has to be typed of it. */
  const plain = () => { const words = [chance(0.2) ? pick(['the', 'and', 'of', 'you']) : word()]; return { spoken: words, written: words, words }; };
  const odd = () => {
    const words = [word(), word()], after = chance(0.4) ? Infinity : between(0, 4);
    const [number, digits] = numbers.splice(between(0, numbers.length - 1), 1)[0];   // each only once in a run
    return pick([
      { spoken: words, written: [words.join('')], words, after }, { spoken: words, written: [words.join('-')], words, after },
      { spoken: [words.join('')], written: words, words, after },
      { spoken: number.split(' '), written: [digits], words: number.split(' '), after, digits },
    ]);
  };
  const phrases = Array.from({ length: between(1, 4) }, () => {
    const parts = Array.from({ length: between(2, 9) }, plain);
    if (chance(0.7)) parts.splice(between(0, parts.length), 0, odd());
    return parts;
  });

  let typed = '';
  const typer = createLiveTyper({ settings: () => Object.assign({}, DEFAULTS, { liveType: true }), send(text) { typed += text; history.push('  types ' + JSON.stringify(text)); } });
  const count = parts => parts.reduce((sum, part) => sum + part.spoken.length, 0);
  const report = (parts, heard) => {
    const words = [];
    for (const { spoken, written, after } of parts) {
      if (heard <= 0) break;
      words.push(...(heard - spoken.length >= (after || 0) ? written : spoken.slice(0, heard)));
      heard -= spoken.length;
    }
    if (chance(0.15)) words[words.length - 1] = word();
    history.push(words.join(' '));
    typer.interim(words.join(' '), 'en', 1);
  };
  let heard = 0;
  phrases.forEach((parts, i) => {
    const following = chance(0.3) && phrases[i + 1] || [], ahead = Math.min(count(following), between(1, 6));
    while (heard < count(parts) + ahead) report(parts.concat(following), heard = Math.min(heard + (chance(0.2) ? 2 : 1), count(parts) + ahead));
    const words = parts.flatMap(part => part.written).join(' ');
    history.push('finished: ' + words);
    typer.final(words, 'en', 1);
    if ((heard = ahead)) report(following, heard);
  });

  const out = typed.toLowerCase().replace(/[^a-z\d]/g, ''), all = phrases.flat();
  let at = 0, part = 0, done = 0;   // done: how many words of this part
  const take = text => { if (!out.startsWith(text, at)) return false; at += text.length; return true; };
  for (;;) {
    const { words, digits } = all[part] || {}, again = all.findIndex((p, i) => i < part && p.digits && !p.again && take(p.digits));
    if (again >= 0) { all[again].again = true; part = again + 1; done = 0; }
    else if (!words) break;
    else if (take(words[done])) { if (++done === words.length) { part++; done = 0; } }
    else if (digits && take(digits)) { part++; done = 0; }
    else fail(`"${words.slice(done).join(' ')}" is missing at: ${out.slice(at)}`);
  }
  if (at < out.length) fail('typed twice: ' + out.slice(at));
}

test(`${RUNS} dictations with a recognizer that keeps rewording: every word is typed once, in its place`, () => {
  for (let seed = 1; seed <= RUNS; seed++) run(seed);
});
