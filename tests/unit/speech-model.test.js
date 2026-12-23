'use strict';
// The speech engine and the live typer against a browser that misbehaves at random, in the ways real ones do: its
// sessions answer late or never, end by themselves, are cut off by the next one, ignore stop() or abort(), lose their
// connection or the microphone or refuse to start, while the user stops, starts, switches language and closes the
// window that listens in the middle of a sentence.
// Whatever happens, each word the page was told about has to come out once and in the order it was said, and dictation
// that is being heard does not give up. Each run follows from its number alone.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createDictation, TIMING } = require('../../core/speech.js');
const { createLiveTyper } = require('../../core/live.js');
const { DEFAULTS } = require('../../core/text.js');
const { fakeClock } = require('./helpers/clock.js');
const { random } = require('./helpers/random.js');

const RUNS = 3000;

function run(seed) {
  const next = random(seed), clock = fakeClock();
  const chance = p => next() < p, between = (a, b) => a + Math.floor(next() * (b - a + 1));
  const history = [], note = line => history.push(`${clock.now()} ${line}`);
  const fail = why => { throw new assert.AssertionError({ message: `run ${seed}: ${why}\n${history.slice(-60).join('\n')}` }); };

  /* ---------- the browser ---------- */
  const browser = {
    onePhrase: chance(0.4),                       // a session ends after each phrase (phones, Safari)
    cutsOff: chance(0.35),                        // a new session ends the one that is still closing (Safari)
    refusesTwo: chance(0.12),                     // …or cannot start until that one has closed
    answersAfter: [between(0, 300), between(300, 2500)],
    ignoresStop: chance(0.15) ? 0.4 : 0,
    obeysAbort: chance(0.5),                      // also after stop(): Chrome does not
    losesWords: chance(0.3) ? 0.5 : 0,            // ends without making the last words final
    getsStuck: chance(0.3) ? 0.3 : 0,             // never makes a phrase final by itself
    dropsConnection: chance(0.3) ? 0.05 : 0,
    losesMicrophone: chance(0.3) ? 0.05 : 0,
    forgetsToEnd: chance(0.3) ? 0.5 : 0,          // reports an error and does not say that it has ended
  };
  const brisk = chance(0.25);                     // the user says short phrases, one right after another
  const sessions = [], phrases = [];
  class Recognizer {
    constructor() { this.state = 'new'; this.results = []; sessions.push(this); this.name = '#' + sessions.length; }
    fire(name, event) { if (this['on' + name]) this['on' + name](event || {}); }
    start() {
      const others = sessions.filter(s => s.state === 'listening' || s.state === 'closing');
      if (browser.refusesTwo && others.length) { this.state = 'over'; note(this.name + ' refused'); throw new Error('InvalidStateError'); }
      this.state = 'listening';
      note(this.name + ' starts');
      for (const other of others) {               // the new session has the microphone now
        other.deaf = true;
        if (browser.cutsOff) clock.setTimeout(() => other.end('aborted'), between(0, 50));
      }
      clock.setTimeout(() => { if (this.state === 'listening') { this.fire('start'); this.fire('audiostart'); } }, between(0, 60));
    }
    /* The user says one more word, or falls silent so that the phrase is finished. */
    hear() {
      if (this.state !== 'listening' || this.deaf) return;
      if (!this.phrase) {
        this.phrase = { number: phrases.length + 1, words: [], told: 0, stuck: chance(browser.getsStuck) };
        phrases.push(this.phrase);
        this.fire('speechstart');
      } else if (chance(brisk ? 0.8 : 0.25)) { if (!this.phrase.stuck) this.finalize(); return; }
      this.phrase.words.push(`w${this.phrase.number}x${this.phrase.words.length + 1}`);
      this.report(false);
    }
    report(isFinal) {
      const { phrase } = this, at = phrase.at === undefined ? (phrase.at = this.results.length) : phrase.at;
      if (!this.givenUp) phrase.told = phrase.words.length;
      if (clock.now() - this.stoppedAt >= TIMING.stopGrace) phrase.late = true;   // it was to be done by then
      this.results[at] = Object.assign([{ transcript: phrase.words.join(' ') }], { isFinal });
      note(`${this.name} ${isFinal ? 'final' : 'hears'}: ${phrase.words.join(' ')}`);
      if (isFinal) this.phrase = null;
      this.fire('result', { resultIndex: at, results: this.results });
    }
    finalize() {
      if (!this.phrase) return;
      this.report(true);
      this.fire('speechend');
      if (browser.onePhrase) { this.state = 'closing'; clock.setTimeout(() => this.end(), between(0, 200)); }
    }
    end(error) {
      if (this.state === 'over') return;
      note(`${this.name} ends ${error || ''}`);
      if (error) this.fire('error', { error });
      this.state = 'over';
      if (error && chance(browser.forgetsToEnd)) note(this.name + ' does not say so'); else this.fire('end');
    }
    stop() {
      if (this.stoppedAt === undefined) this.stoppedAt = clock.now();
      if (this.state !== 'listening' || chance(browser.ignoresStop)) return;
      this.state = 'closing';
      clock.setTimeout(() => { if (this.state !== 'over' && !chance(browser.losesWords)) this.finalize(); this.end(); }, between(...browser.answersAfter));
    }
    abort() {
      if (this.state !== 'over' && clock.now() - this.stoppedAt < TIMING.kickGrace) fail(this.name + ' had no time to answer');
      this.givenUp = true;
      if (this.stoppedAt === undefined || browser.obeysAbort) clock.setTimeout(() => this.end('aborted'), between(0, 20));
    }
  }

  /* ---------- the app ---------- */
  const finals = [];
  let typed = '', preview = '', on = false;
  const settings = Object.assign({}, DEFAULTS, { liveType: chance(0.8) });
  const typer = createLiveTyper({ settings: () => settings, send(text) { typed += text; note('types ' + JSON.stringify(text)); } });
  const dictation = createDictation({
    recognizer: () => Recognizer,
    config: () => ({ locale: 'en-US', lang: 'en', keepListening }),
    singleShot: browser.onePhrase,
    clock,
    hooks: {
      begin(unfinished) { if (!unfinished) { typer.begin(); typed += '\n'; } },
      state(now) { if (now === on) fail('the state was reported twice'); on = now; if (!on) preview = ''; note(on ? 'is on' : 'is off'); },
      interim(text, lang, id, waiting) { preview = text; if (text && !waiting) typer.interim(text, lang, id); },
      final(text, lang, id) { finals.push(text); typer.final(text, lang, id); },
      reset(id) { typer.reset(id); },
      error(code) {
        note('gives up: ' + code);
        if (code === 'unstable' && sessions.slice(-TIMING.quickEndLimit - 1).some(s => s.results.length)) fail('gave up although it was hearing the user');
      },
    },
  });
  const keepListening = chance(0.8);

  /* ---------- the user ---------- */
  const listening = () => sessions.filter(s => s.state === 'listening').pop();
  dictation.start();
  for (let i = between(5, 70); i > 0; i--) {
    const what = next(), session = listening();
    if (what < 0.72) { if (session) session.hear(); }
    else if (what < 0.77) { if (dictation.listening) dictation.stop(); else dictation.start(); }
    else if (what < 0.80) { if (dictation.listening) { dictation.stop(); clock.advance(between(0, 1500)); dictation.start(); } }
    else if (what < 0.83) dictation.relaunch();   // the language was switched
    else if (what < 0.83 + browser.dropsConnection) { if (session) session.end('network'); }
    else if (what < 0.87) { if (session) { if (!chance(browser.losesWords)) session.finalize(); session.end(); } }
    else if (what < 0.87 + browser.losesMicrophone) {
      if (session) session.end(['audio-capture', 'not-allowed', 'service-not-allowed'][between(0, 2)]);
      if (chance(0.7)) { clock.advance(between(0, 1500)); dictation.start(); }
    }
    else if (what > 0.99) {                       // the window is closed: nothing more is heard from its sessions
      note('the window closes');
      for (const one of sessions) one.state = 'over';
      dictation.stop(true);
    }
    clock.advance(chance(brisk ? 0.02 : 0.12) ? between(1000, 9000) : between(0, brisk ? 100 : 450));
    const done = finals.join(' ').split(' ');
    if (preview && preview.split(' ').some(word => done.includes(word))) fail('the preview shows words that are finished: ' + preview);
  }
  dictation.stop();
  clock.advance(TIMING.stopGrace * 3);

  /* ---------- what came of it ---------- */
  const words = typed.toLowerCase().replace(/\./g, '').split(/\s+/).filter(Boolean);
  for (const word of words) if (!/^w\d+x\d+$/.test(word)) fail('typed without a space: ' + word);
  for (const phrase of phrases) {
    const told = phrase.words.slice(0, phrase.told).join(' ');
    if (!told) continue;                          // said to a session that had been given up on
    const got = finals.filter(text => text.split(' ')[0] === phrase.words[0]);
    if (got.length !== 1) fail(`"${told}" came out ${got.length} times`);
    if (!(got[0] + ' ').startsWith(told + ' ')) fail(`"${told}" came out as "${got[0]}"`);
    if (words.filter(word => word.startsWith(`w${phrase.number}x`)).join(' ') !== got[0]) fail(`"${got[0]}" was typed differently`);
  }
  const order = list => list.map(word => +word.match(/^w(\d+)x/)[1]).filter(number => !phrases[number - 1].late);
  for (const [name, numbers] of [['the phrases', order(finals)], ['what was typed', order(words)]]) {
    if (numbers.some((n, i) => n < numbers[i - 1])) fail(name + ' came out of order: ' + numbers.join(' '));
  }
  if (preview) fail('left in the preview: ' + preview);
  if (dictation.busy && !sessions.some(s => s.state !== 'over')) fail('still busy');
  return phrases.length;
}

test(`${RUNS} dictations in browsers that misbehave: nothing is lost, nothing comes twice, and all in order`, () => {
  let phrases = 0;
  for (let seed = 1; seed <= RUNS; seed++) phrases += run(seed);
  assert.ok(phrases > RUNS * 3, `the runs had something to say (${phrases} phrases)`);
});
