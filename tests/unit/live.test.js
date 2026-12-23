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
  s.typer.final('next phrase', 'en');
  // What was typed of the dropped phrase stays; the next phrase simply continues after it.
  assert.equal(s.typed(), 'First run. Some words that next phrase.');
  for (let i = 0; i < 3; i++) s.typer.interim('some words that are dropped', 'en');
  s.sent.length = 0;
  s.typer.begin();
  s.typer.final('new run', 'en');
  assert.deepEqual(s.sent, ['New run.'], 'no leading space: the context was cleared');
});

test('the rest of a phrase that arrives after dictation was stopped and started again', () => {
  // Each session of the recognizer has its own phrase in progress. The old one answers while the new one listens.
  const s = setup();
  s.typer.begin();
  s.typer.final('good morning', 'en', 1);
  for (const words of ['we go', 'we go home', 'we go home now', 'we go home now with', 'we go home now with them']) s.typer.interim(words, 'en', 1);
  assert.equal(s.typed(), 'Good morning. We go home now');
  for (const words of ['see you', 'see you there', 'see you there']) s.typer.interim(words, 'en', 2);
  s.typer.final('we go home now with them', 'en', 1);
  s.typer.reset(1);
  assert.equal(s.typed(), 'Good morning. We go home now with them.', 'what was typed live is not typed again');
  for (const words of ['see you there at', 'see you there at noon', 'see you there at noon']) s.typer.interim(words, 'en', 2);
  s.typer.final('see you there at noon', 'en', 2);
  assert.equal(s.typed(), 'Good morning. We go home now with them. See you there at noon.');

  // The same when the old session had not typed any of its phrase yet: its words were said first, so they come first.
  s.sent.length = 0;
  s.typer.interim('or later', 'en', 2);
  for (let i = 0; i < 3; i++) s.typer.interim('who else is there', 'en', 3);
  assert.deepEqual(s.sent, []);
  s.typer.final('or later', 'en', 2);
  s.typer.interim('who else is there', 'en', 3);
  assert.equal(s.typed(), ' Or later. Who else');
  // A session that closes without its last words is not waited for.
  s.typer.interim('nobody', 'en', 3);
  for (let i = 0; i < 3; i++) s.typer.interim('call me then please', 'en', 4);
  assert.equal(s.typed(), ' Or later. Who else');
  s.typer.reset(3);
  s.typer.interim('call me then please', 'en', 4);
  assert.equal(s.typed(), ' Or later. Who else call me');
});
