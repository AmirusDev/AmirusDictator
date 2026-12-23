/* Amirus Dictator: decides what to type into another app, and when, while a phrase is still being spoken.
   Used by the web app when the Windows helper types for it. Loads as a plain script (global AmirusLive) or with
   require(). Needs AmirusText (core/text.js).

   Live typing: words are typed while you are still speaking, once the recognizer has reported them unchanged
   three times in a row and they are not among the last two words (those still change the most). Nothing typed
   is ever deleted again, so a word the recognizer revises later stays as first typed. When the phrase is
   finished, whatever was not typed yet follows, with its closing punctuation.

   The recognizer rewords a phrase as it goes on: "two hundred and fifty taka" becomes "250 taka", "0 1 7 1 2" becomes
   "01712", "well known" becomes "well-known". So the number of typed words does not tell where to go on. Instead, each
   new wording is lined up with the one before it. Where that leaves a doubt, words are rather typed twice than left
   out. */
(function (root, factory) {
  'use strict';
  var api = factory(typeof module === 'object' && module.exports ? require('./text.js') : root.AmirusText);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.AmirusLive = api;
})(typeof globalThis !== 'undefined' ? globalThis : self, function (Text) {
  'use strict';

  var CONTEXT = 200;    // how much of the typed text is remembered to decide spacing and capitals
  var REPORTS = 3;      // a word is typed when this many reports in a row agree on it…
  var UNSETTLED = 2;    // …and at least this many words follow it
  // A word that can stand for several spoken ones: a number, an amount, a time, an address.
  var SHORT = /[\p{Nd}\p{S}%@&\/]|[^\s.]\.[^\s.]/u;

  var wordsOf = function (t) { t = String(t).trim(); return t ? t.split(/\s+/) : []; };
  // Two words are the same if their letters are: marks, hyphens and capitals come and go. NFC, like core/text.js:
  // a recognizer may spell য় as one character or as two.
  var norm = function (w) { return (w || '').normalize('NFC').toLowerCase().replace(/[.,?!।;:'’-]/g, ''); };

  /* Can several of the words in front of `end` be the single word `one` in another wording? Calls take(how many, gain)
     for each number of them that can: "good bye" has the letters of "goodbye", and 250 may be "two hundred and fifty"
     (but not "2 or 3"). */
  function joined(words, end, one, take) {
    var letters = '', short = one.short;
    for (var n = 1; n <= end && (short || letters.length < one.text.length); n++) {
      var word = words[end - n];
      letters = word.text + letters;
      if (word.short && one.text.indexOf(word.text) < 0) short = false;
      if (n > 1 && letters === one.text) take(n, 1);
      else if (n > 1 && short) take(n, -1);
    }
  }

  /* Lines up two wordings of the same speech so that as many words as possible agree and as few as possible differ.
     Either may go on longer than the other. Returns the steps, {a, b} to {a2, b2}: these words of `a` are those of `b`.
     same: they have the same letters. odd: how many words differ up to there. */
  function lineUp(a, b) {
    var prepare = function (w) { return {text: norm(w), short: SHORT.test(w)}; };
    var x = a.map(prepare), y = b.map(prepare), table = [], best, i, j;
    // The best way to pair the first i words of a with the first j of b ends with m and n of them.
    var step = function (m, n, gain) {
      var from = table[i - m][j - n], total = from.total + gain, odd = gain > 0 ? from.odd : from.odd + m + n;
      if (total > best.total) best = {total: total, odd: odd, a: i - m, b: j - n, a2: i, b2: j, same: gain > 0};
    };
    for (i = 0; i <= x.length; i++) {
      table.push([]);
      for (j = 0; j <= y.length; j++) {
        best = {total: i || j ? -Infinity : 0, odd: 0};
        if (j) step(0, 1, -1);
        if (i) step(1, 0, -1);
        if (i && j) {
          step(1, 1, x[i - 1].text === y[j - 1].text ? 1 : -1);
          joined(x, i, y[j - 1], function (n, gain) { step(n, 1, gain); });
          joined(y, j, x[i - 1], function (n, gain) { step(1, n, gain); });
        }
        table[i].push(best);
      }
    }
    // What one of them has beyond the end of the other does not count as a difference.
    var end = table[x.length][y.length], steps = [];
    for (j = y.length; j >= 0; j--) if (table[x.length][j].total > end.total) end = table[x.length][j];
    for (i = x.length - 1; i >= 0; i--) {
      best = table[i][y.length];
      // (A number can stand for any number of words. If the word after it comes twice, the one that leaves fewer words
      // to the number is the right one.)
      if (best.total > end.total || (best.total === end.total && best.same && best.odd < end.odd)) end = best;
    }
    for (; end.a2 || end.b2; end = table[end.a][end.b]) steps.unshift(end);
    return steps;
  }

  /* What is left to type of a phrase, now that it is worded like this: {words}, or null if that cannot be told yet.
     For a finished phrase there is always an answer. It can come with `next`, what is known of the phrase after it, if
     some words of that are typed already. */
  function untyped(mine, words, finished) {
    var same = 0;   // the words at the beginning that have not changed. Mostly no typed word comes after them.
    while (same < mine.typed.length && norm(words[same]) === norm(mine.typed[same])) same++;
    var before = mine.typed.slice(same).concat(mine.coming), now = words.slice(same), count = mine.typed.length - same;
    if (!count) return {words: now};
    var last = null, end = 0;   // the step with the last typed word; where the last step ends
    var kept = same, gone = 0;  // how many words agree, and how many typed ones do not (a number is neither)
    var added = false;          // there are new words between the typed ones
    var number = null;          // the step in which a typed number has got another form, until the words after it…
    var against = 0;            // …show that all of it is there: more of them are known ones than others
    lineUp(before, now).forEach(function (s) {
      var word = s.same && norm(before[s.a]);
      if (word) {
        kept++;
        // ("and" can be the one in "two hundred and fifty", and a digit can be in the number as well.)
        if (word !== 'and' && !SHORT.test(word) && --against < 0) number = null;
      } else if (!s.same) {
        // (Behind a new word, the known ones can be the end of the number itself: "2500 fish five hundred".)
        if (number && s.a2 === s.a) against = Infinity; else against++;
        if (last) { /* the typed words are all behind us */ }
        else if (s.a2 === s.a) {
          added = true;
          // A new number in front of typed words. In "250 to two" it is what "two hundred" has become, and the typed
          // "two" only looks like the one behind it. Nothing after it can rule that out.
          if (!number && SHORT.test(now[s.b])) { number = s; against = Infinity; }
        } else if (!SHORT.test(before.slice(s.a, s.a2).concat(now.slice(s.b, s.b2)).join(' '))) gone++;
        else if (!number) { number = s; against = 0; }
      }
      if (!last && s.a2 >= count) last = s;
      end = s.a2;
    });
    if (!finished && (!last || number)) return null;
    // Nothing of it is typed. Or words were typed ahead, but the recognizer has dropped them: this begins differently.
    if (!kept || (mine.ahead && (added || gone >= kept))) return {words: words};
    // "two hundred" has become 250, and "and fifty" may be missing. Then all of it is typed again.
    if (number) return {words: now.slice(number.b)};
    // It ends before the typed words do: at times two phrases are reported together, and then the first one is finished.
    if (!last) return {words: [], next: {typed: before.slice(end, count), coming: mine.coming, seen: [], ahead: true}};
    return {words: before.slice(count, last.a2).concat(now.slice(last.b2))};
  }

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
        typed: [],     // its words that are typed
        coming: [],    // the words after them, as reported last
        seen: [],      // how many reports in a row agree on each of those
        ahead: false   // the typed ones were typed before the phrase in front of it was finished
      });
    }

    return {
      /* A new dictation run starts: forget what was typed before. */
      begin: function () { ctx = ''; phrases = {}; },
      /* The session ended or typing is not possible right now: forget its phrase in progress. */
      reset: function (id) { delete phrases[id]; },
      /* The words heard so far in the phrase in progress. Not to be called while an older session still has words to
         come: those were said first, so they are typed first. */
      interim: function (live, lang, id) {
        var S = o.settings();
        if (!S.liveType) return;
        var mine = phrase(id), left = untyped(mine, wordsOf(live), false), n = 0;
        if (!left) return;   // the next report, or the end of the phrase, will tell
        mine.seen = left.words.map(function (word, i) { return norm(word) === norm(mine.coming[i]) ? (mine.seen[i] || 0) + 1 : 1; });
        mine.coming = left.words;
        mine.ahead = false;
        while (n < mine.coming.length - UNSETTLED && mine.seen[n] >= REPORTS) n++;
        // Never stop right after the first word of a two-word command ("new" of "new line").
        while (n > 0 && Text.CMD_FIRST.has(norm(mine.coming[n - 1]))) n--;
        if (!n) return;
        var chunk = mine.coming.splice(0, n), begun = mine.typed.length > 0;
        mine.seen.splice(0, n);
        mine.typed = mine.typed.concat(chunk);
        send(Text.processPhrase(chunk.join(' '), ctx, {settings: S, lang: lang, partial: true, joined: begun}));
      },
      /* A finished phrase: type what live typing has not typed yet. */
      final: function (raw, lang, id) {
        var S = o.settings(), words = wordsOf(raw), mine = phrase(id);
        if (!words.length) return;
        var left = untyped(mine, words, true), begun = mine.typed.length > 0;
        if (left.words.length) send(Text.processPhrase(left.words.join(' '), ctx, {settings: S, lang: lang, whole: raw, joined: begun}));
        else if (S.autoPunct && !/[.?!।]\s*$/.test(ctx)) send(Text.endMark(raw, lang === 'bn', S));
        if (left.next) phrases[id] = left.next; else delete phrases[id];
      }
    };
  }

  return {createLiveTyper: createLiveTyper};
});
