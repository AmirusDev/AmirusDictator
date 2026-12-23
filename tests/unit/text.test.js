'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '../..');
const T = require('../../core/text.js');
const makeLegacy = require('../fixtures/legacy-text.js');
const phrases = require('../fixtures/phrases.json');

const settingsFor = extra => Object.assign({}, T.DEFAULTS, extra);

test('phrases come out as expected', async t => {
  for (const p of phrases) {
    await t.test(p.name, () => {
      const got = T.processPhrase(p.raw, p.before, { settings: settingsFor(p.settings), lang: p.lang, partial: p.partial, whole: p.whole });
      assert.equal(got, p.want);
    });
  }
});

test('the original implementation agrees on every phrase that is not an intentional fix', () => {
  for (const p of phrases) {
    if (p.legacy === false) continue;
    const legacy = makeLegacy(Object.assign({ lang: p.lang }, settingsFor(p.settings)));
    assert.equal(legacy.processPhrase(p.raw, p.before, p.partial, p.whole), p.want, p.name);
  }
});

/* ---------- generated phrases: the rewrite must behave exactly like the original ---------- */
function rng(seed) {   // mulberry32: small, seedable, good enough to shuffle words
  return () => {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const WORDS = ['আমি', 'তুমি', 'ভাত', 'খাই', 'কেন', 'কেনাকাটা', 'কি', 'কী', 'কোথায়', 'নাকি', 'কিন্তু', 'তবে', 'কারণ', 'কমা', 'কমান্ড',
  'দাঁড়ি', 'দাড়ি', 'নতুন', 'লাইন', 'প্যারাগ্রাফ', 'পরের', 'প্রশ্নবোধক', 'চিহ্ন', 'বিস্ময়', 'কোলন', 'সেমিকোলন', 'আমিরুস', 'বাংলা',
  'i', 'I', 'hello', 'world', 'how', 'what', 'is', 'but', 'But', 'renew', 'new', 'line', 'New', 'Line', 'paragraph', 'comma', 'Comma',
  'full', 'stop', 'question', 'mark', 'exclamation', 'point', 'colon', 'semicolon', 'whats', 'app', 'cat', 'category', 'um', 'ab',
  '25', '1,000', '৭', '২৫', 'x', 'it', 'a'];
const GLUE = [' ', ' ', ' ', ' ', ' ', ' ', '  ', '\t', '', '', ',', ', ', '.', '. ', '? ', '! ', '।', '। ', ';', ': ', '\n', ' \n ', '(', ') ', '"', '-'];
const BEFORES = ['', '', 'Hello', 'Hello ', 'Hello.', 'Hello. ', 'আমি', 'আমি।', 'আমি। ', 'line\n', 'a,', 'x  ', '(', 'end?'];
const RULES = ['', '', 'whats app = WhatsApp', 'cat = dog\nআমিরুস = আমিরুছ', 'ab ab = pair', 'um = ', 'i = eye\n=bad\nno rule here', 'x = y', 'hello = Hello!'];
const pick = (r, list) => list[Math.floor(r() * list.length)];
const startsWithBengaliDigit = s => /^[০-৯]/.test(s);

function randomCase(r) {
  let raw = '';
  const n = 1 + Math.floor(r() * 9);
  for (let i = 0; i < n; i++) {
    const word = pick(r, WORDS);
    let glue = i ? pick(r, GLUE) : '';
    // Punctuation directly followed by a Bengali digit is the one intentional difference (see phrases.json).
    if (startsWithBengaliDigit(word) && /[,?!।;]$/.test(raw + glue)) glue += ' ';
    raw += glue + word;
  }
  if (r() < 0.2) raw += pick(r, GLUE);
  const settings = {
    autocorrect: r() < 0.8, capitalize: r() < 0.8, dari: r() < 0.8, commands: r() < 0.85, autoPunct: r() < 0.8,
    digits: pick(r, ['keep', 'keep', 'bn', 'en']), replacements: pick(r, RULES),
  };
  const partial = r() < 0.15;
  return { raw, before: pick(r, BEFORES), lang: r() < 0.6 ? 'bn' : 'en', settings, partial, whole: !partial && r() < 0.1 ? 'how ' + raw : undefined };
}

/* Intentional fix: a word that carries its capital further on (iPhone; here, two words the generator glued
   together) keeps its small first letter at the start of a sentence. True when nothing else differs. */
function onlyMixedCaseWordsDiffer(got, old) {
  if (got.length !== old.length) return false;
  for (let i = 0; i < got.length; i++) {
    if (got[i] === old[i]) continue;
    if (old[i] !== got[i].toUpperCase() || !/^[a-z]+[A-Z]/.test(got.slice(i))) return false;
  }
  return true;
}

test('30,000 generated phrases match the original implementation', () => {
  const r = rng(20261209);
  let compared = 0;
  for (let i = 0; i < 30000; i++) {
    const c = randomCase(r);
    const got = T.processPhrase(c.raw, c.before, { settings: c.settings, lang: c.lang, partial: c.partial, whole: c.whole });
    let old = makeLegacy(Object.assign({ lang: c.lang }, c.settings)).processPhrase(c.raw, c.before, c.partial, c.whole);
    // Intentional fix: a phrase that a correction emptied no longer leaves a stray space behind.
    if (got === '' && old.trim() === '') continue;
    // Intentional fix: a mark spoken right after the same mark is not doubled (phrases.json has the cases).
    const mark = c.before.replace(/[ \t]+$/, '').slice(-1);
    if (/[,.?!।;:]/.test(mark) && old.charAt(0) === mark) continue;
    // Intentional fix: no space after an opening bracket.
    if (c.before === '(') old = old.replace(/^ /, '');
    if (got !== old && !onlyMixedCaseWordsDiffer(got, old)) assert.equal(got, old, 'phrase ' + JSON.stringify(c));
    compared++;
  }
  assert.ok(compared > 29000, 'most cases should be compared, got ' + compared);
});

/* ---------- replaceBounded: the stand-in for lookbehind ---------- */
test('replaceBounded matches what a lookbehind would do in the awkward cases', () => {
  const notAfterWord = (text, i) => i === 0 || !/[\p{L}\p{M}\p{N}]/u.test(text[i - 1]);
  const core = () => /(?:new\s+line)(?![\p{L}\p{M}\p{N}])[ \t]*/giu;
  const legacy = /[ \t]*(?<![\p{L}\p{M}\p{N}])(?:new\s+line)(?![\p{L}\p{M}\p{N}])[ \t]*/giu;
  for (const text of ['new line new line', 'xnew line new line', 'renew line new line x', 'a new line  new line b', 'new linenew line', '  new line', 'anew line']) {
    assert.equal(T.replaceBounded(text, core(), notAfterWord, '\n', true), text.replace(legacy, '\n'), JSON.stringify(text));
  }
  const pair = () => /ab\s+ab(?![\p{L}\p{M}\p{N}])/giu;
  const legacyPair = /(?<![\p{L}\p{M}\p{N}])ab\s+ab(?![\p{L}\p{M}\p{N}])/giu;
  for (const text of ['xab ab ab', 'ab ab ab ab', 'ab ab', 'cab ab']) {
    assert.equal(T.replaceBounded(text, pair(), notAfterWord, 'P', false), text.replace(legacyPair, () => 'P'), JSON.stringify(text));
  }
  // The search goes on right behind the first character of a match that was refused: the next one can start there.
  const dashes = () => /--(?![\p{L}\p{M}\p{N}])/gu;
  const legacyDashes = /(?<![\p{L}\p{M}\p{N}])--(?![\p{L}\p{M}\p{N}])/gu;
  for (const text of ['x---', 'x----', '---', 'x-- --']) {
    assert.equal(T.replaceBounded(text, dashes(), notAfterWord, 'D', false), text.replace(legacyDashes, 'D'), JSON.stringify(text));
  }
  // A match that starts with a character of two units (an emoji) and is refused must not be found again and again.
  const emoji = () => /😀(?![\p{L}\p{M}\p{N}])/giu;
  const legacyEmoji = /(?<![\p{L}\p{M}\p{N}])😀(?![\p{L}\p{M}\p{N}])/giu;
  for (const text of ['a😀', 'a😀 😀', '😀😀', 'x😀😀 😀y', '😀', 'ক😀খ 😀']) {
    assert.equal(T.replaceBounded(text, emoji(), notAfterWord, 'S', false), text.replace(legacyEmoji, 'S'), JSON.stringify(text));
  }
});

test('a correction that starts with an emoji works, and cannot hang a phrase where it does not apply', () => {
  const settings = settingsFor({ replacements: '😀 = smile\n👍 = ঠিক আছে' });
  assert.equal(T.processPhrase('ok😀 fine', '', { settings, lang: 'en' }), 'Ok😀 fine.', 'glued to a word: left alone, like any correction');
  assert.equal(T.processPhrase('ok 😀 fine', '', { settings, lang: 'en' }), 'Ok smile fine.');
  assert.equal(T.processPhrase('ভালো👍', '', { settings, lang: 'bn' }), 'ভালো👍।');
  assert.equal(T.processPhrase('ভালো 👍', '', { settings, lang: 'bn' }), 'ভালো ঠিক আছে।');
});

test('the caller can ask whether automatic punctuation closed the phrase', () => {
  const settings = settingsFor();
  const ask = (raw, before, more) => { const note = {}; T.processPhrase(raw, before, Object.assign({ settings, lang: 'bn', note }, more)); return note.auto; };
  assert.equal(ask('আমি যাব', ''), true);
  assert.equal(ask('আমি যাব দাঁড়ি', ''), false, 'the mark was spoken');
  assert.equal(ask('কমা', 'আমি যাব।'), false);
  assert.equal(ask('আমি যাব', '', { partial: true }), false, 'a phrase still being spoken is not closed');
  assert.equal(ask('আমি যাব', '', { settings: settingsFor({ autoPunct: false }) }), false);
});

test('the caller can ask whether the phrase starts with a mark that can take the place of an automatic one', () => {
  const settings = settingsFor();
  const ask = (raw, before) => { const note = {}; const chunk = T.processPhrase(raw, before, { settings, lang: 'en', note }); return [chunk, note.mark]; };
  assert.deepEqual(ask('comma and then', 'Done.'), [', and then.', true]);
  assert.deepEqual(ask('question mark exclamation mark', 'Is it done.'), ['?!', true]);
  // The mark was there already: what follows it goes on from there, and it has to stay.
  assert.deepEqual(ask('question mark exclamation mark', 'Is it done?'), ['!', false]);
  assert.deepEqual(ask('full stop full stop full stop', 'I was thinking.'), ['..', false]);
  assert.deepEqual(ask('full stop', 'Done.'), ['', false], 'nothing is left of the phrase');
  // The dot of a number or a web address: with it, the automatic mark in front was one too many.
  assert.deepEqual(ask('.5 percent', 'It went up by.'), [' .5 percent.', true]);
  assert.deepEqual(ask('.com', 'Is it Amirus?'), ['.com.', true]);
  assert.deepEqual(ask('.com', 'Amirus.'), ['com.', false], 'that is the dot of the address already');
  assert.deepEqual(ask(':) fine', 'Hello.'), [':) fine.', false], 'a face is no mark');
  assert.deepEqual(ask('and then', 'Done.'), [' And then.', false]);
});

test('a replacement is inserted literally, even when it looks like a pattern', () => {
  const settings = settingsFor({ replacements: 'price = $& $1 \\n', autoPunct: false, autocorrect: false });
  assert.equal(T.processPhrase('the price', '', { settings, lang: 'en' }), 'the $& $1 \\n');
});

test('a phrase is processed in the language it was spoken in, whatever is selected now', () => {
  const settings = settingsFor();
  assert.equal(T.processPhrase('ok', '', { settings, lang: 'bn' }), 'Ok।');
  assert.equal(T.processPhrase('ok', '', { settings, lang: 'en' }), 'Ok.');
});

test('into the middle of a text: the new words are kept apart from the word behind the cursor', () => {
  const settings = settingsFor();
  const say = (raw, before, after, more) => T.processPhrase(raw, before, Object.assign({ settings, lang: 'en', after }, more));
  assert.equal(say('thank you', 'Dear Rahim, ', 'Yours'), 'thank you. ');
  assert.equal(say('thank you', 'Dear Rahim, ', ' Yours'), 'thank you.', 'a space is there already');
  assert.equal(say('thank you', 'Dear Rahim, ', '\nYours'), 'thank you.', 'the line ends here');
  assert.equal(say('thank you', 'Dear Rahim, ', ''), 'thank you.', 'nothing follows');
  assert.equal(say('thank you', '(he said ', ')'), 'thank you.', 'closing punctuation stays attached');
  // The quotation mark behind the cursor closes the open one, whatever other marks the text has.
  for (const before of ['He said "', 'I am 5\'6" tall. He said "', 'He said \'', 'He said “', 'He said ‘']) {
    for (const mark of ['"', '\'', '”', '’']) {
      for (const after of [' and left', '', '.', '\nNext line', '—and left', '-style', '…', '"', '\'']) {
        assert.equal(say('thank you', before, mark + after), 'thank you.', before + '|' + mark + after);
      }
    }
  }
  // An ending can follow it directly: "…"র. Then the number of marks on the line tells.
  const bangla = (raw, before, after) => T.processPhrase(raw, before, { settings, lang: 'bn', after });
  assert.equal(bangla('আলো', '"প্রথম ', '"র সম্পাদক'), 'আলো।');
  assert.equal(bangla('আলো', 'একটি 15" পর্দা\n"প্রথম ', '"র সম্পাদক\nএকটি 15" পর্দা'), 'আলো।', 'on that line only');
  assert.equal(say('then', 'First ', '"quoted" words'), 'then. ', 'a quotation mark that opens is a word like any other');
  assert.equal(say('then', 'The 15" one, ', '"quoted" words'), 'then. ', 'also with an inch mark in front');
  assert.equal(say('then', 'One "quoted" word, ', '"another" one'), 'then. ');
  assert.equal(say('then', 'First ', '\'quoted\' words'), 'then. ');
  assert.equal(say('then', 'An open " on the line above\n', '"quoted\nand " below'), 'Then. ', 'only the line itself counts');
  assert.equal(say('new line', 'one', 'two'), '\n', 'a line break needs no space');
  assert.equal(say('thank', 'Dear Rahim, ', 'Yours', { partial: true }), 'thank', 'live typing is still in the middle of the phrase');
  assert.equal(T.processPhrase('আমি', '', { settings, lang: 'bn', after: 'ভাত' }), 'আমি। ');
  assert.equal(T.processPhrase('thank you', '', { settings: settingsFor({ autocorrect: false }), lang: 'en', after: 'Yours' }), 'thank you.', 'not with clean-up switched off');
});

test('two-word commands are known to live typing by their first word', () => {
  for (const w of ['নতুন', 'new', 'full', 'question', 'exclamation', 'প্রশ্নবোধক']) assert.ok(T.CMD_FIRST.has(w), w);
  assert.ok(!T.CMD_FIRST.has('comma'));
});

/* ---------- old Safari cannot parse lookbehind: none may ship ---------- */
test('no shipped script contains a lookbehind assertion', () => {
  const shipped = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.js')) shipped.push(full);
    }
  };
  walk(path.join(ROOT, 'core'));
  for (const name of ['app.js', 'sw.js']) if (fs.existsSync(path.join(ROOT, name))) shipped.push(path.join(ROOT, name));
  assert.ok(shipped.length >= 2);
  for (const file of shipped) {
    const code = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    assert.ok(!/\(\?<[=!]/.test(code), path.relative(ROOT, file) + ' uses a lookbehind assertion');
  }
});

/* ---------- the Android app carries a Java copy of this logic: both must agree ---------- */
test('android TextFix.java gives the same results', t => {
  if (spawnSync('javac', ['-version']).status !== 0) return t.skip('no JDK on this machine');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'amirus-textfix-'));
  try {
    const sources = [
      path.join(ROOT, 'android/src/dev/amirus/dictator/TextFix.java'),
      path.join(ROOT, 'tests/java/android/content/SharedPreferences.java'),
      path.join(ROOT, 'tests/java/dev/amirus/dictator/ParityMain.java'),
    ];
    const compiled = spawnSync('javac', ['-encoding', 'UTF-8', '-nowarn', '-d', out, ...sources], { encoding: 'utf8' });
    assert.equal(compiled.status, 0, compiled.stderr);

    const b64 = s => Buffer.from(s, 'utf8').toString('base64');
    const cases = phrases.filter(p => p.java !== false);
    const input = cases.map(p => {
      const s = settingsFor(p.settings);
      return [p.raw, p.before, p.lang, ...Object.keys(s).map(k => k + '=' + s[k])].map(b64).join('\t');
    }).join('\n') + '\n';
    const run = spawnSync('java', ['-cp', out, 'dev.amirus.dictator.ParityMain'], { input, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    // The JVM may print notices (JAVA_TOOL_OPTIONS and the like) on stderr; only stdout carries results.
    const results = run.stdout.split('\n').filter(line => line.startsWith('=')).map(line => Buffer.from(line.slice(1), 'base64').toString('utf8'));
    assert.equal(results.length, cases.length);
    cases.forEach((p, i) => assert.equal(results[i], p.want, 'TextFix.java differs on: ' + p.name));
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});
