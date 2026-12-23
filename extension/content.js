/* Amirus Dictator extension: the script inside the page being typed into.

   It is put into a tab only when the user starts dictation there. In every frame it watches which text box has
   the cursor and types the words it is given; in the top frame it also shows the small mic bar.
   It reads one thing from the page: the text right around the cursor, to get spacing and capitals right.
   The settings page loads this same file for its try-it box. Needs core/text.js and shared.js before it. */
(function () {
  'use strict';

  const KEY = '__amirusDictator';
  if (window[KEY]) return;   // already here: dictation was started on this page before

  const Ext = self.AmirusExt, Text = self.AmirusText;
  const TOP = window === window.top;
  // A web page. A feed, a picture or a PDF that the browser shows by itself has no text boxes and cannot show the bar.
  const PAGE = /^(?:text\/html|application\/xhtml\+xml)$/.test(document.contentType);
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
  /* The parts a component keeps to itself (its shadow root), also where the page's own scripts may not look. */
  const inside = el => el.shadowRoot || (chrome.dom && chrome.dom.openOrClosedShadowRoot ? chrome.dom.openOrClosedShadowRoot(el) : null);
  function deepActive() {
    let el = document.activeElement;
    for (let root = el && inside(el); root && root.activeElement; root = inside(el)) el = root.activeElement;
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
  /* Is the cursor of the page in this frame? A frame keeps an "active element" of its own even when the cursor
     has never been in it, or has left it for another part of the page; and in a frame whose whole body can be
     edited (the classic kind of editor) that element is the body. So a frame counts only if it has the focus
     or, when the window as a whole has none, if every frame on the way up is the active element of its page.
     (A frame inside another site's page cannot look up: without the focus it does not count.) */
  function holdsCursor() {
    if (TOP || document.hasFocus()) return true;
    try {
      for (let w = window; w !== w.top; w = w.parent) {
        const frame = w.frameElement;
        if (!frame) return false;
        let el = frame.ownerDocument.activeElement;
        for (let root = el && el !== frame && inside(el); root && root.activeElement; root = el !== frame && inside(el)) el = root.activeElement;
        if (el !== frame) return false;
      }
      return true;
    } catch (err) { return false; }
  }
  const target = () => (holdsCursor() ? editable(deepActive()) : null);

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
  // The cursor can come into a text box without any of the above: inside one component (its focus events do not
  // reach the page), or when the thing that has the focus turns into a text box. So look again after a click
  // and after a key. Nothing about the click or the key itself is looked at.
  on(document, 'pointerup', () => setTimeout(() => report(false), 0), true);
  on(document, 'keyup', () => setTimeout(() => report(false), 0), true);
  on(window, 'resize', () => { if (bar) bar.place(spot()); });
  on(document, 'fullscreenchange', () => { if (bar) bar.place(spot()); });
  // A page that is left may be kept by the browser and shown again on Back, exactly as it was. It is put away the
  // way a page starts out, with dictation off: if dictation is on in the tab when the page comes back, the
  // background worker says so.
  on(window, 'pagehide', () => {
    active = false;
    reported = '';
    watch(false);
    if (bar) bar.remove();
    bar = null;
  });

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
    const at = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
    if (!at || !at.isContentEditable) return false;   // a part that cannot be edited (a name chip, a quote): keys do nothing there either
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
      if (how === 'browser') continue;
      // An editor can take the line break and make none of it (a title, a one-line box); ProseMirror takes every
      // Enter key. Look whether the cursor has really come to a new line.
      if (how === 'key' || how === 'editor') {
        if (!(await redrawn(host))) return;
        settled = true;
        if (richAround(host).before !== before) continue;
      }
      if (before && !/\s$/.test(before)) { typeText(host, ' '); settled = false; }   // no line break here: a space keeps the words apart
    }
  }
  /* ---------- keeping the cursor in view ---------- */
  /* Typing by hand makes the browser scroll the text box and the page to the cursor. The editing commands used
     here do not, so it is done for them: by no more than what is needed, and not at all where the cursor shows. */
  const scrolls = box => box.scrollHeight > box.clientHeight + 1 && /^(?:auto|scroll|overlay)$/.test(getComputedStyle(box).overflowY);
  const outer = node => node.parentElement || (node.parentNode && node.parentNode.host) || null;   // out of a component too
  /* How far to scroll so that the stretch top…bottom comes between from and to: as far as it fits, and never so
     far that its other end leaves. */
  const shift = (top, bottom, from, to) =>
    (bottom > to && top > from ? Math.min(bottom - to, top - from) : top < from && bottom < to ? -Math.min(from - top, to - bottom) : 0);
  /* The stretch of the window that holds the cursor's line: {top, bottom}, or null when that cannot be told. */
  function cursorBox(el) {
    if (isField(el)) {
      let end = null;
      try { end = el.selectionEnd; } catch (err) { /* this kind of input has no cursor position */ }
      // A text box does not say where its cursor is on the screen. With nothing behind it, it is on the last line.
      if (typeof end === 'number' && el.value.slice(end).trim()) return null;
      el.scrollTop = el.scrollHeight;
      if (el.tagName === 'INPUT') el.scrollLeft = getComputedStyle(el).direction === 'rtl' ? -el.scrollWidth : el.scrollWidth;
      const r = el.getBoundingClientRect();
      if (el.tagName === 'INPUT' || el.scrollHeight > el.clientHeight + 1) return {top: Math.max(r.top, r.bottom - 40), bottom: r.bottom};
      // A box with room to spare: the last line is somewhere below the lines that were ended by hand (a long
      // line is folded into several, and the box does not say into how many).
      const style = getComputedStyle(el), line = parseFloat(style.lineHeight) || 1.2 * parseFloat(style.fontSize) || 20;
      const lines = (el.value.match(/\n/g) || []).length;
      return {top: Math.min(r.top + el.clientTop + (parseFloat(style.paddingTop) || 0) + lines * line, r.bottom - 40), bottom: r.bottom};
    }
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0).cloneRange();
    range.collapse(false);
    const rects = range.getClientRects();
    if (rects.length) return rects[rects.length - 1];
    // On an empty line the cursor has no box of its own: go by what stands before it.
    const node = range.startContainer;
    if (node.nodeType !== 1) return node.parentElement ? node.parentElement.getBoundingClientRect() : null;
    const near = node.childNodes[range.startOffset - 1];
    if (!near) return node.getBoundingClientRect();
    const r = document.createRange();
    r.selectNode(near);
    const box = r.getBoundingClientRect();
    return near.nodeName === 'BR' ? {top: box.bottom, bottom: box.bottom + (box.height || 20)} : box;
  }
  function reveal(el) {
    const cursor = cursorBox(el);
    if (!cursor) return;
    let top = cursor.top, bottom = cursor.bottom;
    const low = !!bar && !bar.above();   // the bar sits below the text and covers the bottom of the window
    const floor = window.innerHeight - (low ? 84 : 0);
    let box = isField(el) ? outer(el) : window.getSelection().getRangeAt(0).startContainer;
    if (box && box.nodeType !== 1) box = outer(box);
    // Every part of the page around the cursor that scrolls by itself, from the inside out…
    for (; box && box !== document.documentElement && box !== document.scrollingElement; box = outer(box)) {
      if (!scrolls(box)) continue;
      const from = box.getBoundingClientRect().top + box.clientTop;
      const by = shift(top - 4, bottom + 4, from, Math.min(from + box.clientHeight, Math.max(floor, from + 40)));
      if (!by) continue;
      const before = box.scrollTop;
      box.scrollTo({top: before + by, behavior: 'instant'});
      top -= box.scrollTop - before;
      bottom -= box.scrollTop - before;
    }
    // …and then the window.
    const by = shift(top - 24, bottom + (low ? 84 : 24), 0, window.innerHeight);
    if (by) window.scrollBy({top: by, behavior: 'instant'});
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
        if (chunk && target() === el) {
          reveal(el);
          // Scrolling the page can bring the bar down from the top of the window, onto the new line: then the
          // page makes room for it there.
          if (bar) { bar.place(el); reveal(el); }
        }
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
    let wanted = false;   // the bar is meant to be in the page
    // Pressing the bar must not take the cursor out of the text box, and the page's own click handlers are not
    // to act on it. (One that listens on the way down still sees a press on the bar's element.)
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
    /* The element the bar lives in: beside <body>, out of the page's own layout. But a dialog that covers the
       page, or a part of it shown full screen, is drawn above everything else and (the dialog) leaves the rest
       dead to the mouse: then the bar goes inside it. */
    const HOLDS = /^(?:DIALOG|DIV|SECTION|ARTICLE|MAIN|FORM|ASIDE|BODY)$/;   // (a full-screen video shows no children)
    function home(el) {
      const full = document.fullscreenElement;
      for (let n = el; n; n = n.parentNode || n.host) {
        if (n.nodeType === 1 && (n === full || (n.tagName === 'DIALOG' && n.matches(':modal')))) return n;
      }
      return full && HOLDS.test(full.tagName) ? full : document.documentElement;
    }
    function show() {
      wanted = true;
      place(spot());
      requestAnimationFrame(() => root.classList.add('show'));
    }
    function hide() {
      wanted = false;
      clearTimeout(timer);
      root.classList.remove('show');
      timer = setTimeout(() => host.remove(), 240);
    }
    /* Would the middle of the bar, at this height of the window, lie on a text box of the page? */
    function onTextBox(y) {
      const x = window.innerWidth / 2;
      let under = document.elementsFromPoint(x, y).find(node => node !== host);
      for (let root = under && inside(under); root; root = inside(under)) {   // into components
        const deeper = root.elementFromPoint(x, y);
        if (!deeper || deeper === under) break;
        under = deeper;
      }
      return !!editable(under);
    }
    /* Sits at the bottom of the window, or at the top when the text box itself is down there. While no text box
       has the cursor, it keeps off one that it would cover: that may be the very box the user is about to click
       into (the message box of a chat page). */
    function place(el) {
      const parent = home(el);
      if (wanted && parent && host.parentNode !== parent) parent.append(host);
      let up = false;
      if (el) {
        const r = el.getBoundingClientRect(), height = window.innerHeight;
        up = r.bottom > height - 84 && r.top < height && r.top > 80;
      } else up = onTextBox(window.innerHeight - 45) && !onTextBox(39);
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
      above: () => wrap.classList.contains('top'),
      close() { if (phase !== 'error') hide(); },
      remove() { wanted = false; clearTimeout(timer); host.remove(); }
    };
  }

  /* ---------- messages from the background worker ---------- */
  function onMessage(msg, sender, reply) {
    if (!msg || msg.to !== 'content' || sender.id !== chrome.runtime.id) return undefined;
    switch (msg.type) {
      case 'ping': reply({ok: PAGE, active: active}); break;
      case 'where': reply({holder: !target() && !!spot()}); break;
      case 'final': insert(msg.text, msg.lang).then(reply, () => reply({ok: true})); return true;   // answers when typed
      case 'state': {
        const was = active;
        active = msg.phase !== 'idle';
        watch(active);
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

  /* While dictation is on here, look once a second whether the extension is still there. One that is updated,
     reloaded or switched off leaves this copy behind without a word, with its bar saying "Listening…"; the copy
     that comes with the new one lives apart from it and never sees it. The same look puts the bar back where a
     page has taken it out. */
  let watching = 0;
  function watch(yes) {
    if (!yes) { clearInterval(watching); watching = 0; return; }
    if (!watching) watching = setInterval(() => {
      if (!alive()) destroy();
      else if (bar) bar.place(spot());
    }, 1000);
  }
  function destroy() {
    active = false;
    watch(false);
    cleanup.splice(0).forEach(undo => { try { undo(); } catch (err) { /* the extension is already gone */ } });
    if (bar) bar.remove();
    bar = null;
    delete window[KEY];
  }
  window[KEY] = true;
})();
