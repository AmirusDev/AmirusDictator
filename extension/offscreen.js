/* Amirus Dictator extension: the hidden page that listens.
   It runs the shared speech engine (core/speech.js) and reports what it hears to the background worker, which
   passes it on to the page being typed into. Only chrome.runtime is available here, so settings arrive by message. */
(function () {
  'use strict';

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let settings = null;
  let closedSent = true;    // nothing has listened yet, so there is nothing to report as closed

  function tell(event, extra) {
    chrome.runtime.sendMessage(Object.assign({to: 'background', type: 'speech', event: event}, extra)).catch(() => {});
  }
  /* The background worker closes this page once the last session has really ended (its last words delivered).
     The engine knows when that is: a session that is restarted in the middle of a run is one more session whose
     last words must be waited for. */
  function maybeClosed() {
    if (closedSent || dictation.busy) return;
    closedSent = true;
    tell('closed');
  }

  const dictation = AmirusSpeech.createDictation({
    recognizer: () => SR,
    config: () => ({
      locale: settings.lang === 'bn' ? settings.bnLocale : settings.enLocale,
      lang: settings.lang,
      keepListening: settings.keepListening
    }),
    singleShot: false,   // desktop browsers only
    hooks: {
      state(on) {
        if (on) closedSent = false;
        tell('state', {on: on});
        if (!on) maybeClosed();
      },
      interim(text, lang) { tell('interim', {text: text, lang: lang}); },
      final(text, lang) { tell('final', {text: text, lang: lang}); },
      hearing(on) { tell('hearing', {on: on}); },
      reset() { setTimeout(maybeClosed, 0); },   // a session ended: after its last words have been passed on
      error(code) {
        if (code !== 'blocked') { tell('error', {code: code}); return; }
        // Blocked in Chrome (the permission can be asked for again) or by the computer itself (it cannot).
        micState().then(state => tell('error', {code: code, mic: state}));
      }
    }
  });

  /* An offscreen page cannot show the permission prompt, so it must already be granted (see mic.html). */
  function micState() {
    if (!navigator.permissions || !navigator.permissions.query) return Promise.resolve('granted');
    return navigator.permissions.query({name: 'microphone'}).then(status => status.state, () => 'granted');
  }

  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (!msg || msg.to !== 'offscreen' || sender.id !== chrome.runtime.id) return undefined;
    if (msg.type === 'start') {
      settings = msg.settings;
      micState().then(state => {
        if (state !== 'granted') { reply({needsMic: true, state: state}); return; }
        if (!SR) { reply({ok: false, code: 'unsupported'}); return; }
        dictation.start();
        reply({ok: true});
      });
      return true;   // the answer comes later
    }
    if (msg.type === 'stop') {
      dictation.stop();
      setTimeout(maybeClosed, 0);
      reply({ok: true});
    } else if (msg.type === 'settings') {
      const before = settings;
      settings = msg.settings;
      // A new language, accent or listening mode needs a new recognizer session.
      if (before && ['lang', 'bnLocale', 'enLocale', 'keepListening'].some(k => before[k] !== settings[k])) dictation.relaunch();
      reply({ok: true});
    } else if (msg.type === 'status') {
      reply({listening: dictation.listening});
    }
    return undefined;
  });
})();
