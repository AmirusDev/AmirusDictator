/* Amirus Dictator: cleans up one recognized phrase (spoken punctuation, corrections, spacing, capitals).
   Shared by the web app and the Chrome extension. Loads as a plain script (global AmirusText) or with require().

   Mirrored in android/src/dev/amirus/dictator/TextFix.java: keep the two in step.

   No regular expression here uses a lookbehind assertion: Safari before 16.4 cannot parse one, and a single
   unparsable pattern would stop the whole app from starting on those iPhones. replaceBounded() checks the
   left edge of a match in code instead. tests/text.test.js fails if a lookbehind slips back in. */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.AmirusText = api;
})(typeof globalThis !== 'undefined' ? globalThis : self, function () {
  'use strict';

  var DEFAULTS = {autocorrect: true, capitalize: true, dari: true, commands: true, autoPunct: true, digits: 'keep', replacements: ''};

  var EDGE_R = '(?![\\p{L}\\p{M}\\p{N}])';
  var WORD_CHAR = /[\p{L}\p{M}\p{N}]/u;
  var BN_DIGITS = '০১২৩৪৫৬৭৮৯';
  var esc = function (s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); };

  /* The character that ends just before index i ('' at the start), keeping a surrogate pair whole. */
  function charBefore(text, i) {
    if (i <= 0) return '';
    var low = text.charCodeAt(i - 1);
    if (low >= 0xDC00 && low <= 0xDFFF && i > 1) {
      var high = text.charCodeAt(i - 2);
      if (high >= 0xD800 && high <= 0xDBFF) return text.slice(i - 2, i);
    }
    return text.charAt(i - 1);
  }
  var notAfterWord = function (text, i) { return !WORD_CHAR.test(charBefore(text, i)); };

  /* Replaces each match of the global regex `re` whose left edge passes okBefore(text, index) with `out`
     (a string, used as is, or a function of the match). With eatSpaces, the spaces and tabs in front of the
     match are replaced too, and a match that has some in front of it always passes. A match that fails the
     check is skipped and the search resumes one character later, exactly as a lookbehind would. One character
     can be two units long (an emoji): resuming in the middle of it would find the same match for ever. */
  function replaceBounded(text, re, okBefore, out, eatSpaces) {
    var result = '', last = 0, m;
    re.lastIndex = 0;
    while ((m = re.exec(text))) {
      var at = m.index, from = at;
      if (eatSpaces) while (from > last && (text.charAt(from - 1) === ' ' || text.charAt(from - 1) === '\t')) from--;
      if (!m[0] || !(from < at || okBefore(text, at))) { re.lastIndex = at + (text.codePointAt(at) > 0xFFFF ? 2 : 1); continue; }
      result += text.slice(last, from) + (typeof out === 'function' ? out(m) : out);
      last = at + m[0].length;
      re.lastIndex = last;
    }
    return result + text.slice(last);
  }

  /* ---------- spoken punctuation ---------- */
  var CMD_FIRST = new Set();   // first words of two-word commands; live typing never cuts a phrase right after one
  var COMMAND_WORDS = [
    ['\n\n', ['নতুন প্যারাগ্রাফ', 'নতুন অনুচ্ছেদ', 'new paragraph']],
    ['\n',   ['নতুন লাইন', 'পরের লাইন', 'new line']],
    ['?',    ['প্রশ্নবোধক চিহ্ন', 'প্রশ্ন চিহ্ন', 'question mark']],
    ['!',    ['বিস্ময়বোধক চিহ্ন', 'বিস্ময়সূচক চিহ্ন', 'বিস্ময় চিহ্ন', 'আশ্চর্যবোধক চিহ্ন', 'exclamation mark', 'exclamation point']],
    [';',    ['সেমিকোলন', 'semicolon']],
    [':',    ['কোলন', 'colon']],
    ['।',    ['দাঁড়ি', 'দাড়ি']],
    ['.',    ['full stop']],
    [',',    ['কমা', 'comma']]
  ];
  var COMMANDS = COMMAND_WORDS.map(function (row) {
    var out = row[0], words = row[1];
    words.forEach(function (w) { var parts = w.normalize('NFC').split(' '); if (parts.length > 1) CMD_FIRST.add(parts[0].toLowerCase()); });
    var alts = words.map(function (w) { return esc(w.normalize('NFC')).replace(/ /g, '\\s+'); }).join('|');
    var tail = out.charAt(0) === '\n' ? '[ \\t]*' : '';
    return [new RegExp('(?:' + alts + ')' + EDGE_R + tail, 'giu'), out];
  });
  function applyCommands(t) {
    for (var i = 0; i < COMMANDS.length; i++) t = replaceBounded(t, COMMANDS[i][0], notAfterWord, COMMANDS[i][1], true);
    return t;
  }

  /* ---------- the user's own corrections: one "heard = wanted" rule per line ---------- */
  var ruleSource = null, rules = [];
  function compileRules(source) {
    if (source === ruleSource) return rules;
    ruleSource = source;
    rules = [];
    var lines = String(source == null ? '' : source).split('\n');
    for (var n = 0; n < lines.length; n++) {
      var line = lines[n], i = line.indexOf('=');
      if (i < 1) continue;
      var from = line.slice(0, i).trim().normalize('NFC'), to = line.slice(i + 1).trim();
      if (!from) continue;
      // A rule that cannot be compiled should never break dictation. Words may be typed with any blanks between them.
      try { rules.push([new RegExp(esc(from).replace(/\s+/g, '\\s+') + EDGE_R, 'giu'), to]); } catch (e) { /* skip it */ }
    }
    return rules;
  }
  function applyReplacements(t, source) {
    var list = compileRules(source);
    for (var i = 0; i < list.length; i++) t = replaceBounded(t, list[i][0], notAfterWord, list[i][1], false);
    return t;
  }

  /* ---------- spacing ---------- */
  function tidy(t, dari) {
    t = t.replace(/[ \t]*\n[ \t]*/g, '\n').replace(/[ \t]{2,}/g, ' ');
    t = t.replace(/[ \t]+([,?!।;:]|\.(?!\p{Nd}))/gu, '$1');                 // no space before punctuation (.5 is a number)
    t = t.replace(/([,?!।;:])\1+/g, '$1');                                  // no doubled punctuation
    t = t.replace(/([,?!।;])(?=[^\s,.?!।;:\d০-৯"')\]])/g, '$1 ');           // one space after punctuation
    if (dari) t = t.replace(/([ঀ-৿])\.(?=\s|$)/g, '$1।');
    return t.replace(/^[ \t]+|[ \t]+$/g, '');
  }

  /* ---------- auto punctuation ---------- */
  // A phrase is a question if it holds a Bengali question word or starts with an English one.
  var QUESTION_BN = new RegExp(('(?:^|[^\\p{L}\\p{M}\\p{N}])(?:কি|কী|কেন|কেমন|কোথায়|কোথা|কখন|কবে|কীভাবে|কিভাবে|কিসের|কীসের|কে|কারা|কার|কাকে|কোন|কোনটা|কত|কতটা|কতক্ষণ|কতদিন|কয়টা|কয়জন|নাকি)' + EDGE_R).normalize('NFC'), 'u');
  var QUESTION_EN = /^(?:what|why|how|when|where|who|whom|whose|which|is|are|am|was|were|do|does|did|can|could|would|will|should|shall|have|has|may|might)\b/i;
  var CONJUNCTION = new RegExp('[ \\t]+(কিন্তু|তবে|কারণ|but)(?=\\s)'.normalize('NFC'), 'giu');
  var afterPlainWord = function (text, i) { var c = charBefore(text, i); return c !== '' && !/[\s,।.?!;:]/.test(c); };
  var commaAndWord = function (m) { return ', ' + m[1]; };

  function endMark(whole, bn, settings) {
    var question = (bn ? QUESTION_BN : QUESTION_EN).test(String(whole).normalize('NFC').trim());
    return question ? '?' : bn && settings.dari ? '।' : '.';
  }

  /* Brackets and quotation marks hold on to the words inside them: no space after an opening one, none before
     a closing one. Which of the two a straight one is shows in what stands next to it: it opens behind a blank or
     a bracket, and closes in front of a blank or a mark. Where that does not tell, as in  said,"…  and  "…," said
     or in front of an ending ("…"র), the number of them on the line does. (It would not do everywhere: the one in
     5'6" is none, and the start of the text may be out of sight.) Nor does the bracket of a :( open anything. */
  var unpaired = function (line) { return line.split('"').length % 2 === 0; };
  var opens = function (before) {
    return (/[(\[{“‘]$/.test(before) && !/(?:^|\s)[:;=]['-]?[(\[{]$/.test(before)) || /(?:^|[\s(\[{“‘])["']$/.test(before) ||
      (/[,:=—–-]"$/.test(before) && unpaired(before.split('\n').pop()));
  };
  var closes = function (before, after) {
    return /^["'](?=[\s.,;:!?।)\]}”’"'…—–-]|$)/.test(after) ||
      (/^"/.test(after) && unpaired(before.split('\n').pop()) && unpaired(after.split('\n')[0]));
  };

  /* Turns the recognizer's raw phrase into the text to insert after `before` (the text in front of the cursor).
     o.settings  the settings object (see DEFAULTS)
     o.lang      'bn' or 'en': the language the phrase was spoken in
     o.partial   true while the phrase is still being spoken (live typing): no closing punctuation is added
     o.whole     the full phrase when only its tail is being typed, so a question is still spotted
     o.after     the text behind the cursor, when the phrase goes into the middle of a text
     o.joined    true when the words before the cursor belong to the same phrase (live typing types it in pieces)
     o.note      optional object. note.auto is set to whether automatic punctuation closed the phrase, note.mark
                 to whether an automatic mark in front of the cursor has to make way: the result starts with a
                 spoken mark that is not there already, or with the dot of a number or a web address */
  function processPhrase(raw, before, o) {
    var S = o.settings, bn = o.lang === 'bn', auto = false;
    before = before || '';
    var t = String(raw).normalize('NFC').trim();
    if (!t) return '';
    if (S.commands) t = applyCommands(t);
    t = applyReplacements(t, S.replacements);
    if (S.autocorrect) t = tidy(t, bn && S.dari);
    if (S.digits === 'bn' && bn) t = t.replace(/\d/g, function (d) { return BN_DIGITS.charAt(+d); });
    else if (S.digits === 'en') t = t.replace(/[০-৯]/g, function (d) { return String(BN_DIGITS.indexOf(d)); });
    if (S.autoPunct) {
      t = replaceBounded(t, CONJUNCTION, afterPlainWord, commaAndWord, false);
      if (!o.partial && /[^\s.?!।,;:]$/.test(t)) { t += endMark(o.whole || raw, bn, S); auto = true; }
    }
    if (S.autocorrect && S.capitalize) {
      var ctx = before.replace(/[ \t]+$/, '');
      // A sentence starts with a capital, except a word that carries its capital further on (iPhone, eBay).
      if (ctx === '' || /[.?!।\n]$/.test(ctx)) t = t.replace(/^(\s*)([a-z])(?![a-z]*[A-Z])/, function (m, s, c) { return s + c.toUpperCase(); });
      t = t.replace(/([.?!।]\s+|\n)([a-z])(?![a-z]*[A-Z])/g, function (m, p, c) { return p + c.toUpperCase(); }).replace(/\bi\b/g, 'I');
    }
    // A mark spoken after a pause meets the mark the pause was given ("…যাব।" and then "দাঁড়ি"): once is enough.
    // (A mark stands by itself: the dot of .5 or .com belongs to the word, and the colon of a :) to the face.)
    // Within one phrase a repeated mark is only taken out where tidy() does it, which leaves "wait..." alone.
    var mark = /^[,.?!।;:](?=[\s,.?!।;:]|$)/.test(t), prev = before.replace(/[ \t]+$/, '').slice(-1);
    if (mark && t.charAt(0) === prev && (!o.joined || (S.autocorrect && prev !== '.'))) {
      t = t.slice(1);
      mark = false;
    }
    // ".com" after a pause: the full stop the pause was given is the dot of the address. (.5 is a word of its own.)
    var address = /\.$/.test(before) && /^\.\p{L}/u.test(t);
    if (address) t = t.slice(1);
    if (o.note) { o.note.auto = auto; o.note.mark = mark || /^\.[\p{L}\p{Nd}]/u.test(t); }
    if (!t) return '';   // nothing is left: the mark was there already, or a correction replaces the phrase with nothing
    if (before && !/\s$/.test(before) && !address && !/^(?:[\s,?!।;:)\]]|\.(?!\p{Nd}))/u.test(t) && !opens(before)) t = ' ' + t;
    if (/\s$/.test(before)) t = t.replace(/^[ \t]+/, '');
    // Into the middle of a text: keep the new words apart from the word that follows.
    if (S.autocorrect && o.after && !o.partial && /\S$/.test(t) && /^[^\s.,;:!?।)\]}”’]/.test(o.after) &&
        !closes(before, o.after)) t += ' ';
    return t;
  }

  return {
    DEFAULTS: DEFAULTS,
    CMD_FIRST: CMD_FIRST,
    COMMAND_WORDS: COMMAND_WORDS,
    processPhrase: processPhrase,
    endMark: endMark,
    replaceBounded: replaceBounded
  };
});
