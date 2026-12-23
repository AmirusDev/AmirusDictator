'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createDictation, TIMING } = require('../../core/speech.js');
const { fakeClock } = require('./helpers/clock.js');

/* ---------- a recognizer the test speaks through ---------- */
function fakeRecognizer() {
  const made = [];
  class Rec {
    constructor() { this.started = false; this.stopped = 0; this.aborted = 0; this.results = []; made.push(this); }
    start() { if (Rec.throwOnStart) throw new Error('InvalidStateError'); this.started = true; if (this.onstart && !Rec.mute) this.onstart(); }
    stop() { this.stopped++; if (Rec.finalizeOnStop) this.finishWith(Rec.finalizeOnStop === true ? null : Rec.finalizeOnStop); }
    /* Chrome does nothing on abort() once stop() has been called (Rec.likeChrome); other browsers close. */
    abort() { this.aborted++; if (!(Rec.likeChrome && this.stopped)) this.end(); }
    audio() { if (this.onaudiostart) this.onaudiostart(); }
    /* say('hello') reports interim words; say('hello', true) reports them as final. */
    say(text, final) {
      const last = this.results[this.results.length - 1];
      const item = Object.assign([{ transcript: text }], { isFinal: !!final });
      let index;
      if (last && !last.isFinal) { index = this.results.length - 1; this.results[index] = item; }
      else { index = this.results.length; this.results.push(item); }
      this.onresult({ resultIndex: index, results: this.results });
    }
    finishWith(text) {   // what a well-behaved recognizer does on stop(): final words, then end
      const last = this.results[this.results.length - 1];
      if (last && !last.isFinal) this.say(text || last[0].transcript, true);
      this.end();
    }
    error(code) { this.onerror({ error: code }); }
    end() { if (!this.ended) { this.ended = true; this.onend(); } }
  }
  Rec.made = made;
  Rec.last = () => made[made.length - 1];
  return Rec;
}

function setup(options = {}) {
  const clock = fakeClock();
  const Rec = fakeRecognizer();
  const log = [];
  const config = Object.assign({ locale: 'bn-BD', lang: 'bn', keepListening: true }, options.config);
  const hooks = {};
  for (const name of ['begin', 'state', 'interim', 'final', 'hearing', 'reset', 'error']) hooks[name] = (a, b) => log.push(b === undefined ? [name, a] : [name, a, b]);
  const dictation = createDictation({
    recognizer: () => options.noRecognizer ? null : Rec,
    config: () => config,
    singleShot: !!options.singleShot,
    hidden: () => !!options.hidden,
    startTimeout: options.startTimeout,
    clock,
    hooks,
  });
  const only = name => log.filter(e => e[0] === name).map(e => e.slice(1));
  return { clock, Rec, log, config, dictation, only, finals: () => only('final').map(e => e[0]), errors: () => only('error').map(e => e[0]) };
}

test('a phrase arrives as interim words, then as one final phrase', () => {
  const s = setup();
  assert.equal(s.dictation.start(), true);
  const rec = s.Rec.last();
  assert.equal(rec.lang, 'bn-BD');
  assert.equal(rec.continuous, true);
  assert.equal(rec.interimResults, true);
  rec.say('আমি');
  rec.say('আমি ভাত');
  rec.say('আমি ভাত খাই', true);
  assert.deepEqual(s.only('interim'), [['আমি', 'bn'], ['আমি ভাত', 'bn'], ['', 'bn']]);
  assert.deepEqual(s.only('final'), [['আমি ভাত খাই', 'bn']]);
  assert.deepEqual(s.only('state'), [[true]]);
  assert.equal(s.log[0][0], 'begin');
  assert.equal(s.dictation.listening, true);
});

test('a phrase the browser reports in several parts is shown whole, and its finished part is taken once', () => {
  const s = setup();
  s.dictation.start();
  const rec = s.Rec.last(), part = (transcript, isFinal) => Object.assign([{ transcript }], { isFinal });
  // Chrome: the part it is sure of and the part that still changes; an event names only the first part that changed.
  rec.onresult({ resultIndex: 0, results: [part('we will', false), part(' meet', false)] });
  rec.onresult({ resultIndex: 1, results: [part('we will', false), part(' meet you', false)] });
  assert.deepEqual(s.only('interim'), [['we will meet', 'bn'], ['we will meet you', 'bn']]);
  rec.onresult({ resultIndex: 0, results: [part('we will', true), part(' meet you there', false)] });
  rec.onresult({ resultIndex: 1, results: [part('we will', true), part(' meet you there', true)] });
  assert.deepEqual(s.only('interim').slice(2), [[' meet you there', 'bn'], ['', 'bn']]);
  assert.deepEqual(s.finals(), ['we will', ' meet you there']);
});

test('Android and iOS use one-phrase sessions', () => {
  const s = setup({ singleShot: true });
  s.dictation.start();
  assert.equal(s.Rec.last().continuous, false);
});

