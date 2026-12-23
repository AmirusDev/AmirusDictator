'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULTS } = require('../../core/text.js');
const { createLiveTyper } = require('../../core/live.js');

function setup(overrides) {
  const settings = Object.assign({}, DEFAULTS, { liveType: true }, overrides);
  const sent = [];
  const typer = createLiveTyper({ settings: () => settings, send: text => sent.push(text) });
  typer.begin();
  return { typer, sent, settings, typed: () => sent.join('') };
}
/* Feeds a phrase the way a recognizer does: one more word per report. */
function speak(typer, phrase, lang, from = 1) {
  const words = phrase.split(' ');
  for (let n = from; n <= words.length; n++) typer.interim(words.slice(0, n).join(' '), lang);
}

test('words are typed once three reports agree, except the last two', () => {
  const s = setup();
  s.typer.interim('the quick brown fox jumps', 'en');
  s.typer.interim('the quick brown fox jumps over', 'en');
  assert.deepEqual(s.sent, [], 'two reports are not enough');
  s.typer.interim('the quick brown fox jumps over the', 'en');
  assert.deepEqual(s.sent, ['The quick brown fox jumps']);
  s.typer.final('the quick brown fox jumps over the lazy dog', 'en');
  assert.equal(s.typed(), 'The quick brown fox jumps over the lazy dog.');
});

test('a phrase spoken word by word ends up typed exactly once', () => {
  const s = setup();
  speak(s.typer, 'আমি আজ বাজারে গিয়ে অনেক কিছু কিনেছি', 'bn');
  assert.ok(s.sent.length > 0, 'something was typed before the phrase ended');
  s.typer.final('আমি আজ বাজারে গিয়ে অনেক কিছু কিনেছি', 'bn');
  assert.equal(s.typed(), 'আমি আজ বাজারে গিয়ে অনেক কিছু কিনেছি।');
});

test('with live typing off, the phrase is typed when it is finished', () => {
  const s = setup({ liveType: false });
  speak(s.typer, 'this is typed all at once', 'en');
  assert.deepEqual(s.sent, []);
  s.typer.final('this is typed all at once', 'en');
  assert.deepEqual(s.sent, ['This is typed all at once.']);
});

test('a word the recognizer is still changing is not typed', () => {
  const s = setup();
  s.typer.interim('i want to right a', 'en');
  s.typer.interim('i want to write a letter', 'en');
  s.typer.interim('i want to write a letter to', 'en');
  // "right" became "write" between the reports, so typing stops in front of it.
  assert.equal(s.typed(), 'I want to');
  s.typer.final('i want to write a letter to you', 'en');
  assert.equal(s.typed(), 'I want to write a letter to you.');
});

test('a command is recognized whichever way the recognizer spells its letters', () => {
  // য় can arrive as one character (U+09DF) or as য followed by a dot below (U+09AF U+09BC).
  for (const first of ['বিস্ম\u09DF', 'বিস্ম\u09AF\u09BC']) {
    const s = setup();
    speak(s.typer, 'কী সুন্দর ' + first + ' চিহ্ন আমি খুব খুশি', 'bn');
    s.typer.final('কী সুন্দর ' + first + ' চিহ্ন আমি খুব খুশি', 'bn');
    assert.equal(s.typed(), 'কী সুন্দর! আমি খুব খুশি?', JSON.stringify(first));
  }
});

test('live typing never stops between the two words of a spoken command', () => {
  const s = setup();
  s.typer.interim('first line new line second', 'en');
  s.typer.interim('first line new line second', 'en');
  s.typer.interim('first line new line second', 'en');
  // Three words are safe (all but the last two), but the third is "new": it waits for "line".
  assert.equal(s.typed(), 'First line');
  s.typer.final('first line new line second', 'en');
  assert.equal(s.typed(), 'First line\nSecond.');
});

