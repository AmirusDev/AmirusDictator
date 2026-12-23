/* Amirus Dictator: decides what to type into another app, and when, while a phrase is still being spoken.
   Used by the web app when the Windows helper types for it. Loads as a plain script (global AmirusLive) or with
   require(). Needs AmirusText (core/text.js).

   Live typing: words are typed while you are still speaking, once the recognizer has reported them unchanged
   three times in a row and they are not among the last two words (those still change the most). Nothing typed
   is ever deleted again, so a word the recognizer revises later stays as first typed. When the phrase is
   finished, whatever was not typed yet follows, with its closing punctuation. */
(function (root, factory) {
  'use strict';
  var api = factory(typeof module === 'object' && module.exports ? require('./text.js') : root.AmirusText);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.AmirusLive = api;
})(typeof globalThis !== 'undefined' ? globalThis : self, function (Text) {
  'use strict';

  var CONTEXT = 200;   // how much of the typed text is remembered to decide spacing and capitals
  var wordsOf = function (t) { t = String(t).trim(); return t ? t.split(/\s+/) : []; };
  // NFC, like core/text.js: a recognizer may spell য় as one character or as two, and both are the same word.
  var norm = function (w) { return (w || '').normalize('NFC').toLowerCase().replace(/[.,?!।;:]/g, ''); };

  /* o.settings()  returns the current settings (see AmirusText.DEFAULTS, plus liveType)
     o.send(text)  types the text into the other app */
  function createLiveTyper(o) {
    var phrases = {};  // the phrase in progress of each recognizer session, see phrase()
    var ctx = '';      // the tail of everything typed in this run

    function send(out) {
      if (!out) return;
      ctx = (ctx + out).slice(-CONTEXT);
      o.send(out);
    }
    /* id: the session that hears the phrase. Usually there is one, but when dictation is stopped and started again
       at once, the old session still hands over its last words while the new one is listening. */
    function phrase(id) {
      return phrases[id] || (phrases[id] = {
        snaps: [],     // the last three interim word lists
        typed: []      // its words that were already typed
      });
    }

    /* An older session has a phrase it has not finished. That was said first, so it is typed first. */
    function owed(id) {
      return Object.keys(phrases).some(function (other) {
        return +other < id && (phrases[other].snaps.length > 0 || phrases[other].typed.length > 0);
      });
    }

    /* Where the not-yet-typed part of a finished phrase starts. The final wording can differ slightly from what
       was typed live, so look for the last typed word near its expected place before falling back to counting. */
    function seam(typed, fwords) {
      var n = typed.length;
      if (!n) return 0;
      if (n >= fwords.length) return fwords.length;
      var last = norm(typed[n - 1]), offsets = [0, -1, 1, -2, 2];
      for (var i = 0; i < offsets.length; i++) {
        var j = n - 1 + offsets[i];
        if (j >= 0 && j < fwords.length && norm(fwords[j]) === last) return j + 1;
      }
      return n;
    }

    return {
      /* A new dictation run starts: forget what was typed before. */
      begin: function () { ctx = ''; phrases = {}; },
      /* The session ended or typing is not possible right now: forget its phrase in progress. */
      reset: function (id) { delete phrases[id]; },
      /* The words heard so far in the phrase in progress. */
      interim: function (live, lang, id) {
        var S = o.settings();
        if (!S.liveType) return;
        var mine = phrase(id), snaps = mine.snaps, typed = mine.typed, words = wordsOf(live);
        snaps.push(words);
        if (snaps.length > 3) snaps.shift();
        if (snaps.length < 3) return;
        var n = typed.length;
        while (n < words.length - 2 && norm(snaps[0][n]) === norm(words[n]) && norm(snaps[1][n]) === norm(words[n])) n++;
        // Never stop right after the first word of a two-word command ("new" of "new line").
        while (n > typed.length && Text.CMD_FIRST.has(norm(words[n - 1]))) n--;
        if (n <= typed.length || owed(id)) return;
        var chunk = words.slice(typed.length, n), joined = typed.length > 0;
        mine.typed = typed.concat(chunk);
        send(Text.processPhrase(chunk.join(' '), ctx, {settings: S, lang: lang, partial: true, joined: joined}));
      },
      /* A finished phrase: type what live typing has not typed yet. */
      final: function (raw, lang, id) {
        var S = o.settings(), mine = phrase(id), typed = mine.typed;
        var fwords = wordsOf(raw), from = seam(typed, fwords), rest = fwords.slice(from).join(' ');
        if (rest) send(Text.processPhrase(rest, ctx, {settings: S, lang: lang, whole: raw, joined: from > 0}));
        else if (typed.length && S.autoPunct && !/[.?!।]\s*$/.test(ctx)) send(Text.endMark(raw, lang === 'bn', S));
        // Words typed past the end of this phrase already belong to the next one.
        mine.typed = typed.slice(fwords.length);
        mine.snaps = [];
      }
    };
  }

  return {createLiveTyper: createLiveTyper};
});