test('a session that ends is replaced without reporting a state change', () => {
  const s = setup({ singleShot: true });
  s.dictation.start();
  s.clock.advance(3000);
  s.Rec.last().say('one', true);
  s.Rec.last().end();
  assert.equal(s.Rec.made.length, 1);
  s.clock.advance(TIMING.restart);
  assert.equal(s.Rec.made.length, 2);
  assert.ok(s.Rec.last().started);
  assert.deepEqual(s.only('state'), [[true]]);
  assert.deepEqual(s.only('reset').length, 1);
});

test('with keep listening off, the end of a session ends dictation', () => {
  const s = setup({ config: { keepListening: false } });
  s.dictation.start();
  assert.equal(s.Rec.last().continuous, false);
  s.clock.advance(3000);
  s.Rec.last().say('done', true);
  s.Rec.last().end();
  s.clock.advance(5000);
  assert.equal(s.Rec.made.length, 1);
  assert.deepEqual(s.only('state'), [[true], [false]]);
  assert.equal(s.dictation.listening, false);
  assert.equal(s.clock.pending(), 0);
});

test('words that stay pending are made final by stopping the session, which then restarts', () => {
  const s = setup();
  s.Rec.finalizeOnStop = true;
  s.dictation.start();
  const first = s.Rec.last();
  first.say('hello there');
  s.clock.advance(TIMING.pending - 100);
  assert.equal(first.stopped, 0);
  s.clock.advance(700);
  assert.equal(first.stopped, 1);
  assert.deepEqual(s.finals(), ['hello there']);
  s.clock.advance(TIMING.restart);
  assert.equal(s.Rec.made.length, 2);
  assert.deepEqual(s.only('state'), [[true]]);
});

test('words that keep changing are left alone', () => {
  const s = setup();
  s.dictation.start();
  const rec = s.Rec.last();
  let text = 'a';
  for (let i = 0; i < 10; i++) { rec.say(text); text += ' a'; s.clock.advance(1000); }
  assert.equal(rec.stopped, 0);
});

test('a recognizer that ignores stop() is dropped and its words are kept', () => {
  const s = setup();
  s.dictation.start();
  const stuck = s.Rec.last();
  stuck.say('stuck words');
  s.clock.advance(TIMING.pending + TIMING.tick);
  assert.equal(stuck.stopped, 1);
  assert.deepEqual(s.finals(), []);
  s.clock.advance(TIMING.kickGrace + TIMING.tick);
  assert.equal(stuck.aborted, 1);
  assert.deepEqual(s.finals(), ['stuck words']);
  assert.equal(s.Rec.made.length, 2);
  assert.ok(s.Rec.last().started);
  // Nothing more may come from the dropped session.
  stuck.ended = false;
  stuck.say('late echo', true);
  assert.deepEqual(s.finals(), ['stuck words']);
});

test('when a stuck session is dropped, its words leave the preview and the hearing light goes out', () => {
  const s = setup();
  s.Rec.likeChrome = true;
  s.dictation.start();
  const stuck = s.Rec.last();
  stuck.onspeechstart();
  stuck.say('stuck words');
  s.clock.advance(TIMING.pending + TIMING.tick + TIMING.kickGrace + TIMING.tick);
  assert.deepEqual(s.finals(), ['stuck words']);
  const after = s.log.slice(s.log.findIndex(e => e[0] === 'final') + 1);
  assert.deepEqual(after, [['reset', 1], ['interim', ''], ['hearing', false]]);
  assert.equal(s.Rec.made.length, 2, 'and a fresh session listens');
  assert.equal(s.dictation.listening, true);
});

test('speech that is heard but never recognized restarts the session', () => {
  const s = setup();
  s.Rec.finalizeOnStop = true;
  s.dictation.start();
  const deaf = s.Rec.last();
  deaf.onspeechstart();
  s.clock.advance(TIMING.deaf - 500);
  assert.equal(deaf.stopped, 0);
  s.clock.advance(1000);
  assert.equal(deaf.stopped, 1);
  s.clock.advance(TIMING.restart);
  assert.equal(s.Rec.made.length, 2);
  assert.deepEqual(s.only('hearing'), [[true], [false]]);

  // What the last session heard says nothing about the next one.
  s.Rec.last().onspeechstart();
  s.clock.advance(TIMING.deaf - 1000);
  s.Rec.last().end();
  s.clock.advance(5000);
  assert.equal(s.Rec.made.length, 3);
  assert.equal(s.Rec.last().stopped, 0);
});

test('words still pending when a session ends are kept, once', () => {
  const s = setup();
  s.dictation.start();
  const rec = s.Rec.last();
  s.clock.advance(2000);
  rec.say('first part', true);
  rec.say('and then the line dropped');
  rec.error('network');
  rec.end();
  assert.deepEqual(s.finals(), ['first part', 'and then the line dropped']);
  s.clock.advance(TIMING.restartAfterNetworkError);
  assert.equal(s.Rec.made.length, 2);
  s.Rec.last().end();
  assert.deepEqual(s.finals(), ['first part', 'and then the line dropped']);
});