test('marks spoken one after the other come out as they do without live typing', () => {
  const say = (phrases, overrides) => {
    const s = setup(overrides);
    for (const phrase of phrases) { speak(s.typer, phrase, 'en'); s.typer.final(phrase, 'en'); }
    return s.typed();
  };
  for (const [phrases, want] of [
    [['wait full stop full stop full stop go on now please'], 'Wait... Go on now please.'],
    [['wait full stop full stop full stop'], 'Wait...'],
    [['i was thinking', 'full stop full stop full stop maybe not'], 'I was thinking... Maybe not.'],
    [['is it done', 'question mark exclamation mark'], 'Is it done?!'],
    [['stop exclamation mark exclamation mark right there now please'], 'Stop! Right there now please.'],
    [['i am done', 'full stop'], 'I am done.'],
  ]) {
    assert.equal(say(phrases), want, 'live: ' + phrases.join(' / '));
    assert.equal(say(phrases, { liveType: false }), want, 'when finished: ' + phrases.join(' / '));
  }
  // With the clean-up switched off nothing is taken out of a phrase, typed live or not.
  const loud = ['stop exclamation mark exclamation mark right there now please'];
  assert.equal(say(loud, { autocorrect: false }), 'stop!! right there now please.');
  assert.equal(say(loud, { autocorrect: false, liveType: false }), 'stop!! right there now please.');
});

test('the finished phrase may differ slightly from what was typed live', () => {
  const s = setup();
  for (let i = 0; i < 3; i++) s.typer.interim('send the report today please', 'en');
  assert.equal(s.typed(), 'Send the report');
  // The final wording gained a word before the typed part: the rest still starts after "report".
  s.typer.final('please send the report today thanks', 'en');
  assert.equal(s.typed(), 'Send the report today thanks.');
});

test('a typed word that the recognizer revises later stays as it was typed', () => {
  for (const live of [true, false]) {
    const s = setup();
    for (let i = 0; i < 3; i++) s.typer.interim('i want to right a letter', 'en');
    assert.equal(s.typed(), 'I want to right');
    if (live) {
      for (let i = 0; i < 3; i++) s.typer.interim('i want to write a letter to my friend', 'en');
      assert.equal(s.typed(), 'I want to right a letter to');
    }
    s.typer.final('i want to write a letter to my friend', 'en');
    assert.equal(s.typed(), 'I want to right a letter to my friend.');
  }
  // A number that changes form after it is no reason to doubt what was typed.
  const s = setup();
  for (let i = 0; i < 3; i++) s.typer.interim('i want to right down two', 'en');
  s.typer.final('i want to write down 250 names', 'en');
  assert.equal(s.typed(), 'I want to right down 250 names.');
});

test('when everything was typed live, only the closing mark follows', () => {
  const s = setup();
  for (let i = 0; i < 3; i++) s.typer.interim('one two three four five', 'en');
  assert.equal(s.typed(), 'One two three');
  s.typer.final('one two three', 'en');
  assert.equal(s.typed(), 'One two three.');
  // The two words past the end of that phrase belong to the next one and were not typed.
  s.typer.final('four five', 'en');
  assert.equal(s.typed(), 'One two three. Four five.');
});

/* Speaks each phrase word by word and finishes it with its last wording: [[as reported, as finished], …]. */
function dictate(phrases) {
  const s = setup();
  for (const [spoken, finished = spoken] of phrases) {
    const lang = /[a-z]/.test(spoken) ? 'en' : 'bn';
    speak(s.typer, spoken, lang);
    s.typer.final(finished, lang);
  }
  return s.typed();
}

test('a number is typed to its last digit, however the recognizer writes it in the end, and the next phrase is whole', () => {
  for (const [spoken, finished, next, want] of [
    // Digit by digit first, one number in the end.
    ['my number is 0 1 7 1 2 3 4 5 6 7 8', 'my number is 01712345678', 'please call me back after the meeting',
      'My number is 0 1 7 1 2 3 4 5 6 7 8. Please call me back after the meeting.'],
    ['আমার নম্বর ০ ১ ৭ ১ ২ ৩ ৪ ৫ ৬ ৭ ৮', 'আমার নম্বর ০১৭১২৩৪৫৬৭৮', 'আমাকে কাল সকালে ফোন করবেন',
      'আমার নম্বর ০ ১ ৭ ১ ২ ৩ ৪ ৫ ৬ ৭ ৮। আমাকে কাল সকালে ফোন করবেন।'],
    ['call 0 1 7 1 2 3 4 5 6 7 8 before you go home', 'call 01712345678 before you go home', 'thanks',
      'Call 0 1 7 1 2 3 4 5 6 7 8 before you go home. Thanks.'],
    // Words first, digits in the end: what follows the number shows that all of it was typed.
    ['it costs two hundred and fifty taka only for you my friend', 'it costs 250 taka only for you my friend', 'and it is new',
      'It costs two hundred and fifty taka only for you my friend. And it is new.'],
    ['it costs twenty five taka', 'it costs 25 taka', 'and it is new', 'It costs twenty five taka. And it is new.'],
    ['i will come home at nine', 'i will come home at 9', 'wait for me', 'I will come home at 9. Wait for me.'],
    // Two numbers, and the words of one that are also in the other.
    ['from two hundred and fifty taka to nineteen hundred and ninety nine taka a day', 'from 250 taka to 1999 taka a day', 'thanks',
      'From two hundred and fifty taka to nineteen hundred and ninety nine taka a day. Thanks.'],
  ]) assert.equal(dictate([[spoken, finished], [next]]), want);
});

