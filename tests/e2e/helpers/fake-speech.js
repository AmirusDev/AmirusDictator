/* A stand-in for the browser's speech recognizer, for the end-to-end tests. Runs in the page under test.
   The real one needs a microphone and a speech service; this one hears what the test tells it to:

     __speech.hear('আমি')            words that may still change (an interim result)
     __speech.say('আমি ভাত খাই')      a finished phrase (a final result)
     __speech.error('network')       the recognizer fails with that error code
     __speech.end()                  the session ends by itself
     __speech.refuse = 'not-allowed' every start fails with that error code, until set back to ''
     __speech.mute = true            every start is accepted and then nothing happens, ever (Apple's recognizer
                                     where it is not allowed to run)
     __speech.slow = 300             stop() takes that many milliseconds to hand over the last words and close,
                                     as the real one does while it waits for the speech service
     __speech.cutsOff = true         a session that is still closing is ended by the next one that starts, without
                                     its last words (Safari)
     __speech.active                 a session is open
     __speech.log                    every start, stop and abort the page asked for

   It behaves like Chrome where that matters to the page: a session without "continuous" ends after one phrase,
   stop() turns pending words into a final result before the session ends, and abort() drops them. */
(function () {
  'use strict';
  var current = null;
  var control = { refuse: '', mute: false, slow: 0, cutsOff: false, log: [], sessions: 0 };

  function result(text, isFinal) { return { 0: { transcript: text, confidence: 0.9 }, length: 1, isFinal: isFinal }; }
  function fire(rec, type, detail) {
    var handler = rec['on' + type];
    if (typeof handler === 'function') handler.call(rec, Object.assign({ type: type }, detail));
  }
  function report(rec, from) { fire(rec, 'result', { resultIndex: from, results: rec._results.slice() }); }
  function close(rec) {
    if (!rec._open) return;
    rec._open = false;
    if (current === rec) current = null;
    if (!rec._mute) fire(rec, 'end');
  }

  function FakeRecognition() {
    this.lang = '';
    this.continuous = false;
    this.interimResults = false;
    this.maxAlternatives = 1;
    this._open = false;
    this._results = [];
  }
  FakeRecognition.prototype.start = function () {
    var rec = this;
    if (rec._open) throw new DOMException('recognition has already started', 'InvalidStateError');
    control.log.push({ call: 'start', lang: rec.lang, continuous: rec.continuous });
    rec._open = true;
    rec._results = [];
    rec._mute = control.mute;
    if (rec._mute) return;
    if (control.refuse) {
      var code = control.refuse;
      setTimeout(function () { fire(rec, 'error', { error: code }); close(rec); }, 0);
      return;
    }
    control.sessions++;
    var older = current;
    if (older && control.cutsOff) setTimeout(function () { fire(older, 'error', { error: 'aborted' }); close(older); }, 0);
    current = rec;
    setTimeout(function () { if (rec._open) { fire(rec, 'start'); fire(rec, 'audiostart'); } }, 0);
  };
  FakeRecognition.prototype.stop = function () {
    var rec = this;
    if (!rec._open) return;
    control.log.push({ call: 'stop' });
    setTimeout(function () {
      if (!rec._open) return;
      var last = rec._results.length - 1;
      if (last >= 0 && !rec._results[last].isFinal) {   // Chrome finishes the words it has
        rec._results[last] = result(rec._results[last][0].transcript, true);
        report(rec, last);
      }
      close(rec);
    }, control.slow);
  };
  FakeRecognition.prototype.abort = function () {
    var rec = this;
    if (!rec._open) return;
    control.log.push({ call: 'abort' });
    setTimeout(function () { close(rec); }, 0);
  };

  function pending(rec) {
    var last = rec._results.length - 1;
    return last >= 0 && !rec._results[last].isFinal ? last : rec._results.length;
  }
  control.hear = function (text) {
    var rec = current;
    if (!rec) return false;
    var at = pending(rec);
    if (at === rec._results.length) fire(rec, 'speechstart');
    rec._results[at] = result(text, false);
    report(rec, at);
    return true;
  };
  control.say = function (text) {
    var rec = current;
    if (!rec) return false;
    var at = pending(rec);
    rec._results[at] = result(text, true);
    report(rec, at);
    fire(rec, 'speechend');
    if (!rec.continuous) close(rec);
    return true;
  };
  control.error = function (code) {
    var rec = current;
    if (!rec) return false;
    fire(rec, 'error', { error: code });
    close(rec);
    return true;
  };
  control.end = function () {
    if (!current) return false;
    close(current);
    return true;
  };
  Object.defineProperty(control, 'active', { get: function () { return !!current; } });
  Object.defineProperty(control, 'lang', { get: function () { return current ? current.lang : ''; } });

  window.SpeechRecognition = window.webkitSpeechRecognition = FakeRecognition;
  window.__speech = control;
})();