test('the speech service is retried after a network drop, then given up on', () => {
  const s = setup();
  s.dictation.start();
  for (let i = 0; i < TIMING.networkRetries; i++) {
    s.clock.advance(2000);
    s.Rec.last().error('network');
    s.Rec.last().end();
    s.clock.advance(TIMING.restart);
    assert.equal(s.Rec.made.length, i + 1, 'a retry waits longer after a network error');
    s.clock.advance(TIMING.restartAfterNetworkError);
    assert.equal(s.Rec.made.length, i + 2);
  }
  assert.deepEqual(s.errors(), []);
  s.Rec.last().error('network');
  assert.deepEqual(s.errors(), ['network']);
  assert.deepEqual(s.only('state'), [[true], [false]]);
  s.Rec.last().end();
  s.clock.advance(5000);
  assert.equal(s.Rec.made.length, TIMING.networkRetries + 1);

  s.dictation.start();   // a new start gets all its tries again
  s.Rec.last().error('network');
  s.Rec.last().end();
  assert.deepEqual(s.errors(), ['network']);
  assert.equal(s.dictation.listening, true);
});

test('with keep listening off, a speech service that cannot be reached is reported at once', () => {
  const s = setup({ config: { keepListening: false } });
  s.dictation.start();
  s.clock.advance(100);
  s.Rec.last().error('network');
  s.Rec.last().end();
  assert.deepEqual(s.errors(), ['network'], 'no other session follows, so nothing else would explain the stop');
  assert.deepEqual(s.only('state'), [[true], [false]]);
  assert.equal(s.dictation.listening, false);
  s.clock.advance(5000);
  assert.equal(s.Rec.made.length, 1);
  assert.equal(s.clock.pending(), 0);
});

test('with keep listening off, a connection lost after the phrase was heard, or after a long silence, ends dictation quietly', () => {
  const heard = setup({ config: { keepListening: false } });
  heard.dictation.start();
  heard.clock.advance(2000);
  heard.Rec.last().say('one phrase', true);
  heard.Rec.last().error('network');
  heard.Rec.last().end();
  assert.deepEqual(heard.errors(), []);
  assert.deepEqual(heard.finals(), ['one phrase']);
  assert.equal(heard.dictation.listening, false);

  const silent = setup({ config: { keepListening: false } });
  silent.dictation.start();
  silent.clock.advance(TIMING.networkSession + 1000);   // Edge ends every session this way after half a minute
  silent.Rec.last().error('network');
  silent.Rec.last().end();
  assert.deepEqual(silent.errors(), []);
  assert.equal(silent.dictation.listening, false);
});

test('a result resets the network error count', () => {
  const s = setup();
  s.dictation.start();
  for (let i = 0; i < 8; i++) {
    s.clock.advance(2000);
    s.Rec.last().say('ok', true);
    s.Rec.last().error('network');
    s.Rec.last().end();
    s.clock.advance(TIMING.restartAfterNetworkError);
  }
  assert.deepEqual(s.errors(), []);
});

test('a connection that drops after a session has run for a while is not counted towards giving up', () => {
  const s = setup();
  s.dictation.start();
  for (let i = 0; i < 12; i++) {   // Edge: every session ends with a network error after about half a minute
    s.clock.advance(29000);
    s.Rec.last().error('network');
    s.Rec.last().end();
    s.clock.advance(TIMING.restartAfterNetworkError);
    assert.equal(s.Rec.made.length, i + 2, 'the next session starts');
  }
  assert.deepEqual(s.errors(), []);
  assert.equal(s.dictation.listening, true);
  // The service really going away still ends it: sessions that fail at once, several in a row.
  for (let i = 0; i <= TIMING.networkRetries && !s.errors().length; i++) {
    s.clock.advance(300);
    s.Rec.last().error('network');
    s.Rec.last().end();
    s.clock.advance(TIMING.restartAfterNetworkError);
  }
  assert.deepEqual(s.errors(), ['network']);
});

test('a session that starts and then shows no sign of life is given up on, where the app asks for that', () => {
  const s = setup({ startTimeout: 8000 });
  s.Rec.mute = true;   // Apple's recognizer in a Home Screen web app: start() returns, then nothing ever happens
  s.Rec.prototype.end = () => {};
  s.dictation.start();
  assert.deepEqual(s.only('state'), [[true]]);
  s.clock.advance(7400);
  assert.deepEqual(s.errors(), []);
  s.clock.advance(1000);
  assert.deepEqual(s.errors(), ['service']);
  assert.deepEqual(s.only('state'), [[true], [false]]);
  assert.equal(s.dictation.listening, false);
  assert.equal(s.Rec.last().aborted, 1, 'the silent session is closed');
  assert.equal(s.Rec.made.length, 1, 'and not replaced');
  assert.equal(s.clock.pending(), 0);
  assert.equal(s.dictation.busy, false, 'nothing is expected of it any more');
});

test('any sign of life keeps a session, however long the rest takes', () => {
  for (const sign of ['onstart', 'onaudiostart', 'onspeechstart']) {
    const s = setup({ startTimeout: 8000 });
    s.Rec.mute = true;
    s.dictation.start();
    s.clock.advance(5000);        // the user took a while to answer the microphone question
    s.Rec.last()[sign]();
    s.clock.advance(4000);
    assert.deepEqual(s.errors(), [], sign);
    assert.equal(s.dictation.listening, true, sign);
    s.dictation.stop();
  }
});