test('a number that may not be complete is typed again', () => {
  // Better 250 after "two hundred" than a wrong amount.
  for (const [spoken, finished, next, want] of [
    ['nineteen hundred and ninety nine', '1999', 'that was a good year for us', 'Nineteen hundred and 1999. That was a good year for us.'],
    ['আমার নম্বর শূন্য এক সাত এক দুই তিন চার পাঁচ ছয়', 'আমার নম্বর ০১৭১২৩৪৫৬', 'ফোন করবেন', 'আমার নম্বর শূন্য এক সাত এক দুই তিন চার ০১৭১২৩৪৫৬। ফোন করবেন।'],
    // "and" is no proof: it can be the one inside the number.
    ['it costs two hundred and fifty and more', 'it costs 250 and more', 'thanks', 'It costs two hundred and fifty and more. Thanks.'],
    ['it costs two hundred and fifty and then', 'it costs 250 and more', 'thanks', 'It costs two hundred and fifty 250 and more. Thanks.'],
  ]) assert.equal(dictate([[spoken, finished], [next]]), want);
  // The report that shows the number brings new words as well. They wait for the end of the phrase, like the number.
  let s = setup();
  for (let i = 0; i < 3; i++) s.typer.interim('that is two hundred and fifty', 'en');
  assert.equal(s.typed(), 'That is two hundred');
  for (let i = 0; i < 4; i++) s.typer.interim('that is 250 taka for you', 'en');
  assert.equal(s.typed(), 'That is two hundred');
  s.typer.final('that is 250 taka for you', 'en');
  assert.equal(s.typed(), 'That is two hundred 250 taka for you.');
  // A report that is shorter for a moment does not make the typer forget what it knows of the rest.
  s = setup();
  for (let i = 0; i < 3; i++) s.typer.interim('it costs two hundred and fifty taka only', 'en');
  s.typer.interim('it costs', 'en');
  s.typer.final('it costs 250 taka only', 'en');
  assert.equal(s.typed(), 'It costs two hundred and fifty taka only.');
});

/* Reports a phrase word by word, each report three times. A part [spoken, written, after] is written differently once
   so many more words follow. */
function convert(...parts) {
  const s = setup(), sizes = parts.map(([spoken]) => spoken.split(' ').length);
  for (let heard = 1; heard <= sizes.reduce((a, b) => a + b); heard++) {
    let left = heard;
    const words = parts.map(([spoken, written, after], i) => {
      const now = written && left - sizes[i] >= after ? written : spoken.split(' ').slice(0, Math.max(left, 0)).join(' ');
      left -= sizes[i];
      return now;
    }).join(' ');
    for (let i = 0; i < 3; i++) s.typer.interim(words, 'en');
  }
  s.typer.final(parts.map(([spoken, written]) => written || spoken).join(' '), 'en');
  return s.typed();
}

test('several numbers in one phrase are not mixed up when they change form while it is spoken', () => {
  for (const [parts, want] of [
    [[['one hundred and eighty nine', '189', 2], ['rooms and'], ['one hundred and seventy five', '175', 9], ['beds in all']],
      'One hundred and eighty nine rooms and one hundred and seventy five beds in all.'],
    // Words of one number are also in the other, or its digits. That does not show that the first one is complete.
    [[['the'], ['nineteen hundred and ninety nine', '1999', 0], ['hotel'], ['two hundred and fifty', '250', 1], ['rooms in all']],
      'The nineteen hundred 1999 hotel 250 rooms in all.'],
    [[['0 1 7 1 2 3 4 5 6 7 8', '01712345678', 0], ['please or'], ['5 1 0 7 7', '51077', 0], ['after five']],
      '0 1 7 1 2 3 4 5 01712345678 please or 51077 after five.'],
    [[['8 4 4 9', '8449', 0], ['or'], ['0 1 7 1 2 3 4 5 6 7 8', '01712345678', 9]], '8 8449 or 01712345678.'],
  ]) assert.equal(convert(...parts), want);
});

