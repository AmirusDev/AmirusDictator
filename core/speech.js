/* Amirus Dictator: runs the browser's speech recognizer and keeps it listening across pauses.
   Shared by the web app and the Chrome extension. Loads as a plain script (global AmirusSpeech) or with require().

   The Web Speech API is unreliable in ways this file hides from its callers:
   - A session ends by itself after every phrase (always on Android and iOS, often on desktop): it is restarted.
   - Chrome's recognizer sometimes goes quiet: words stay "pending" and never become final, or it hears speech
     and returns nothing. A watchdog notices within a few seconds, keeps the words already heard, and starts a
     fresh session.
   - The speech service drops its connection now and then: a few retries happen before giving up.
   - A session can end with words that never became final: they are kept rather than lost.
   - A session that was stopped takes a moment to hand over its last words. When dictation is started again in the
     meantime there are two sessions, and Safari cuts the older one off: each keeps the words it is still holding,
     and what the new one hears waits until the older one is done, so that everything comes in the order it was said.
   - Where Apple does not allow speech recognition (a web app on the Home Screen, another app's built-in
     browser), a session can start and then do nothing at all: no sound, no error, no end. */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.AmirusSpeech = api;
})(typeof globalThis !== 'undefined' ? globalThis : self, function () {
  'use strict';

  var TIMING = {
    tick: 500,          // how often the watchdog looks
    pending: 1500,      // unchanged pending words are made final after this long
    deaf: 6000,         // speech heard but nothing recognized for this long: start over
    kickGrace: 2000,    // how long stop() gets to deliver its final words before the session is dropped
    stopGrace: 3000,    // after the user stops, or after an error: how long the session gets to close
    quickEnd: 700,      // a session shorter than this that heard nothing counts as a failed start
    quickEndLimit: 5,   // this many failed starts in a row: give up
    networkRetries: 3,
    networkSession: 10000,   // a session that ran this long before its connection dropped had a working service
    restart: 30,        // pause before the next session
    restartAfterNetworkError: 600
  };

  var realClock = {
    now: function () { return Date.now(); },
    setTimeout: function (fn, ms) { return setTimeout(fn, ms); },
    clearTimeout: function (id) { clearTimeout(id); },
    setInterval: function (fn, ms) { return setInterval(fn, ms); },
    clearInterval: function (id) { clearInterval(id); }
  };

  /* o.recognizer()  returns the SpeechRecognition constructor to use, or a falsy value if there is none
     o.config()      returns {locale, lang, keepListening}; read at the start of every session
     o.singleShot    true where continuous mode misbehaves (Android repeats words, iOS ends anyway):
                     each session then hears one phrase and the next one starts by itself
     o.hidden()      optional; true when the page cannot keep a microphone open (used to explain a failure)
     o.startTimeout  optional; a session that shows no sign of life for this many ms after starting is given up
                     on with the error 'service'. Only for places where that is a known way of failing: elsewhere
                     a session rightly stays silent for as long as the browser's microphone question is open.
     o.clock         optional; replaces Date.now and the timers (tests)
     o.hooks         begin(unfinished)      a new dictation run is about to start; unfinished: a session of an
                                            earlier one has not closed yet, and may still hand over a phrase
                     state(listening)       listening turned on or off
                     interim(text, lang, id, waiting)   the words heard so far that are not passed on as final yet
                                            ('' clears them); waiting: words that were said before them, to an older
                                            session, are still to come
                     final(text, lang, id)  a finished phrase, with the language it was spoken in; id says which
                                            session heard it
                     hearing(active)        optional; speech was detected or stopped
                     reset(id)              optional; that session has closed: nothing more comes from it
                     error(code)            dictation stopped: 'unsupported' | 'blocked' | 'paused' | 'service' |
                                            'no-mic' | 'network' | 'language' | 'hidden' | 'unstable' */
  function createDictation(o) {
    var hooks = o.hooks || {};
    var clock = o.clock || realClock;
    var call = function (name, a, b, c, d) { if (typeof hooks[name] === 'function') hooks[name](a, b, c, d); };

    /* A session: {id, rec, lang, alive: it has shown a sign of life, heard: it has recognized something,
                   pending: the words it holds that are not final yet, since: when they last changed,
                   out: its finished phrases that have not been passed on yet, closed: nothing more is taken from it,
                   failed: when it reported an error, late: it had its time to finish, nothing waits for it any more} */
    var session = null;        // the current one
    var open = [];             // those with words still to come, oldest first: the current one, and stopped ones that are not done yet
    var made = 0;
    var want = false;          // the user wants dictation on
    var shown = false;         // the listening state last reported through hooks.state
    var worked = false;        // this run has had a session that really captured audio
    var forceRestart = false, startedAt = 0, quickEnds = 0, netErrors = 0;
    var speechSince = 0, kickedAt = 0;   // watchdog state
    var watchdog = null, restartTimer = null;

    function setShown(live) {
      if (shown === live) return;
      shown = live;
      call('state', live);
    }
    function clearTimers() {
      if (watchdog !== null) { clock.clearInterval(watchdog); watchdog = null; }
      if (restartTimer !== null) { clock.clearTimeout(restartTimer); restartTimer = null; }
    }
    function fail(code) {
      want = false;
      clearTimers();
      setShown(false);
      call('error', code);
    }
    function restartSoon(ms) {
      if (restartTimer !== null) clock.clearTimeout(restartTimer);
      restartTimer = clock.setTimeout(function () { restartTimer = null; if (want) spawn(); }, ms);
    }
    function countQuickEnd(me) {
      // (Up to its error. Until it is given up on, one that does not say that it has ended takes a while.)
      var over = me.failed === null ? clock.now() : me.failed;
      quickEnds = !me.heard && over - startedAt < TIMING.quickEnd ? quickEnds + 1 : 0;
      if (quickEnds <= TIMING.quickEndLimit) return true;
      fail(typeof o.hidden === 'function' && o.hidden() ? 'hidden' : 'unstable');
      return false;
    }

    /* Passes on what was heard, in the order in which it was said: as long as an older session has not finished its last
       words, the phrases of the next one wait. me: the session that has something new. */
    function deliver(me) {
      var held = session ? session.out.length : 0;
      for (var i = 0; i < open.length; i++) {
        var s = open[i];
        if (s.out.length) call('final', s.out.shift(), s.lang, s.id);
        else if (s.closed) { open.splice(i, 1); call('reset', s.id); }
        else if (unfinished(s)) break;
        else continue;
        i = -1;   // from the start again: the app may have done anything in the meantime
      }
      if (session && session !== me && session.out.length < held) show();
    }
    function unfinished(s) { return s.pending && !s.late; }
    /* The words of the current session that have not been passed on yet. */
    function show() {
      var waiting = open.some(function (s) { return s !== session && unfinished(s); });
      call('interim', session.out.concat(session.pending || []).join(' '), session.lang, session.id, waiting);
    }

    /* The current session no longer is: it has closed, or another one takes its place. */
    function leave() {
      session = null; speechSince = 0; kickedAt = 0;
      call('interim', '');
      call('hearing', false);
    }
    /* Nothing more is taken from this session: it has ended, or it does not answer. The words it still holds are
       kept. They were heard but never made final, e.g. because the connection dropped. */
    function close(me) {
      if (me.closed) return;
      me.closed = true;
      if (me.pending) me.out.push(me.pending);
      deliver(me);
      if (session === me) leave();
    }
    /* The session has ended, and the next one takes over if there is to be one. */
    function ended(me) {
      var current = session === me;
      close(me);
      if (!current) return;
      if (want && (o.config().keepListening || forceRestart)) {
        // A session that relaunch() or the watchdog ended says nothing about how well sessions start.
        var asked = forceRestart;
        forceRestart = false;
        if (asked || countQuickEnd(me)) restartSoon(netErrors ? TIMING.restartAfterNetworkError : TIMING.restart);
      } else {
        want = false;
        clearTimers();
        setShown(false);
      }
    }
    /* A session that is to end gets its time to hand over its last words and to say that it has ended.
       dead: it can do neither, as a rule: it has reported an error, or its window has closed. */
    function release(me, dead) {
      clock.setTimeout(function () {
        if (me.closed) return;
        // Chrome ignores abort() once stop() was called, so the words it still holds may never arrive: keep them
        // now, as the watchdog does, and take nothing more from it.
        if (me.pending || dead) ended(me);
        me.late = true;
        // A recognizer that ignores stop() would keep the microphone open: release it.
        try { me.rec.abort(); } catch (e) { /* already gone */ }
      }, TIMING.stopGrace);
    }

    function spawn() {
      var Ctor = o.recognizer();
      if (!Ctor) { fail('unsupported'); return; }
      var cfg = o.config();
      var rec = new Ctor();
      var me = {id: ++made, rec: rec, lang: cfg.lang, alive: false, heard: false, pending: '', since: 0, out: [], closed: false, failed: null, late: false};
      session = me;
      rec.lang = cfg.locale;
      rec.continuous = !!cfg.keepListening && !o.singleShot;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      rec.onstart = function () { me.alive = true; };
      rec.onaudiostart = function () { me.alive = true; if (session === me) worked = true; };
      rec.onresult = function (e) {
        me.alive = true;
        if (me.closed) return;
        // (A session the user has just stopped still delivers its last words, even if a new one has started.)
        var live = '';   // everything not final yet, including parts the browser reported in earlier events
        for (var i = 0; i < e.results.length; i++) {
          var said = e.results[i][0].transcript;
          if (/\S/.test(said)) me.heard = true;
          if (!e.results[i].isFinal) live += said;
          else if (i >= e.resultIndex) me.out.push(said);
        }
        if (live !== me.pending) { me.pending = live; me.since = clock.now(); }
        if (session === me) {
          speechSince = 0; netErrors = 0; worked = true;
          if (me.heard) quickEnds = 0;
        }
        deliver(me);
        if (session === me) show();
      };
      rec.onspeechstart = function () { me.alive = true; if (session === me) { speechSince = clock.now(); call('hearing', true); } };
      rec.onspeechend = function () { if (session === me) { speechSince = 0; call('hearing', false); } };
      rec.onerror = function (e) {
        me.alive = true;
        if (me.failed === null) me.failed = clock.now();
        release(me, true);
        if (session !== me) return;
        var code = e && e.error;
        // Once a run has been heard, a refusal means the browser wants a new tap (iOS), not that the mic is blocked.
        if (code === 'not-allowed') fail(worked ? 'paused' : 'blocked');
        else if (code === 'service-not-allowed') fail(worked ? 'paused' : 'service');
        else if (code === 'audio-capture') fail('no-mic');
        else if (code === 'network') {
          // A session that ran for a while and then lost its connection is a hiccup (Edge does it about every
          // half minute). Sessions that fail straight away, one after another, mean the service cannot be reached;
          // so does a single one that heard nothing, where no other session will follow it (keep listening is off).
          if (clock.now() - startedAt > TIMING.networkSession) netErrors = 1;
          else if (++netErrors > TIMING.networkRetries || !(me.heard || o.config().keepListening || forceRestart)) fail('network');
        }
        else if (code === 'language-not-supported') fail('language');
      };
      rec.onend = function () { ended(me); };

      startedAt = clock.now();
      open.push(me);
      try {
        rec.start();
        setShown(true);
      } catch (err) {
        // The browser refused to start right now (it does while an older session is still closing): try again.
        open.pop();
        session = null;
        if (countQuickEnd(me)) restartSoon(250);
      }
    }

    function tick() {
      if (!want || !session) return;
      var now = clock.now();
      if (o.startTimeout && !session.alive && now - startedAt >= o.startTimeout) {
        var mute = session;                          // started, and then nothing at all
        close(mute);
        try { mute.rec.abort(); } catch (e) { /* it never ran */ }
        fail('service');
        return;
      }
      if (kickedAt) {
        if (now - kickedAt < TIMING.kickGrace) return;
        var stuck = session;                         // stop() was ignored: drop the session and start over
        close(stuck);                                // (its end event, whenever it comes, must not start another one)
        try { stuck.rec.abort(); } catch (e) { /* already gone */ }
        spawn();
      } else if (session.pending ? now - session.since > TIMING.pending : speechSince && now - speechSince > TIMING.deaf) {
        kickedAt = now; speechSince = 0; forceRestart = true;
        try { session.rec.stop(); } catch (e) { /* not running */ }   // stop() makes the browser finalize what it has, then onend restarts
      }
    }

    return {
      /* Must be called straight from a tap or key press: iOS refuses a microphone that is asked for later. */
      start: function () {
        if (want) return true;
        if (!o.recognizer()) { call('error', 'unsupported'); return false; }
        clearTimers();
        want = true; worked = false; forceRestart = false;
        quickEnds = 0; netErrors = 0;
        call('begin', open.length > 0);
        if (session) leave();   // stopped a moment ago, and not closed yet
        watchdog = clock.setInterval(tick, TIMING.tick);
        spawn();
        return want;
      },
      /* Stops listening; the phrase in progress is still delivered. gone: the window that listened has closed. */
      stop: function (gone) {
        want = false;
        clearTimers();
        try { if (session) session.rec.stop(); } catch (e) { /* not running */ }
        setShown(false);
        open.forEach(function (s) { if (gone || s === session) release(s, gone); });
      },
      /* Ends the current session and starts a new one with the current config (language or accent changed). */
      relaunch: function () {
        if (!want || !session) return;
        forceRestart = true;
        try { session.rec.stop(); } catch (e) { /* not running */ }
      },
      get listening() { return want; },
      /* True while words can still arrive: dictation is on, or a session that was stopped has not closed yet. */
      get busy() { return want || open.length > 0; }
    };
  }

  return {createDictation: createDictation, TIMING: TIMING};
});