test('without a limit from the app, a silent start is waited for', () => {
  const s = setup();
  s.Rec.mute = true;   // Chrome while its "allow the microphone?" box is open
  s.dictation.start();
  s.clock.advance(120000);
  assert.deepEqual(s.errors(), []);
  assert.equal(s.dictation.listening, true);
  assert.equal(s.Rec.made.length, 1);
});

test('errors are reported with a code the app can explain', async t => {
  const cases = [['not-allowed', 'blocked'], ['service-not-allowed', 'service'], ['audio-capture', 'no-mic'], ['language-not-supported', 'language']];
  for (const [raised, code] of cases) {
    await t.test(raised, () => {
      const s = setup();
      s.dictation.start();
      s.Rec.last().error(raised);
      s.Rec.last().end();
      assert.deepEqual(s.errors(), [code]);
      assert.deepEqual(s.only('state'), [[true], [false]]);
      assert.equal(s.dictation.listening, false);
      s.clock.advance(5000);
      assert.equal(s.Rec.made.length, 1);
    });
  }
  for (const ignored of ['no-speech', 'aborted']) {
    await t.test(ignored + ' is not an error', () => {
      const s = setup();
      s.dictation.start();
      s.clock.advance(8000);
      s.Rec.last().error(ignored);
      s.Rec.last().end();
      s.clock.advance(TIMING.restart);
      assert.deepEqual(s.errors(), []);
      assert.equal(s.Rec.made.length, 2);
    });
  }
});

test('a refusal after dictation has worked means "tap again", not "blocked"', async t => {
  for (const raised of ['not-allowed', 'service-not-allowed']) {
    await t.test(raised, () => {
      const s = setup({ singleShot: true });
      s.dictation.start();
      s.Rec.last().audio();
      s.clock.advance(2000);
      s.Rec.last().say('first phrase', true);
      s.Rec.last().end();
      s.clock.advance(TIMING.restart);
      s.Rec.last().error(raised);   // iOS refuses a microphone that is not asked for by a tap
      s.Rec.last().end();
      assert.deepEqual(s.errors(), ['paused']);
      // A new run starts from scratch: a refusal now is a real block.
      s.dictation.start();
      s.Rec.last().error(raised);
      assert.equal(s.errors()[1], raised === 'not-allowed' ? 'blocked' : 'service');
    });
  }
});

test('sessions that keep ending at once stop dictation with an explanation', () => {
  for (const hidden of [false, true]) {
    const s = setup({ hidden });
    s.dictation.start();
    for (let i = 0; i <= TIMING.quickEndLimit; i++) {
      s.Rec.last().end();
      s.clock.advance(TIMING.restart);
    }
    assert.deepEqual(s.errors(), [hidden ? 'hidden' : 'unstable']);
    assert.equal(s.Rec.made.length, TIMING.quickEndLimit + 1);
    assert.equal(s.clock.pending(), 0);

    s.dictation.start();   // a new start gets all its tries again
    for (let i = 0; i < TIMING.quickEndLimit; i++) {
      s.Rec.last().end();
      s.clock.advance(TIMING.restart);
    }
    assert.equal(s.errors().length, 1);
    assert.equal(s.dictation.listening, true);
  }
});

test('a session that heard something was no failed start, however short', () => {
  const s = setup({ singleShot: true });
  s.dictation.start();
  for (let i = 0; i < 20; i++) {
    s.Rec.last().say('phrase ' + i, true);
    s.Rec.last().end();
    s.clock.advance(TIMING.restart);
  }
  assert.deepEqual(s.errors(), []);
  assert.equal(s.finals().length, 20);
  // An empty result is not something heard: these sessions are the first ones to count.
  const empty = () => { s.Rec.last().say(' ', true); s.Rec.last().end(); s.clock.advance(TIMING.restart); };
  for (let i = 0; i < TIMING.quickEndLimit; i++) empty();
  assert.deepEqual(s.errors(), []);
  empty();
  assert.deepEqual(s.errors(), ['unstable']);
  // Something heard also breaks a row of failed starts when the language is switched right after it.
  const t = setup();
  t.Rec.finalizeOnStop = true;
  t.dictation.start();
  const short = () => { t.Rec.last().end(); t.clock.advance(TIMING.restart); };
  for (let i = 0; i < TIMING.quickEndLimit; i++) short();
  t.Rec.last().say('heard', true);
  t.dictation.relaunch();
  t.clock.advance(TIMING.restart);
  for (let i = 0; i < TIMING.quickEndLimit; i++) short();
  assert.deepEqual(t.errors(), []);
});

test('a session that lasted a while resets the quick-end count', () => {
  const s = setup();
  s.dictation.start();
  for (let i = 0; i < 20; i++) {
    if (i % 4 === 3) s.clock.advance(TIMING.quickEnd + 100);
    s.Rec.last().end();
    s.clock.advance(TIMING.restart);
  }
  assert.deepEqual(s.errors(), []);
});