test('a word or a number that comes twice in one phrase is not taken for the other one', () => {
  // [as reported: [words, from how many on], …], as it is finished, what has to be typed
  for (const [reports, finished, want] of [
    // "two" is typed. Then the number becomes 250, and another "two" follows.
    [[['from two hundred and'], ['from 250 to two and then from ten', 2]], 'from 250 to two and then from 10 to 20', 'From two 250 to two and then from 10 to 20.'],
    [[['বেতন দুই হাজার তিনশ'], ['বেতন দুই হাজার তিনশ', 4], ['বেতন ২৩০০ টাকা আর ভাড়া দুই হাজার তিনশ টাকা আর খরচ পাঁচ টাকা', 3]],
      'বেতন ২৩০০ টাকা আর ভাড়া ২৩০০ টাকা আর খরচ ৫ টাকা', 'বেতন দুই ২৩০০ টাকা আর ভাড়া ২৩০০ টাকা আর খরচ ৫ টাকা।'],
    // The first 4 is in the number, the second one is not.
    [[['call 9 7 4'], ['call 9745', 2], ['call 97452 4', 2]], 'call 97452 4', 'Call 9 97452 4.'],
    // All the words of the first number come again in the second one.
    [[['চাল এক লাখ বিশ হাজার'], ['চাল এক লাখ বিশ হাজার', 5], ['চাল ১২০০০০ টাকা ডাল এক লাখ বিশ হাজার টাকা আর মাছ দুই টাকা', 2]],
      'চাল ১২০০০০ টাকা ডাল ১২০০০০ টাকা আর মাছ ২ টাকা', 'চাল এক লাখ ১২০০০০ টাকা ডাল ১২০০০০ টাকা আর মাছ ২ টাকা।'],
    // The second number is the end of the first one, and the word between them is new.
    [[['চাল এক লাখ বিশ হাজার'], ['চাল ১২০০০০ ডাল বিশ হাজার', 3]], 'চাল ১২০০০০ ডাল ২০০০০', 'চাল এক লাখ ১২০০০০ ডাল ২০০০০।'],
    [[['rice two', 2], ['rice two thousand five', 4], ['rice two thousand five hundred fish', 6], ['rice 2500 fish five hundred', 5]],
      'rice 2500 fish 500', 'Rice two thousand five hundred fish 500.'],
    [[['car one hundred twenty five thousand'], ['car 125000 bike twenty five thousand', 3]], 'car 125000 bike twenty five thousand', 'Car one hundred twenty 125000 bike twenty five thousand.'],
    // Two numbers in a row that are the same.
    [[['i need one thousand one'], ['i need 1000 one thousand taka notes', 4]], 'i need 1000 one thousand taka notes', 'I need one 1000 one thousand taka notes.'],
    // Another word right after the number. Those that follow show that nothing is missing.
    [[['he paid 205 in the shop'], ['he paid two hundred five at the shop today or tomorrow', 8]], 'he paid two hundred five at the shop today or tomorrow', 'He paid 205 in the shop today or tomorrow.'],
    // Digits first, words in the end, and the same word after both.
    [[['it was 5 taka now 10']], 'it was five taka now ten taka', 'It was 5 taka now ten taka.'],
    [[['আগে ছিল ৫ টাকা এখন ১০']], 'আগে ছিল পাঁচ টাকা এখন দশ টাকা', 'আগে ছিল ৫ টাকা এখন দশ টাকা।'],
    // A number does not stand for words with another number among them: this is not "2" for "two for 25".
    [[['2 for twenty five'], ['2 for twenty five', 4], ['two for 25 for', 4]], 'two for 25 for you', '2 for 25 for you.'],
    // Numbers in a row. The first one that is in doubt is typed again, with everything behind it.
    [[['two hundred five'], ['two hundred five', 3], ['200 5 200 more', 2]], '200 5 two hundred more', 'Two 200 5 two hundred more.'],
    [[['205 twenty five 5'], ['205 twenty five 5', 4]], 'two hundred and five 25 five', '205 twenty two hundred and five 25 five.'],
    // Two words are dropped again. The last one is still the last one.
    [[['send the report uh no today']], 'send the report today', 'Send the report uh today.'],
  ]) {
    const s = setup(), lang = /[a-z]/.test(finished) ? 'en' : 'bn';
    for (const [words, from] of reports) speak(s.typer, words, lang, from);
    s.typer.final(finished, lang);
    assert.equal(s.typed(), want);
  }
});

