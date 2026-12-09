/* Amirus Dictator extension: the script inside the page being typed into.

   It is put into a tab only when the user starts dictation there. In every frame it watches which text box has
   the cursor and types the words it is given; in the top frame it also shows the small mic bar.
   It reads one thing from the page: the text right around the cursor, to get spacing and capitals right.
   The settings page loads this same file for its try-it box. Needs core/text.js and shared.js before it. */
(function () {
  'use strict';

  const KEY = '__amirusDictator';
  const earlier = window[KEY];
  if (earlier) {
    if (earlier.alive()) return;   // already here: dictation was started on this page before
    earlier.destroy();             // left behind by a copy of the extension that was updated or reloaded
  }

  const Ext = self.AmirusExt, Text = self.AmirusText;
  const TOP = window === window.top;
  const cleanup = [];
  const on = (target, type, fn, options) => {
    target.addEventListener(type, fn, options);
    cleanup.push(() => target.removeEventListener(type, fn, options));
  };
  const alive = () => { try { return !!chrome.runtime.id; } catch (err) { return false; } };
  function send(msg) {
    if (!alive()) { destroy(); return; }
    try { chrome.runtime.sendMessage(Object.assign({to: 'background'}, msg)).catch(() => {}); }
    catch (err) { destroy(); }
  }

  let settings = Ext.cleanSettings(null);
  let active = false;   // dictation is on in this tab
  let reported = '';
  let bar = null;

  /* ---------- which text box has the cursor ---------- */
  const TYPES = /^(?:text|search|url|email|tel)$/;   // never a password box; not numbers or dates either
  function deepActive() {
    let el = document.activeElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
    return el;
  }
  const isField = el => el.tagName === 'TEXTAREA' || el.tagName === 'INPUT';
  function editable(el) {
    if (!el || el.nodeType !== 1) return null;
    if (el.tagName === 'TEXTAREA') return el.readOnly || el.disabled ? null : el;
    if (el.tagName === 'INPUT') return TYPES.test(el.type) && !el.readOnly && !el.disabled ? el : null;
    if (el.isContentEditable) return el;
    if (document.designMode === 'on') return document.body;
    return null;
  }
  const target = () => editable(deepActive());

  /* Where on the page the user is typing: the text box, or the frame that holds it. */
  function spot() {
    const el = target();
    if (el) return el;
    const holder = document.activeElement;
    return holder && holder.tagName === 'IFRAME' ? holder : null;
  }
  function report(force) {
    if (!active) return;
    const el = target(), where = spot(), holder = !el && !!where;   // holder: the cursor is inside a frame
    const key = (el ? 'e' : holder ? 'h' : '-') + (document.hasFocus() ? 'f' : '-');
    if (bar) bar.place(where);
    if (!force && key === reported) return;
    reported = key;
    send({type: 'focus', editable: !!el, focused: document.hasFocus(), holder: holder});
  }
  on(document, 'focusin', () => report(false), true);
  // When focus only leaves the window, the text box keeps the cursor: look again once things have settled.
  on(document, 'focusout', () => setTimeout(() => report(false), 0), true);
  on(window, 'focus', () => report(false));
  on(window, 'blur', () => setTimeout(() => report(false), 0));   // also when the cursor goes into a frame
  on(window, 'resize', () => { if (bar) bar.place(spot()); });

  /* ---------- the text around the cursor ---------- */
  const CONTEXT = 300;
  // Marks that editors put in empty lines to hold the cursor come out (not the joiners Bengali spelling uses);
  // hard spaces become plain ones.
  const plain = s => s.replace(/[\u200B\u2060\uFEFF]/g, '').replace(/\u00A0/g, ' ');
  function fieldAround(el) {
    let start = null, end = null;
    try { start = el.selectionStart; end = el.selectionEnd; } catch (err) { /* this kind of input has no cursor position */ }
    const value = el.value || '';
    if (typeof start !== 'number' || typeof end !== 'number') return {before: plain(value.slice(-CONTEXT)), after: ''};
    return {before: plain(value.slice(Math.max(0, start - CONTEXT), start)), after: plain(value.slice(end, end + CONTEXT))};
  }
  const BLOCK = /^(?:ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|DD|DIV|DL|DT|FIGCAPTION|FIGURE|FOOTER|H[1-6]|HEADER|LI|MAIN|NAV|OL|P|PRE|SECTION|TABLE|TD|TH|TR|UL)$/;
  function isBlock(el) {
    if (BLOCK.test(el.tagName)) return true;
    const display = getComputedStyle(el).display;
    return !!display && display !== 'contents' && display.indexOf('inline') !== 0;
  }
  /* The text of a copied piece of the page, with a line break wherever the page shows one. */
  function gather(node, got) {
    for (let n = node.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) {
        if (!n.data) continue;
        if (got.broke) { got.text += '\n'; got.broke = false; }
        got.text += n.data;
      } else if (n.nodeType === 1) {
        if (n.tagName === 'BR') { got.text += '\n'; got.broke = false; }
        else if (BLOCK.test(n.tagName)) {
          if (got.text && !/\n$/.test(got.text)) got.text += '\n';
          got.broke = false;
          gather(n, got);
          got.broke = true;
        } else gather(n, got);
      }
    }
  }
  /* Rich text (Gmail, chat boxes, editors): what stands before and behind the cursor in its own paragraph. An
     empty "before" means the cursor is at the start of a line. */
  function richAround(host) {
    const sel = window.getSelection();
    const caret = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
    if (!caret || !host.contains(caret.startContainer)) return {before: plain(host.innerText || '').slice(-CONTEXT), after: ''};
    const paragraph = node => {
      let block = node.nodeType === 1 ? node : node.parentElement;
      while (block && block !== host && !isBlock(block)) block = block.parentElement;
      return block || host;
    };
    const read = range => {
      const got = {text: '', broke: false};
      gather(range.cloneContents(), got);
      return plain(got.text);
    };
    const front = document.createRange(), back = document.createRange();
    front.selectNodeContents(paragraph(caret.startContainer));
    front.setEnd(caret.startContainer, caret.startOffset);
    back.selectNodeContents(paragraph(caret.endContainer));
    back.setStart(caret.endContainer, caret.endOffset);
    return {before: read(front).slice(-CONTEXT), after: read(back).slice(0, CONTEXT)};
  }

  /* ---------- typing ---------- */
  const exec = (command, value) => {
    try { return document.execCommand(command, false, value); } catch (err) { return false; }
  };
  const inputEvent = text => new InputEvent('input', {bubbles: true, composed: true, inputType: 'insertText', data: text});

  function typeIntoField(el, text) {
    if (el.tagName === 'INPUT') text = text.replace(/[ \t]*\n+[ \t]*/g, ' ');   // a one-line box has no line breaks
    if (!text) return;
    // The editing command is what typing does: the page hears about it and Ctrl+Z can undo it.
    if (deepActive() === el && exec('insertText', text)) return;
    // Refused: change the value directly, through the browser's own setter so frameworks notice the change.
    let start = null, end = null;
    try { start = el.selectionStart; end = el.selectionEnd; } catch (err) { /* no cursor position */ }
    if (typeof start === 'number' && typeof end === 'number') el.setRangeText(text, start, end, 'end');
    else {
      const proto = el.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, el.value + text);
    }
    el.dispatchEvent(inputEvent(text));
  }
  function insertAtCursor(host, text) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return false;
    const range = sel.getRangeAt(0);
    range.deleteContents();
    const node = document.createTextNode(text);
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    host.dispatchEvent(inputEvent(text));
    return true;
  }
  /* ---------- typing into rich text ---------- */
  /* The editors of large sites (Facebook, X, Slack, ChatGPT…) keep a copy of the text of their own and follow the
     keyboard through events. Text that simply appears in the page they lose, undo or break on. So each piece is
     first announced the way a browser announces typing; an editor that takes it over says so (preventDefault)
     and writes the piece itself. Only what nobody took is typed by the browser. */
  function announce(host, inputType, data) {
    const init = {inputType: inputType, data: data, bubbles: true, cancelable: true, composed: true};
    const sel = window.getSelection();
    if (sel && sel.rangeCount) {
      const at = sel.getRangeAt(0);
      try {
        init.targetRanges = [new StaticRange({startContainer: at.startContainer, startOffset: at.startOffset, endContainer: at.endContainer, endOffset: at.endOffset})];
      } catch (err) { /* the announcement goes without the place */ }
    }
    return !host.dispatchEvent(new InputEvent('beforeinput', init));
  }
  /* The older announcement, the one React listens for (Draft.js, the editor of X). */
  function announceText(host, text) {
    let event;
    try {
      event = document.createEvent('TextEvent');
      event.initTextEvent('textInput', true, true, window, text);
    } catch (err) { return false; }   // this browser no longer has the event
    return !host.dispatchEvent(event);
  }
  /* Shift+Enter, and never Enter alone: in chat boxes Enter sends the message. For the same reason a line break
     is never announced as a new paragraph, which several editors treat as Enter. */
  function pressShiftEnter(host) {
    const init = {key: 'Enter', code: 'Enter', keyCode: 13, which: 13, shiftKey: true, bubbles: true, cancelable: true, composed: true, view: window};
    const taken = !host.dispatchEvent(new KeyboardEvent('keydown', init));
    host.dispatchEvent(new KeyboardEvent('keyup', init));
    return taken;
  }
  /* ProseMirror (ChatGPT, Claude, Jira, GitLab…) and Draft.js (X) take line breaks from the keyboard only. One
     typed by the browser they turn into spaces, or fall over it. Other editors are not sent keys: a key can mean
     more than the edit it makes. */
  const KEYS_ONLY = '.ProseMirror, .public-DraftEditor-content';
  /* CodeMirror (code and Markdown boxes) keeps every line in a block of its own and follows typing by reading the
     page. The browser's line break leaves a mark behind the cursor, which CodeMirror reads as one more empty
     line. A split of the block it reads as the one new line it is, and it makes no Enter key of it. */
  const LINE_BLOCKS = '.cm-content';
  function typeText(host, text) {
    if (!announce(host, 'insertText', text) && !announceText(host, text) && !exec('insertText', text)) insertAtCursor(host, text);
  }
  /* Says how the line break was made: 'editor' (it took the announcement), 'key' (it took Shift+Enter),
     'browser' (the browser typed it), or '' (not at all). */
  function typeLineBreak(host) {
    if (announce(host, 'insertLineBreak', null)) return 'editor';
    if (host.matches(KEYS_ONLY)) return pressShiftEnter(host) ? 'key' : '';
    if (host.matches(LINE_BLOCKS) && exec('insertParagraph')) return 'browser';
    if (!exec('insertLineBreak') && !exec('insertText', '\n')) insertAtCursor(host, '\n');
    return 'browser';
  }
  /* A turn of the page's own work: editors redraw between two keystrokes, and the next one has to find the cursor
     where the last one left it. (Not a timer: those are slowed down in windows that are covered.)
     false: the text box went away meanwhile, because a dialog closed or the page moved on. */
  const turn = () => new Promise(done => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => { channel.port1.close(); done(); };
    channel.port2.postMessage(0);
  });
  async function redrawn(host) {
    await turn();
    await turn();
    return target() === host;
  }
  async function typeIntoRich(host, text) {
    const sel = window.getSelection();
    if (sel && (!sel.rangeCount || !host.contains(sel.anchorNode))) {   // focused, but the cursor is elsewhere: go to the end
      sel.selectAllChildren(host);
      sel.collapseToEnd();
    }
    const pieces = text.split(/(\n)/).filter(Boolean);
    let settled = true;   // nothing typed so far is still being worked into the editor
    for (const piece of pieces) {
      if (!settled && !(await redrawn(host))) return;
      settled = false;
      if (piece !== '\n') { typeText(host, piece); continue; }
      const before = richAround(host).before;
      const how = typeLineBreak(host);
      // What the browser typed is in the page when the command returns: nothing to wait for. An editor that took
      // the piece over works it in a moment later.
      settled = how === 'browser';
      if (how === 'browser' || how === 'editor') continue;
      // ProseMirror takes every Enter key, also where it makes no line break of it (a title, a one-line box).
      if (how === 'key') {
        if (!(await redrawn(host))) return;
        settled = true;
        if (richAround(host).before !== before) continue;
      }
      if (before && !/\s$/.test(before)) { typeText(host, ' '); settled = false; }   // no line break here: a space keeps the words apart
    }
  }
  /* Types one finished phrase where the cursor is. ok: false means no text box has the cursor in this frame. */
  let typing = Promise.resolve();
  function insert(raw, lang) {
    const job = typing.then(async () => {
      const el = target();
      if (!el) return {ok: false};
      try {
        const field = isField(el);
        const around = field ? fieldAround(el) : richAround(el);
        const chunk = Text.processPhrase(raw, around.before, {settings: settings, lang: lang, after: around.after});
        if (chunk && field) typeIntoField(el, chunk);
        else if (chunk) await typeIntoRich(el, chunk);
        if (bar) bar.place(el);   // the text box may have grown or moved
      } catch (err) {
        console.warn('Amirus Dictator could not type here:', err);
      }
      return {ok: true};
    });
    typing = job.then(() => {}, () => {});   // one phrase after the other, whatever happens to one of them
    return job;
  }

  /* ---------- the mic bar (top frame only) ---------- */
  /* The page's own style sheets cannot reach in here, and "!important" on :host beats anything they say about
     the element itself. The element covers the window but lets every click through, except on the bar. */
  const CSS = `
:host { all: initial !important; position: fixed !important; inset: 0 !important; z-index: 2147483647 !important;
  display: block !important; pointer-events: none !important; }
.wrap { position: absolute; left: 0; right: 0; bottom: 22px; display: flex; justify-content: center; }
.wrap.top { top: 16px; bottom: auto; }
.bar { pointer-events: auto; box-sizing: border-box; display: flex; align-items: center; gap: 10px; min-height: 46px;
  min-width: 250px; max-width: min(620px, calc(100vw - 24px)); padding: 6px; border-radius: 23px;
  background: #0f1b18; color: #fff; box-shadow: 0 12px 32px rgba(0, 0, 0, .38), 0 0 0 1px rgba(255, 255, 255, .1);
  font: 500 14px/1.3 system-ui, "Segoe UI", "Nirmala UI", "Noto Sans Bengali", "Kohinoor Bangla", sans-serif;
  letter-spacing: normal; text-align: left; direction: ltr; cursor: default; user-select: none; -webkit-user-select: none;
  opacity: 0; transform: translateY(8px); transition: opacity .18s ease, transform .2s cubic-bezier(.23, 1, .32, 1); }
.bar.show { opacity: 1; transform: none; }
button { all: unset; box-sizing: border-box; flex: none; cursor: pointer; font: inherit; }
[hidden] { display: none !important; }
button:focus-visible { outline: 2px solid #5eead4; outline-offset: 2px; }
.lang { height: 34px; padding: 0 13px; border-radius: 17px; background: rgba(255, 255, 255, .13); font-weight: 600; line-height: 34px; white-space: nowrap; }
.lang:hover { background: rgba(255, 255, 255, .22); }
.dot { flex: none; width: 10px; height: 10px; border-radius: 50%; background: #ff6b5a; animation: pulse 1.5s ease-out infinite; }
.hearing .dot { animation-duration: .75s; }
[data-phase="starting"] .dot, [data-phase="error"] .dot, [data-phase="idle"] .dot { background: #f2b84b; animation: none; }
.text { flex: 1; min-width: 0; padding: 4px 0; }
.text.words { overflow: hidden; white-space: nowrap; }
.note { color: rgba(255, 255, 255, .74); }
.more { padding: 0 4px; color: #5eead4; font-weight: 600; text-decoration: underline; text-underline-offset: 2px; white-space: nowrap; }
[data-phase="error"] { padding-left: 16px; }
[data-phase="error"] .note { color: #fff; }
.stop, .close { position: relative; width: 34px; height: 34px; border-radius: 50%; }
.stop { background: #c4301c; }
.stop:hover { background: #dc3a24; }
.stop::before { content: ""; position: absolute; top: 11.5px; left: 11.5px; width: 11px; height: 11px; border-radius: 2.5px; background: #fff; }
.close { background: rgba(255, 255, 255, .13); }
.close:hover { background: rgba(255, 255, 255, .22); }
.close::before, .close::after { content: ""; position: absolute; top: 16px; left: 10px; width: 14px; height: 2px; border-radius: 1px;
  background: #fff; transform: rotate(45deg); }
.close::after { transform: rotate(-45deg); }
@keyframes pulse { 0% { box-shadow: 0 0 0 0 rgba(255, 107, 90, .65); } 100% { box-shadow: 0 0 0 9px rgba(255, 107, 90, 0); } }
@media (prefers-reduced-motion: reduce) { .bar { transition: none; } .dot { animation: none; } }
`;
  const SETTLE = 250;
  function makeBar() {
    const host = document.createElement('amirus-dictator-bar');
    const shadow = host.attachShadow({mode: 'closed'});
    // A constructed style sheet and DOM calls only: the page's own security rules cannot object to either.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    shadow.adoptedStyleSheets = [sheet];

    const make = (tag, className) => { const el = document.createElement(tag); el.className = className; return el; };
    const wrap = make('div', 'wrap');
    const root = make('div', 'bar');
    const lang = make('button', 'lang');
    const dot = make('span', 'dot');
    const text = make('span', 'text');
    const note = make('span', 'note');
    const heard = make('span', 'heard');
    const more = make('button', 'more');
    const stop = make('button', 'stop');
    lang.type = more.type = stop.type = 'button';
    lang.tabIndex = more.tabIndex = stop.tabIndex = -1;   // the page keeps the Tab order; the shortcuts do the same jobs
    more.textContent = 'Settings';
    note.setAttribute('role', 'status');
    heard.setAttribute('aria-hidden', 'true');
    text.append(note, heard);
    root.append(lang, dot, text, more, stop);
    wrap.append(root);
    shadow.append(wrap);

    let phase = 'starting', hasTarget = true, held = false, lostAt = 0, waiting = 0, words = '', problem = '', timer = 0;
    // Pressing the bar must not take the cursor out of the text box, and the page should not hear about it.
    ['mousedown', 'pointerdown'].forEach(type => root.addEventListener(type, e => { e.preventDefault(); e.stopPropagation(); }));
    ['click', 'mouseup', 'pointerup', 'dblclick'].forEach(type => root.addEventListener(type, e => e.stopPropagation()));
    lang.addEventListener('click', () => send({type: 'toggle-language'}));
    more.addEventListener('click', () => send({type: 'options'}));
    stop.addEventListener('click', () => { if (phase === 'error') hide(); else send({type: 'stop'}); });

    function draw() {
      root.dataset.phase = phase;
      const over = phase === 'error';   // dictation has stopped: the bar only says why, and can be closed
      lang.hidden = over;
      stop.className = over ? 'close' : 'stop';
      stop.title = over ? 'Close' : 'Stop dictation';
      stop.setAttribute('aria-label', stop.title);
      const other = settings.lang === 'bn' ? 'en' : 'bn';
      lang.textContent = Ext.langName(settings.lang);
      lang.title = 'Switch to ' + Ext.langName(other);
      lang.setAttribute('aria-label', 'Dictation language: ' + Ext.langName(settings.lang) + '. Switch to ' + Ext.langName(other));
      // Moving from one text box to the next leaves a moment with none: only say so once it lasts.
      const noBox = phase === 'live' && !hasTarget && Date.now() - lostAt >= SETTLE;
      const stuck = noBox && held;
      let message = 'Listening…';
      if (phase === 'error') message = problem;
      else if (phase === 'starting') message = 'Starting…';
      else if (stuck) message = 'This text box belongs to another site shown inside this page. To dictate into it, turn on “Allow on all websites”.';
      else if (noBox) message = waiting ? 'Click into a text box to place your words' : 'Click into a text box';
      const showWords = phase === 'live' && !noBox && !!words;
      if (note.textContent !== message) note.textContent = message;
      note.hidden = showWords;
      more.hidden = !stuck;
      heard.textContent = showWords ? words : '';
      text.classList.toggle('words', showWords);
      text.scrollLeft = showWords ? text.scrollWidth : 0;   // a long phrase shows its newest words
    }
    function show() {
      if (!host.isConnected) document.documentElement.append(host);   // beside <body>, out of the page's own layout
      place(spot());
      requestAnimationFrame(() => root.classList.add('show'));
    }
    function hide() {
      clearTimeout(timer);
      root.classList.remove('show');
      timer = setTimeout(() => host.remove(), 240);
    }
    /* Sits at the bottom of the window, or at the top when the text box itself is down there. */
    function place(el) {
      let up = false;
      if (el) {
        const r = el.getBoundingClientRect(), height = window.innerHeight;
        up = r.bottom > height - 84 && r.top < height && r.top > 80;
      }
      wrap.classList.toggle('top', up);
    }

    return {
      state(msg) {
        clearTimeout(timer);
        phase = msg.phase;
        if (hasTarget && !msg.target) { lostAt = Date.now(); setTimeout(draw, SETTLE + 10); }
        hasTarget = !!msg.target;
        held = !!msg.held;
        waiting = msg.waiting || 0;
        if (phase !== 'live') words = '';
        draw();
        show();
      },
      interim(value) { words = value || ''; draw(); },
      hearing(yes) { root.classList.toggle('hearing', !!yes); },
      error(message) {
        phase = 'error';
        problem = message;
        words = '';
        draw();
        show();
        clearTimeout(timer);
        timer = setTimeout(hide, 9000);
      },
      redraw: draw,
      place: place,
      close() { if (phase !== 'error') hide(); },
      remove() { clearTimeout(timer); host.remove(); }
    };
  }

  /* ---------- messages from the background worker ---------- */
  function onMessage(msg, sender, reply) {
    if (!msg || msg.to !== 'content' || sender.id !== chrome.runtime.id) return undefined;
    switch (msg.type) {
      case 'ping': reply({ok: true}); break;
      case 'where': reply({holder: !target() && !!spot()}); break;
      case 'final': insert(msg.text, msg.lang).then(reply, () => reply({ok: true})); return true;   // answers when typed
      case 'state': {
        const was = active;
        active = msg.phase !== 'idle';
        if (active) report(!was);   // say where the cursor is as dictation starts
        if (!TOP) break;
        if (active) { bar = bar || makeBar(); bar.state(msg); }
        else if (bar) bar.close();
        break;
      }
      case 'interim': if (bar) bar.interim(msg.text); break;
      case 'hearing': if (bar) bar.hearing(msg.on); break;
      case 'error':
        if (!TOP) break;
        bar = bar || makeBar();
        bar.error(msg.message);
        break;
    }
    return undefined;
  }
  chrome.runtime.onMessage.addListener(onMessage);
  cleanup.push(() => chrome.runtime.onMessage.removeListener(onMessage));

  function onStorage(changes, area) {
    if (area !== 'local' || !changes.settings) return;
    settings = Ext.cleanSettings(changes.settings.newValue);
    if (bar) bar.redraw();
  }
  chrome.storage.onChanged.addListener(onStorage);
  cleanup.push(() => chrome.storage.onChanged.removeListener(onStorage));
  Ext.getSettings().then(got => { settings = got; if (bar) bar.redraw(); }, () => {});

  function destroy() {
    active = false;
    cleanup.splice(0).forEach(undo => { try { undo(); } catch (err) { /* the extension is already gone */ } });
    if (bar) bar.remove();
    bar = null;
    if (window[KEY] && window[KEY].destroy === destroy) delete window[KEY];
  }
  window[KEY] = {alive: alive, destroy: destroy};
})();