test('stopping still delivers the phrase in progress', () => {
  const s = setup();
  s.dictation.start();
  const rec = s.Rec.last();
  rec.say('last words');
  s.dictation.stop();
  assert.equal(rec.stopped, 1);
  assert.deepEqual(s.only('state'), [[true], [false]]);
  rec.finishWith('last words.');
  assert.deepEqual(s.finals(), ['last words.']);
  s.clock.advance(10000);
  assert.equal(s.Rec.made.length, 1);
  assert.equal(rec.aborted, 0);
});

test('after stop, a recognizer that never closes is aborted so the microphone is released', () => {
  const s = setup();
  s.dictation.start();
  const rec = s.Rec.last();
  rec.say('half a phrase');
  s.dictation.stop();
  s.clock.advance(TIMING.stopGrace + 10);
  assert.equal(rec.aborted, 1);
  assert.deepEqual(s.finals(), ['half a phrase']);
});

test('after stop, a recognizer that neither closes nor obeys abort() still hands over its words, once', () => {
  const s = setup();
  s.Rec.likeChrome = true;
  s.dictation.start();
  const rec = s.Rec.last();
  rec.onspeechstart();
  rec.say('half a phrase');
  s.dictation.stop();
  s.clock.advance(TIMING.stopGrace - 10);
  assert.deepEqual(s.finals(), [], 'it gets its time to answer');
  assert.equal(s.dictation.busy, true);
  s.clock.advance(20);
  assert.deepEqual(s.finals(), ['half a phrase']);
  assert.deepEqual(s.log.slice(-4), [['final', 'half a phrase', 'bn'], ['reset', 1], ['interim', ''], ['hearing', false]]);
  assert.equal(s.dictation.busy, false, 'nothing more will come');
  rec.say('half a phrase, at last', true);   // the service answers after all
  rec.end();
  assert.deepEqual(s.finals(), ['half a phrase'], 'the late answer is not typed on top');
  assert.equal(s.clock.pending(), 0);
});

test('after stop, a slow recognizer with nothing pending may still deliver late', () => {
  const s = setup();
  s.Rec.likeChrome = true;
  s.dictation.start();
  const rec = s.Rec.last();
  s.dictation.stop();
  s.clock.advance(TIMING.stopGrace + 500);
  assert.equal(s.dictation.busy, true, 'the session is still open');
  rec.say('heard just before the stop', true);
  rec.end();
  assert.deepEqual(s.finals(), ['heard just before the stop']);
  assert.equal(s.dictation.busy, false);
});

test('the words of a stopped session that never closes are kept, and not mixed into a new run', () => {
  const s = setup();
  s.Rec.likeChrome = true;
  s.dictation.start();
  const first = s.Rec.last();
  first.say('before the stop');
  s.dictation.stop();
  s.clock.advance(TIMING.stopGrace - 1000);
  s.dictation.start();
  const second = s.Rec.last();
  second.say('new run');
  s.log.length = 0;
  s.clock.advance(1010);
  assert.deepEqual(s.finals(), ['before the stop'], 'the time of the old session is up; the new run keeps its own pending words');
  assert.deepEqual([s.only('interim'), s.only('hearing')], [[], []], 'and what is on the screen for it');
  first.finishWith();
  assert.deepEqual(s.finals(), ['before the stop'], 'once');
  second.say('new run', true);
  assert.deepEqual(s.finals(), ['before the stop', 'new run']);
});

test('a session that fails for good and never says that it has ended does not hold up what is said next', () => {
  const s = setup();
  s.dictation.start();
  const first = s.Rec.last();
  first.say('before the call');
  first.error('audio-capture');   // the phone took the microphone
  assert.deepEqual(s.errors(), ['no-mic']);
  s.dictation.start();
  s.Rec.last().say('after it', true);
  assert.deepEqual(s.finals(), [], 'the first one gets its time to finish');
  s.clock.advance(TIMING.stopGrace);
  assert.deepEqual(s.finals(), ['before the call', 'after it']);
});

test('any error is the end of a session, whether it says so or not', () => {
  const s = setup();
  s.Rec.likeChrome = true;
  s.dictation.start();
  const first = s.Rec.last();
  s.clock.advance(8000);
  first.error('no-speech');
  s.clock.advance(TIMING.stopGrace - 10);
  assert.equal(s.Rec.made.length, 1);
  s.clock.advance(10 + TIMING.restart);
  assert.equal(s.Rec.made.length, 2, 'dictation goes on with a new one');
  first.onend();
  s.clock.advance(1000);
  assert.equal(s.Rec.made.length, 2, 'one new one, also when the first says it after all');
  assert.deepEqual(s.only('state'), [[true]]);
  // One that was stopped, and fails while the next one is listening already.
  s.dictation.stop();
  s.dictation.start();
  s.Rec.made[1].error('audio-capture');
  assert.equal(s.dictation.listening, true, 'which is not the business of the next one');
  s.Rec.last().stop();
  s.dictation.stop();
  s.Rec.last().end();
  assert.equal(s.dictation.busy, true);
  s.clock.advance(TIMING.stopGrace);
  assert.equal(s.dictation.busy, false);
});