test('words the recognizer joins, splits or hyphenates later are typed once and whole, live and at the end', () => {
  // [as typed (the last two words are not), as it is worded afterwards, what comes out]
  for (const [first, later, want] of [
    ['আমি এখন কাজ কর ছি তোমার', 'আমি এখন কাজ করছি তোমার সাথে পরে কথা বলব', 'আমি এখন কাজ কর ছি তোমার সাথে পরে কথা বলব।'],
    ['she is a well known author', 'she is a well-known author in this country', 'She is a well known author in this country.'],
    ['look at amirus dot com today', 'look at amirus.com today or tomorrow', 'Look at amirus dot com today or tomorrow.'],
    ['say good bye to all', 'say goodbye to all of them', 'Say good bye to all of them.'],
    ['say goodbye to all', 'say good bye to all of them', 'Say goodbye to all of them.'],
    ['see you to day at noon', 'see you today at noon my friend', 'See you to day at noon my friend.'],
    ['ask the r and d', 'ask the R&D team about it', 'Ask the r R&D team about it.'],   // (in doubt, like a number)
  ]) {
    for (const live of [true, false]) {
      const s = setup(), lang = /[a-z]/.test(first) ? 'en' : 'bn';
      for (let i = 0; i < 3; i++) s.typer.interim(first, lang);
      if (live) for (let i = 0; i < 3; i++) s.typer.interim(later, lang);
      s.typer.final(later, lang);
      assert.equal(s.typed(), want, live ? 'live' : 'at the end');
    }
  }
});

test('a finished phrase that has nothing in common with what was heard before is typed in full', () => {
  const s = setup();
  for (let i = 0; i < 3; i++) s.typer.interim('recognize speech today', 'en');
  assert.equal(s.typed(), 'Recognize');
  s.typer.interim('wreck a nice beach', 'en');
  s.typer.final('wreck a nice beach', 'en');
  assert.equal(s.typed(), 'Recognize wreck a nice beach.');
});

test('marks that stand alone, or come and go, do not disturb the count', () => {
  const s = setup();
  for (let i = 0; i < 3; i++) s.typer.interim('hello , my dear friend how are', 'en');
  assert.equal(s.typed(), 'Hello, my dear friend');
  s.typer.final('Hello my dear friend, how are you?', 'en');
  assert.equal(s.typed(), 'Hello, my dear friend how are you?');
});

test('a dot at the start of a word: a decimal keeps its blank, a web address goes on where it stopped', () => {
  const s = setup();
  for (const phrase of ['prices went up by .5 percent this year', 'and by', '.75 percent the year before', 'the address is amirus', '.com of course and nothing else']) {
    speak(s.typer, phrase, 'en');
    s.typer.final(phrase, 'en');
  }
  assert.equal(s.typed(), 'Prices went up by .5 percent this year. And by. .75 percent the year before. The address is amirus.com of course and nothing else.');
});

test('capitals and marks do not make another word, and an empty phrase is none', () => {
  for (const [heard, finished, want] of [["dhaka isn't far", 'Dhaka.', 'Dhaka.'], ['thats all folks', "that's", 'Thats.']]) {
    const s = setup();
    for (let i = 0; i < 3; i++) s.typer.interim(heard, 'en');
    s.typer.final('', 'en');
    assert.equal(s.typed() + '.', want, 'nothing is typed for an empty one');
    s.typer.final(finished, 'en');
    assert.equal(s.typed(), want);
  }
});

