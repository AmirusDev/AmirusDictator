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
    var snaps = [];    // the last three interim word lists
    var typed = [];    // words of the phrase in progress that were already typed
    var ctx = '';      // the tail of everything typed in this run

    function send(out) {
      if (!out) return;
      ctx = (ctx + out).slice(-CONTEXT);
      o.send(out);
    }
    function reset() { snaps = []; typed = []; }

    /* Where the not-yet-typed part of a finished phrase starts. The final wording can differ slightly from what
       was typed live, so look for the last typed word near its expected place before falling back to counting. */
    function seam(fwords) {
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
      begin: function () { ctx = ''; reset(); },
      /* The session ended or typing is not possible right now: forget the phrase in progress. */
      reset: reset,
      /* The words heard so far in the phrase in progress. */
      interim: function (live, lang) {
        var S = o.settings();
        if (!S.liveType) return;
        var words = wordsOf(live);
        snaps.push(words);
        if (snaps.length > 3) snaps.shift();
        if (snaps.length < 3) return;
        var n = typed.length;
        while (n < words.length - 2 && norm(snaps[0][n]) === norm(words[n]) && norm(snaps[1][n]) === norm(words[n])) n++;
        // Never stop right after the first word of a two-word command ("new" of "new line").
        while (n > typed.length && Text.CMD_FIRST.has(norm(words[n - 1]))) n--;
        if (n <= typed.length) return;
        var chunk = words.slice(typed.length, n), joined = typed.length > 0;
        typed = typed.concat(chunk);
        send(Text.processPhrase(chunk.join(' '), ctx, {settings: S, lang: lang, partial: true, joined: joined}));
      },
      /* A finished phrase: type what live typing has not typed yet. */
      final: function (raw, lang) {
        var S = o.settings();
        var fwords = wordsOf(raw), from = seam(fwords), rest = fwords.slice(from).join(' ');
        if (rest) send(Text.processPhrase(rest, ctx, {settings: S, lang: lang, whole: raw, joined: from > 0}));
        else if (typed.length && S.autoPunct && !/[.?!।]\s*$/.test(ctx)) send(Text.endMark(raw, lang === 'bn', S));
        // Words typed past the end of this phrase already belong to the next one.
        typed = typed.slice(fwords.length);
        snaps = [];
      }
    };
  }

  return {createLiveTyper: createLiveTyper};
});