test('a session that fails at once is a failed start, also if it never says that it has ended', () => {
  for (const code of ['aborted', 'no-speech']) {
    const s = setup();
    s.dictation.start();
    const fail = after => {
      s.clock.advance(after);
      s.Rec.last().error(code);
      s.clock.advance(TIMING.stopGrace + TIMING.restart);
    };
    for (let i = 0; i < TIMING.quickEndLimit; i++) fail(100);
    fail(TIMING.quickEnd);   // this one had been listening
    assert.deepEqual(s.errors(), []);
    for (let i = 0; i < TIMING.quickEndLimit; i++) fail(100);
    assert.equal(s.dictation.listening, true);
    fail(100);
    assert.deepEqual(s.errors(), ['unstable'], code);
    assert.equal(s.dictation.listening, false);
    assert.equal(s.Rec.made.length, 2 * TIMING.quickEndLimit + 2);
    s.clock.advance(60000);
    assert.equal(s.Rec.made.length, 2 * TIMING.quickEndLimit + 2, 'and it stays that way');
  }
});

test('nothing more is expected from a recognizer whose window has closed', () => {
  const s = setup();
  s.Rec.likeChrome = true;
  s.dictation.start();
  s.Rec.last().say('said just before');
  s.dictation.stop(true);
  assert.equal(s.dictation.listening, false);
  s.clock.advance(TIMING.stopGrace - 10);
  assert.deepEqual([s.finals(), s.dictation.busy], [[], true], 'its words go where the cursor is once the window has gone');
  s.clock.advance(20);
  assert.deepEqual([s.finals(), s.dictation.busy], [['said just before'], false]);
  // Also when it held no words, and when it was the second one that is still open.
  s.dictation.start();
  s.dictation.stop();
  s.dictation.start();
  s.dictation.stop(true);
  s.clock.advance(TIMING.stopGrace);
  assert.equal(s.dictation.busy, false);
  s.log.length = 0;
  s.dictation.start();
  assert.deepEqual(s.only('begin'), [[false]], 'the next run does not go on from an earlier one');
});

test('stopping does not bring up what an overdue session still holds', () => {
  const s = setup();
  s.Rec.likeChrome = true;
  s.dictation.start();
  const first = s.Rec.last();
  s.dictation.stop();
  s.clock.advance(TIMING.stopGrace);
  s.dictation.start();
  const second = s.Rec.last();
  first.say('heard by the first one');   // which does not listen to stop() or abort()
  second.say('one', true);
  second.say('two');
  s.dictation.stop();
  s.clock.advance(TIMING.stopGrace);
  assert.deepEqual(s.finals(), ['one', 'two']);
});

test('a session that is cut off by the next one still hands over its words', () => {
  // Safari ends a session that is still closing as soon as another one starts.
  const s = setup({ singleShot: true });
  s.dictation.start();
  const first = s.Rec.last();
  first.say('before');
  first.onspeechstart();
  s.dictation.stop();
  s.config.lang = 'en';
  s.dictation.start();
  assert.deepEqual([s.only('interim').pop(), s.only('hearing').pop()], [[''], [false]], 'what is on the screen belongs to the new session');
  first.say('before the stop');   // it was not cut off at once, and heard a little more
  assert.deepEqual(s.only('interim').pop(), ['']);
  first.error('aborted');
  first.end();
  assert.deepEqual(s.only('final'), [['before the stop', 'bn']]);
  assert.equal(s.dictation.listening, true);
  const second = s.Rec.last();
  assert.notEqual(second, first);
  second.say('after it', true);
  second.end();
  assert.deepEqual(s.only('final'), [['before the stop', 'bn'], ['after it', 'en']]);
  assert.deepEqual(s.errors(), []);
});

test('phrases come in the order they were said, also when the next session is quicker than the one before it', () => {
  const s = setup();
  s.dictation.start();
  s.Rec.last().say('i want to go');
  const first = s.Rec.last();
  s.dictation.stop();
  s.dictation.start();
  const second = s.Rec.last();
  second.say('yes', true);
  assert.deepEqual(s.finals(), [], 'the older phrase is not finished yet');
  assert.deepEqual(s.only('interim').pop(), ['yes', 'bn'], 'what waits for it can be seen');
  second.say('of course');
  assert.deepEqual(s.only('interim').pop(), ['yes of course', 'bn']);
  const shown = s.only('interim').length;
  first.say('i want to go');
  assert.equal(s.only('interim').length, shown, 'the older session shows nothing of its own');
  first.say('i want to go home', true);
  assert.deepEqual(s.finals(), ['i want to go home', 'yes'], 'in full, and in order');
  assert.deepEqual(s.only('interim').slice(shown), [['of course', 'bn']]);
  first.end();
  second.say('of course i do', true);
  assert.deepEqual(s.finals(), ['i want to go home', 'yes', 'of course i do']);
  assert.deepEqual(s.only('interim').pop(), ['', 'bn']);
});