test('words typed before the recognizer ended the phrase in front of them are not typed again', () => {
  // The recognizer reports two phrases together and then finishes the first one.
  const two = (typedAs, finished, next, more) => {
    const s = setup();
    for (let i = 0; i < 3; i++) s.typer.interim(typedAs, 'en');
    s.typer.final(finished, 'en');
    if (next) s.typer.interim(next, 'en');
    s.typer.final(more, 'en');
    return s.typed();
  };
  assert.equal(two('one two three four five six', 'one two three', 'four five six', 'four five six seven'), 'One two three four. Five six seven.');
  assert.equal(two('one two three four five six', 'one two three', '', 'four five six seven'), 'One two three four. Five six seven.');
  assert.equal(two('one two tree four five six', 'one two three', 'four five six', 'four five six'), 'One two tree four. Five six.', 'a word has changed');
  assert.equal(two('one two three four five six seven', 'one two three', 'for five six', 'for five six seven'), 'One two three four five. Six seven.', 'or one of the next phrase');
  assert.equal(two('it is 0 1 7 1 2 please call me', 'it is 01712', 'please call me', 'please call me back'), 'It is 0 1 7 1 2 please. Call me back.');
  // They count only if the next phrase really begins with them. The recognizer can also have dropped them.
  for (const [next, want] of [
    ['go home now', 'Go home now.'], ['take the last five home', 'Take the last five home.'], ['and now four five six', 'And now four five six.'],
  ]) {
    assert.equal(two('one two three four five six', 'one two three', '', next), 'One two three four. ' + want);
    assert.equal(two('one two three four five six', 'one two three', next, next), 'One two three four. ' + want);
  }
  // Once it does, it is a phrase like any other.
  const s = setup();
  for (let i = 0; i < 3; i++) s.typer.interim('one two three four five six', 'en');
  s.typer.final('one two three', 'en');
  for (let i = 0; i < 3; i++) s.typer.interim('four five six seven eight', 'en');
  assert.equal(s.typed(), 'One two three four. Five six');
  s.typer.final('four and five six seven eight', 'en');
  assert.equal(s.typed(), 'One two three four. Five six seven eight.');
  // Of two equal words after a number, the first one ends the phrase.
  assert.equal(two('about ninety taka and then ninety taka for him', 'about 90 taka', '', 'and then ninety taka for him'),
    'About ninety taka and then ninety taka. For him.');
});

test('a question is still spotted when only its tail is typed at the end', () => {
  const s = setup();
  for (let i = 0; i < 3; i++) s.typer.interim('তুমি কেমন আছো আজ সকালে', 'bn');
  s.typer.final('তুমি কেমন আছো আজ সকালে', 'bn');
  assert.equal(s.typed(), 'তুমি কেমন আছো আজ সকালে?');
});

test('no closing mark when auto punctuation is off', () => {
  const s = setup({ autoPunct: false });
  for (let i = 0; i < 3; i++) s.typer.interim('one two three four five', 'en');
  s.typer.final('one two three', 'en');
  assert.equal(s.typed(), 'One two three');
});

test('each phrase is spaced and capitalized after the one before it', () => {
  const s = setup();
  s.typer.final('hello there', 'en');
  s.typer.final('how are you', 'en');
  s.typer.final('আমি ভালো আছি', 'bn');
  assert.equal(s.typed(), 'Hello there. How are you? আমি ভালো আছি।');
});

test('begin() forgets the previous run, reset() only the phrase in progress', () => {
  const s = setup();
  s.typer.final('first run', 'en');
  for (let i = 0; i < 3; i++) s.typer.interim('some words that are dropped', 'en');
  s.typer.reset();
  s.typer.final('some words that count', 'en');
  // What was typed of the dropped phrase stays; the next phrase simply continues after it.
  assert.equal(s.typed(), 'First run. Some words that some words that count.');
  for (let i = 0; i < 3; i++) s.typer.interim('some words that are dropped', 'en');
  s.sent.length = 0;
  s.typer.begin();
  s.typer.final('some words that count', 'en');
  assert.deepEqual(s.sent, ['Some words that count.'], 'no leading space: the context was cleared');
});

test('each session of the recognizer has its own phrase in progress', () => {
  // Dictation is stopped and started again at once: the old session still hands over the rest of its phrase.
  const s = setup();
  s.typer.final('good morning', 'en', 1);
  for (const words of ['we go', 'we go home', 'we go home now', 'we go home now with', 'we go home now with them']) s.typer.interim(words, 'en', 1);
  assert.equal(s.typed(), 'Good morning. We go home now');
  s.typer.final('we go home now with them', 'en', 1);
  assert.equal(s.typed(), 'Good morning. We go home now with them.', 'what was typed live is not typed again');
  // A session that answers very late does not mix up the phrase that is being spoken by then.
  for (let i = 0; i < 3; i++) s.typer.interim('see you there at noon', 'en', 2);
  s.typer.final('or never', 'en', 1);
  s.typer.reset(1);
  s.typer.final('see you there at noon', 'en', 2);
  assert.equal(s.typed(), 'Good morning. We go home now with them. See you there or never. At noon.');
});
