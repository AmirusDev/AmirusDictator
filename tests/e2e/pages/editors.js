/* Small stand-ins for the ways the editors of large sites follow typing. Each keeps what the real engine keeps:
   its own copy of the text (window.editors.<id>.text). It also notes what it would have sent as a chat box
   (sent), which Enter keys it was given (keys), and how often the page was changed behind its back (broken).
   tests/editors/ runs the same checks against the real engines. */
(function () {
  'use strict';
  const editors = window.editors = {};

  /* The text as these editors put it on the page: a <br> for every line break, and one more to keep a last,
     empty line open. The cursor goes to the end. */
  function show(el, text) {
    el.textContent = '';
    text.split('\n').forEach((line, i) => {
      if (i) el.appendChild(document.createElement('br'));
      if (line) el.appendChild(document.createTextNode(line));
    });
    const end = el.childNodes.length;
    if (text.endsWith('\n')) el.appendChild(document.createElement('br')).className = 'hold';
    if (document.activeElement === el) window.getSelection().collapse(el, end);
  }
  /* The page read back the way ProseMirror reads it. A line break that the browser typed as a character becomes
     a space; null means a paragraph was split, which ProseMirror passes to its Enter key. */
  function read(el) {
    let text = '';
    for (const node of el.childNodes) {
      if (node.nodeType === 3) text += node.data.replace(/\n/g, ' ');
      else if (node.nodeName !== 'BR') return null;
      else if (node.className !== 'hold') text += '\n';
    }
    return text;
  }

  function editor(id, rules) {
    const el = document.getElementById(id);
    const me = editors[id] = { text: '', sent: [], keys: [], broken: 0 };
    let queued = false;
    const draw = () => {
      queued = false;
      show(el, me.text);
      watcher.takeRecords();   // its own changes are not news
    };
    me.change = text => {
      me.text = text;
      if (!queued) { queued = true; Promise.resolve().then(draw); }   // like React and Lexical: a moment later
    };
    const watcher = new MutationObserver(() => rules.pageChanged(me, el, draw));
    watcher.observe(el, { childList: true, characterData: true, subtree: true });
    el.addEventListener('keydown', e => {
      if (e.key !== 'Enter') return;
      me.keys.push(e.shiftKey ? 'Shift+Enter' : 'Enter');
      if (!e.shiftKey) { e.preventDefault(); me.sent.push(me.text); } else if (rules.shiftEnter) rules.shiftEnter(me, e);
    });
    if (rules.beforeInput) el.addEventListener('beforeinput', e => rules.beforeInput(me, e));
    if (rules.textInput) el.addEventListener('textInput', e => rules.textInput(me, e));
  }

  /* Lexical, Slate, CKEditor: every edit is taken over before it happens, and whatever else appears in the page
     is thrown out again. A new paragraph is what Enter makes, so in a chat box it sends. */
  editor('model', {
    beforeInput(me, e) {
      e.preventDefault();
      if (e.inputType === 'insertText') me.change(me.text + e.data);
      else if (e.inputType === 'insertLineBreak') me.change(me.text + '\n');
      else if (e.inputType === 'insertParagraph') me.sent.push(me.text);
    },
    pageChanged(me, el, draw) { me.broken++; draw(); },
  });

  /* ProseMirror: text is read from the page, line breaks come from Shift+Enter only, and every Enter key is
     taken whether or not anything comes of it. */
  const fromPage = (me, el) => {
    const text = read(el);
    if (text === null) me.sent.push(me.text); else me.change(text);
  };
  editor('keys', { shiftEnter(me, e) { e.preventDefault(); me.change(me.text + '\n'); }, pageChanged: fromPage });
  editor('title', { shiftEnter(me, e) { e.preventDefault(); }, pageChanged: fromPage });   // a title has one line

  /* Draft.js: text arrives through React's "before input", line breaks through the Enter key. The page is
     React's: anything else that changes it breaks the editor. */
  editor('react', {
    textInput(me, e) { e.preventDefault(); me.change(me.text + e.data); },
    shiftEnter(me, e) { e.preventDefault(); me.change(me.text + '\n'); },
    pageChanged(me) { me.broken++; },
  });

  /* A chat box with no editor behind it: the browser does the typing, and Enter sends. */
  const chat = document.getElementById('chat');
  editors.chat = { sent: [], keys: [] };
  chat.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    editors.chat.keys.push(e.shiftKey ? 'Shift+Enter' : 'Enter');
    if (!e.shiftKey) { e.preventDefault(); editors.chat.sent.push(chat.innerText); }
  });

  /* CodeMirror: every line is a block of its own and the text is read from the page, where a line break typed as
     a character counts too: also the one the browser leaves behind the cursor to keep a last line open. Enter and
     Shift+Enter are its own keys. */
  const lines = document.getElementById('lines');
  editors.lines = { sent: [], keys: [], get text() { return Array.from(lines.children, line => line.textContent).join('\n'); } };
  lines.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    editors.lines.keys.push(e.shiftKey ? 'Shift+Enter' : 'Enter');
    e.preventDefault();
    if (!e.shiftKey) editors.lines.sent.push(editors.lines.text);
  });

  /* Writes down everything a text box is told while it is typed into. */
  const recorder = document.getElementById('recorder');
  window.heard = [];
  for (const type of ['keydown', 'keyup', 'beforeinput', 'textInput', 'input']) {
    recorder.addEventListener(type, e => {
      const note = [type];
      if (e.inputType) note.push(e.inputType);
      if (typeof e.data === 'string') note.push(JSON.stringify(e.data));
      if (type === 'beforeinput') note.push(e.cancelable && e.getTargetRanges().length === 1 ? 'can be taken over' : 'cannot be taken over');
      if (type === 'input') note.push(e.isTrusted ? 'by the browser' : 'made up');
      if (type === 'keydown' || type === 'keyup') note.push(e.shiftKey ? 'Shift+' + e.key : e.key);
      window.heard.push(note.join(' '));
    });
  }
})();