test('a phrase does not wait longer than the one before it is given', () => {
  // The older session never finishes its words: they are taken as they are when its time is up.
  const s = setup();
  s.Rec.likeChrome = true;
  s.dictation.start();
  s.Rec.last().say('first');
  const first = s.Rec.last();
  s.dictation.stop();
  s.clock.advance(500);
  s.dictation.start();
  s.Rec.last().say('second', true);
  s.clock.advance(TIMING.stopGrace - 501);
  assert.deepEqual(s.finals(), []);
  s.clock.advance(1);
  assert.deepEqual(s.finals(), ['first', 'second']);
  // Should it report more after that, nothing waits for it again.
  first.say('first of all');
  s.Rec.last().say('third', true);
  assert.deepEqual(s.finals(), ['first', 'second', 'third']);

  // The same for a session that had nothing to finish when its time was up.
  const quiet = s.Rec.last();
  s.dictation.stop();
  s.clock.advance(TIMING.stopGrace);
  s.dictation.start();
  quiet.say('a late word');
  s.Rec.last().say('fourth', true);
  assert.deepEqual(s.finals().slice(3), ['fourth']);
  quiet.say('a late word', true);
  assert.deepEqual(s.finals().slice(3), ['fourth', 'a late word'], 'late, but not lost');
});

test('the last words of an older session are no sign that the new one is well', () => {
  const s = setup();
  s.dictation.start();
  const first = s.Rec.last();
  first.say('one');
  s.dictation.stop();
  s.dictation.start();
  const second = s.Rec.last();
  second.onspeechstart();
  s.clock.advance(1000);
  first.finishWith('one more');
  s.clock.advance(TIMING.deaf - 1000);
  assert.equal(second.stopped, 0);
  s.clock.advance(TIMING.tick);
  assert.equal(second.stopped, 1, 'it hears speech but recognizes nothing');
});

test('a language that is chosen while the browser refuses to start does not count as a restart later on', () => {
  const s = setup({ config: { keepListening: false } });
  s.Rec.throwOnStart = true;
  s.dictation.start();
  s.config.locale = 'en-US';
  s.dictation.relaunch();
  s.Rec.throwOnStart = false;
  s.clock.advance(250);
  assert.equal(s.Rec.last().lang, 'en-US');
  s.Rec.last().say('done', true);
  s.Rec.last().end();
  assert.equal(s.dictation.listening, false, 'one phrase, and that was it');
});

test('a session that has closed is not done until its words have been passed on', () => {
  const s = setup({ singleShot: true });
  s.dictation.start();
  s.Rec.last().say('first');
  const first = s.Rec.last();
  s.dictation.stop();
  s.dictation.start();
  const second = s.Rec.last();
  second.say('second', true);
  second.end();
  second.say('nothing counts after that', true);
  s.clock.advance(TIMING.restart);
  s.Rec.last().say('third');
  s.dictation.stop();
  s.Rec.last().end();
  assert.deepEqual([s.finals(), s.only('reset')], [[], []]);
  assert.equal(s.dictation.busy, true, 'three phrases are still to come');
  first.say('first of all', true);
  // The first session has nothing more to say, so the others do not wait until it closes.
  assert.deepEqual(s.log.filter(e => e[0] === 'final' || e[0] === 'reset').map(e => e[1]), ['first of all', 'second', 2, 'third', 3]);
  assert.equal(s.dictation.busy, true);
  first.end();
  assert.deepEqual(s.only('reset').pop(), [1]);
  assert.equal(s.dictation.busy, false);
});

test('busy says whether words can still arrive', () => {
  const s = setup();
  assert.equal(s.dictation.busy, false);
  s.dictation.start();
  assert.equal(s.dictation.busy, true);
  // The session restarts in the middle of a run (Chrome ends one after a silence): one more session to wait for.
  s.clock.advance(3000);
  s.Rec.last().end();
  s.clock.advance(TIMING.restart);
  const second = s.Rec.last();
  assert.equal(s.Rec.made.length, 2);
  second.say('last words');
  s.dictation.stop();
  assert.equal(s.dictation.listening, false);
  assert.equal(s.dictation.busy, true, 'the stopped session has not handed over its words yet');
  second.finishWith();
  assert.deepEqual(s.finals(), ['last words']);
  assert.equal(s.dictation.busy, false);

  // Stopped between two sessions: nothing is open, nothing can arrive.
  const t = setup();
  t.dictation.start();
  t.clock.advance(3000);
  t.Rec.last().end();
  t.dictation.stop();
  assert.equal(t.dictation.busy, false);
  t.clock.advance(5000);
  assert.equal(t.Rec.made.length, 1);

  // Stopped, started and stopped again: the first session can be the last one to answer.
  const u = setup();
  u.dictation.start();
  const slow = u.Rec.last();
  slow.say('still on their way');
  u.dictation.stop();
  u.dictation.start();
  u.dictation.stop();
  u.Rec.last().end();
  assert.equal(u.dictation.busy, true);
  slow.finishWith();
  assert.deepEqual(u.finals(), ['still on their way']);
  assert.equal(u.dictation.busy, false);
});

