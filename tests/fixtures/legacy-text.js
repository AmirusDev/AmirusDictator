/* The phrase clean-up exactly as it was written inside index.html before it moved to core/text.js.
   Kept only as a reference: tests/text.test.js runs thousands of generated phrases through both and fails on any
   difference that is not a listed, intentional fix. It uses lookbehind assertions, so it runs in Node only. */
'use strict';

module.exports = function makeLegacy(S) {
  const EDGE_L = '(?<![\\p{L}\\p{M}\\p{N}])', EDGE_R = '(?![\\p{L}\\p{M}\\p{N}])';
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const COMMANDS = [
    ['\n\n', ['নতুন প্যারাগ্রাফ', 'নতুন অনুচ্ছেদ', 'new paragraph']],
    ['\n',   ['নতুন লাইন', 'পরের লাইন', 'new line']],
    ['?',    ['প্রশ্নবোধক চিহ্ন', 'প্রশ্ন চিহ্ন', 'question mark']],
    ['!',    ['বিস্ময়বোধক চিহ্ন', 'বিস্ময়সূচক চিহ্ন', 'বিস্ময় চিহ্ন', 'আশ্চর্যবোধক চিহ্ন', 'exclamation mark', 'exclamation point']],
    [';',    ['সেমিকোলন', 'semicolon']],
    [':',    ['কোলন', 'colon']],
    ['।',    ['দাঁড়ি', 'দাড়ি']],
    ['.',    ['full stop']],
    [',',    ['কমা', 'comma']],
  ].map(([out, words]) => {
    const alts = words.map(w => esc(w.normalize('NFC')).replace(/ /g, '\\s+')).join('|');
    const tail = out.startsWith('\n') ? '[ \\t]*' : '';
    return [new RegExp('[ \\t]*' + EDGE_L + '(?:' + alts + ')' + EDGE_R + tail, 'giu'), out];
  });
  function applyCommands(t){ for (const [re, out] of COMMANDS) t = t.replace(re, out); return t; }

  let repCache = null;
  function replacements(){
    if (repCache) return repCache;
    repCache = [];
    for (const line of String(S.replacements).split('\n')) {
      const i = line.indexOf('='); if (i < 1) continue;
      const from = line.slice(0, i).trim().normalize('NFC'), to = line.slice(i + 1).trim();
      if (from) repCache.push([new RegExp(EDGE_L + esc(from).replace(/ /g, '\\s+') + EDGE_R, 'giu'), to]);
    }
    return repCache;
  }
  function applyReplacements(t){ for (const [re, to] of replacements()) t = t.replace(re, () => to); return t; }

  function tidy(t, bn){
    t = t.replace(/[ \t]*\n[ \t]*/g, '\n').replace(/[ \t]{2,}/g, ' ');
    t = t.replace(/[ \t]+([,.?!।;:])/g, '$1');
    t = t.replace(/([,?!।;:])\1+/g, '$1');
    t = t.replace(/([,?!।;])(?=[^\s,.?!।;:\d"')\]])/g, '$1 ');
    if (bn && S.dari) t = t.replace(/(?<=[ঀ-৿])\.(?=\s|$)/g, '।');
    return t.replace(/^[ \t]+|[ \t]+$/g, '');
  }
  const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
  const QUESTION_BN = new RegExp((EDGE_L + '(?:কি|কী|কেন|কেমন|কোথায়|কোথা|কখন|কবে|কীভাবে|কিভাবে|কিসের|কীসের|কে|কারা|কার|কাকে|কোন|কোনটা|কত|কতটা|কতক্ষণ|কতদিন|কয়টা|কয়জন|নাকি)' + EDGE_R).normalize('NFC'), 'u');
  const QUESTION_EN = /^(?:what|why|how|when|where|who|whom|whose|which|is|are|am|was|were|do|does|did|can|could|would|will|should|shall|have|has|may|might)\b/i;
  const COMMA_BEFORE = new RegExp('(?<=[^\\s,।.?!;:])[ \\t]+(কিন্তু|তবে|কারণ|but)(?=\\s)'.normalize('NFC'), 'giu');
  function endMark(whole, bn){
    const question = (bn ? QUESTION_BN : QUESTION_EN).test(whole.normalize('NFC').trim());
    return question ? '?' : bn && S.dari ? '।' : '.';
  }
  function processPhrase(raw, before, partial, whole){
    const bn = S.lang === 'bn';
    let t = raw.normalize('NFC').trim();
    if (!t) return '';
    if (S.commands) t = applyCommands(t);
    t = applyReplacements(t);
    if (S.autocorrect) t = tidy(t, bn);
    if (S.digits === 'bn' && bn) t = t.replace(/\d/g, d => BN_DIGITS[d]);
    else if (S.digits === 'en') t = t.replace(/[০-৯]/g, d => BN_DIGITS.indexOf(d));
    if (S.autoPunct) {
      t = t.replace(COMMA_BEFORE, ', $1');
      if (!partial && /[^\s.?!।,;:]$/.test(t)) t += endMark(whole || raw, bn);
    }
    if (S.autocorrect && S.capitalize) {
      const ctx = before.replace(/[ \t]+$/, '');
      if (ctx === '' || /[.?!।\n]$/.test(ctx)) t = t.replace(/^(\s*)([a-z])/, (m, s, c) => s + c.toUpperCase());
      t = t.replace(/([.?!।]\s+|\n)([a-z])/g, (m, p, c) => p + c.toUpperCase()).replace(/\bi\b/g, 'I');
    }
    if (before && !/\s$/.test(before) && !/^[\s,.?!।;:)\]]/.test(t)) t = ' ' + t;
    if (/\s$/.test(before)) t = t.replace(/^[ \t]+/, '');
    return t;
  }
  return {processPhrase, endMark};
};