test('each phrase says which session it comes from, and whether an earlier one still has to answer', () => {
  const heard = [];
  const s = setup();
  const hooks = {};
  for (const name of ['begin', 'interim', 'final', 'reset']) hooks[name] = (...args) => heard.push([name, ...args.filter(arg => arg !== undefined)]);
  const dictation = createDictation({ recognizer: () => s.Rec, config: () => s.config, clock: s.clock, hooks });
  dictation.start();
  const first = s.Rec.last();
  first.say('one');
  dictation.stop();
  dictation.start();
  const second = s.Rec.last();
  second.say('two');
  first.say('one', true);
  second.say('two three');   // the first session has not closed yet, but nothing is known to come from it
  first.end();
  second.say('two three', true);
  dictation.stop();
  second.end();
  dictation.start();
  const ids = [...new Set(heard.filter(h => h[0] === 'final').map(h => h[3]))];
  assert.equal(ids.length, 2);
  assert.deepEqual(heard, [
    ['begin', false], ['interim', 'one', 'bn', ids[0], false],
    ['begin', true], ['interim', ''], ['interim', 'two', 'bn', ids[1], true],
    ['final', 'one', 'bn', ids[0]], ['interim', 'two three', 'bn', ids[1], false], ['reset', ids[0]],
    ['final', 'two three', 'bn', ids[1]], ['interim', '', 'bn', ids[1], false],
    ['reset', ids[1]], ['interim', ''],
    ['begin', false],
  ]);
});

test('restarting quickly does not lose the words of the session that was just stopped', () => {
  const s = setup();
  s.dictation.start();
  const first = s.Rec.last();
  first.say('before the stop');
  s.dictation.stop();
  s.dictation.start();
  const second = s.Rec.last();
  assert.notEqual(first, second);
  first.finishWith();
  second.say('after the restart', true);
  assert.deepEqual(s.finals(), ['before the stop', 'after the restart']);
  assert.equal(s.dictation.listening, true);
  assert.equal(s.Rec.made.length, 2, 'the old session ending must not start another one');
});

test('a phrase keeps the language of the session it was spoken in', () => {
  const s = setup();
  s.Rec.finalizeOnStop = true;
  s.dictation.start();
  const bengali = s.Rec.last();
  bengali.say('আমি');
  s.clock.advance(100);
  s.config.lang = 'en';
  s.config.locale = 'en-US';
  s.dictation.relaunch();
  assert.deepEqual(s.only('final'), [['আমি', 'bn']]);
  s.clock.advance(TIMING.restart);
  assert.equal(s.Rec.last().lang, 'en-US');
  s.Rec.last().say('hello', true);
  assert.deepEqual(s.only('final')[1], ['hello', 'en']);
});

test('switching language many times in a row is not taken for a speech service that keeps failing', () => {
  const s = setup();
  s.Rec.finalizeOnStop = true;
  s.dictation.start();
  for (let i = 0; i < 20; i++) {
    s.clock.advance(100);   // far shorter than a session that counts as having worked
    s.config.lang = i % 2 ? 'bn' : 'en';
    s.dictation.relaunch();
    s.clock.advance(TIMING.restart);
  }
  assert.deepEqual(s.errors(), []);
  assert.equal(s.dictation.listening, true);
  assert.equal(s.Rec.made.length, 21);
  // Sessions that end by themselves at once are still counted.
  for (let i = 0; i <= TIMING.quickEndLimit; i++) {
    s.Rec.last().end();
    s.clock.advance(TIMING.restart);
  }
  assert.deepEqual(s.errors(), ['unstable']);
});

test('relaunch restarts even when keep listening is off', () => {
  const s = setup({ config: { keepListening: false } });
  s.Rec.finalizeOnStop = true;
  s.dictation.start();
  s.clock.advance(1000);
  s.dictation.relaunch();
  s.clock.advance(TIMING.restart);
  assert.equal(s.Rec.made.length, 2);
  assert.equal(s.dictation.listening, true);
});

test('without a recognizer, start reports that the browser is unsupported', () => {
  const s = setup({ noRecognizer: true });
  assert.equal(s.dictation.start(), false);
  assert.deepEqual(s.errors(), ['unsupported']);
  assert.deepEqual(s.only('state'), []);
});

test('starting twice does not open two sessions', () => {
  const s = setup();
  s.dictation.start();
  s.dictation.start();
  assert.equal(s.Rec.made.length, 1);
});

test('a start the browser refuses is retried, then given up on', () => {
  const s = setup();
  s.Rec.throwOnStart = true;
  s.dictation.start();
  s.clock.advance(250);
  s.Rec.throwOnStart = false;
  s.clock.advance(250);
  assert.ok(s.Rec.last().started);
  assert.deepEqual(s.errors(), []);
  assert.deepEqual(s.only('state'), [[true]]);

  const never = setup();
  never.Rec.throwOnStart = true;
  never.dictation.start();
  never.clock.advance(5000);
  assert.deepEqual(never.errors(), ['unstable']);
  assert.equal(never.clock.pending(), 0);
});

test('stop leaves no timers behind once the session has closed', () => {
  const s = setup();
  s.Rec.finalizeOnStop = true;
  s.dictation.start();
  s.Rec.last().say('x');
  s.dictation.stop();
  assert.equal(s.clock.pending(), 0);
});
