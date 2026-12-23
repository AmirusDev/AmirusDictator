/* Amirus Dictator web app: the page around the shared core.
   core/speech.js runs the recognizer, core/text.js cleans up each phrase, core/live.js decides what the Windows
   helper types. This file is the part you see: the text, the mic, settings, and the small mic windows. */
(function () {
  'use strict';

  const VERSION = '2.0.0';
  /* Put the Chrome Web Store address here once the extension is published; Settings then links to the store
     instead of offering the zip. */
  const EXTENSION_STORE_URL = '';
  /* The Windows helper (helper/Program.cs) listens here, on this computer only. */
  const HELPER = 'http://127.0.0.1:48219';

  const root = document.documentElement;
  const $ = id => document.getElementById(id);
  const noop = () => {};
  const els = {
    text: $('text'), interim: $('interim'), status: $('status'), count: $('count'), mic: $('mic'), empty: $('empty'),
    notice: $('notice'), noticeText: $('noticeText'), toast: $('toast'), toastText: $('toastText'), toastAction: $('toastAction'),
    undo: $('undo'), settings: $('settings'), lang: $('lang')
  };

  /* ---------- where are we running ---------- */
  const ua = navigator.userAgent;
  const isAndroid = /Android/i.test(ua);
  const isWindows = /Windows/i.test(ua);
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isSafari = /Safari\//.test(ua) && !/Chrome\/|Chromium\/|Edg\/|OPR\/|Android/.test(ua);
  const isEdge = /Edg\//.test(ua);
  // Every browser on iPhone and iPad, and Safari on a Mac, gets its speech recognition from Apple, not Google.
  const appleSpeech = isIOS || isSafari;
  const standalone = navigator.standalone === true || !!(window.matchMedia && matchMedia('(display-mode: standalone)').matches);
  // On iPhone and iPad, Apple lets Safari itself recognize speech and, as a rule, nothing else: not another
  // browser, not the browser built into another app (it does not call itself Safari), not a web app opened from
  // the Home Screen. There the recognizer either refuses or starts and stays silent for ever.
  const iosOtherBrowser = isIOS && !standalone && (/CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|GSA\/|DuckDuckGo|Brave/.test(ua) || !/Safari\//.test(ua));
  const iosHomeScreen = isIOS && standalone;
  const MINI = root.classList.contains('mini');   // the small mic window the Windows helper opens (?mini=1, see boot.js)

  /* ---------- settings ---------- */
  const DEF = {lang: 'bn', bnLocale: 'bn-BD', enLocale: 'en-US', autocorrect: true, capitalize: true, dari: true,
    commands: true, autoPunct: true, digits: 'keep', keepListening: true, autoCopy: false, wake: true,
    theme: 'system', fontSize: 20, replacements: '', typeOut: false, liveType: true};
  const CHOICES = {lang: ['bn', 'en'], bnLocale: ['bn-BD', 'bn-IN'], enLocale: ['en-US', 'en-GB', 'en-IN'],
    digits: ['keep', 'bn', 'en'], theme: ['system', 'light', 'dark']};
  const store = {
    raw(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  };
  /* Saved settings can be old, hand-edited or from a newer version: keep only values this version understands. */
  function cleanSettings(raw) {
    const out = Object.assign({}, DEF);
    if (raw && typeof raw === 'object') Object.keys(DEF).forEach(k => {
      const v = raw[k];
      if (typeof v !== typeof DEF[k] || (CHOICES[k] && CHOICES[k].indexOf(v) < 0)) return;
      out[k] = v;
    });
    out.fontSize = Math.min(32, Math.max(16, Math.round(out.fontSize) || DEF.fontSize));
    return out;
  }
  let S = cleanSettings(store.get('ad.settings', null));
  let syncedSettings = store.raw('ad.settings');   // the saved settings as this tab last read or wrote them
  const saveSettings = () => { if (store.set('ad.settings', S)) syncedSettings = store.raw('ad.settings'); };

  /* ---------- state ---------- */
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let live = false;       // listening, as last reported by the speech engine
  let fdoc = null;        // document holding the compact mic: the floating window's, or this one in mini mode
  let pip = null;         // the always-on-top floating window, when open
  let es = null, helperUp = false, helperTimer = 0;
  let wakeLock = null;
  let caret = null;       // where the next phrase goes while the text box is not focused, see currentSelection()

  const locale = () => S.lang === 'bn' ? S.bnLocale : S.enLocale;
  const langName = l => l === 'bn' ? 'বাংলা' : 'English';

  /* ---------- look ---------- */
  const darkMq = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;
  function applyLook() {
    const theme = S.theme === 'dark' || (S.theme === 'system' && darkMq && darkMq.matches) ? 'dark' : 'light';
    root.setAttribute('data-theme', theme);
    root.style.setProperty('--fs', S.fontSize + 'px');
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0b100f' : '#f1f4f3');
    if (pip) pip.document.documentElement.setAttribute('data-theme', theme);
  }
  if (darkMq) {
    if (darkMq.addEventListener) darkMq.addEventListener('change', applyLook);
    else if (darkMq.addListener) darkMq.addListener(applyLook);
  }

  function syncSettingsUI() {
    document.querySelectorAll('[data-key]').forEach(el => {
      const k = el.dataset.key;
      if (el.type === 'checkbox') el.checked = !!S[k];
      else if (el.type === 'radio') el.checked = el.value === S[k];
      else if (el.value !== String(S[k])) el.value = S[k];
      if (el.dataset.needs) {
        el.disabled = !S[el.dataset.needs];
        const row = el.closest('.row');
        if (row) row.classList.toggle('off', el.disabled);
      }
    });
    // Each segmented control slides its thumb to the checked option.
    document.querySelectorAll('.seg').forEach(seg => {
      const radios = Array.prototype.slice.call(seg.querySelectorAll('input'));
      seg.dataset.index = Math.max(0, radios.findIndex(r => r.checked));
    });
    $('sizeValue').textContent = S.fontSize;
    els.text.lang = S.lang;
    els.interim.lang = S.lang;
  }

  function onSettingInput(e) {
    const el = e.target, k = el && el.dataset && el.dataset.key;
    if (!k) return;
    const v = el.type === 'checkbox' ? el.checked : el.type === 'range' ? +el.value : el.value;
    if (S[k] === v) return;
    if (k === 'lang') { setLang(v, false); return; }
    S[k] = v;
    S = cleanSettings(S);
    saveSettings();
    applyLook();
    syncSettingsUI();
    if (k === 'typeOut') helperConnect();
    if (k === 'bnLocale' || k === 'enLocale' || k === 'keepListening') dictation.relaunch();
    if (k === 'wake') holdScreen(live);
  }
  document.addEventListener('input', onSettingInput);
  document.addEventListener('change', onSettingInput);

  function openSettings() {
    syncSettingsUI();
    if (els.settings.showModal) els.settings.showModal();
    else { els.settings.classList.add('fallback'); els.settings.setAttribute('open', ''); }
  }
  function closeSettings() {
    if (els.settings.close) els.settings.close();
    else els.settings.removeAttribute('open');
  }
  $('openSettings').onclick = openSettings;
  $('closeSettings').onclick = closeSettings;
  // A click on the backdrop closes the panel. A drag that began inside it (selecting text in a box) and ends out
  // there is reported as a click on the panel too: it only counts when the press began on the backdrop as well.
  let pressedOn = null;
  els.settings.addEventListener('pointerdown', e => { pressedOn = e.target; });
  els.settings.addEventListener('click', e => {
    if (e.target === els.settings && pressedOn === els.settings) closeSettings();
    pressedOn = null;
  });

  /* ---------- the text ---------- */
  const undoStack = [];
  let saveTimer = 0, saveWarned = false;
  let synced = '';        // the text as this tab last read it from the browser's storage, or wrote it there
  let autoMark = null;    // {at, value}: where automatic punctuation closed the last phrase, and the text right after
  let adopted = null;     // the text last taken over from another tab
  function pushUndo() {
    undoStack.push({value: els.text.value, mark: autoMark});
    if (undoStack.length > 60) undoStack.shift();
    els.undo.disabled = false;
  }
  /* The saved text, as the text box would hold it (it keeps every line break as "\n"). */
  function savedText(fallback) {
    const value = store.get('ad.text', fallback);
    return typeof value === 'string' ? value.replace(/\r\n?/g, '\n') : fallback;
  }
  function saveNow() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    // Only this tab's own changes are written. A tab that has made none must never put its copy over what
    // another tab has saved in the meantime: it looks whether it is behind instead (it is when it held a change
    // of its own as the other tab saved, and that change was then taken back).
    if (MINI) return;
    if (els.text.value === synced) { followText(); return; }
    if (store.set('ad.text', els.text.value)) { synced = els.text.value; return; }
    if (saveWarned || !els.text.value) return;
    saveWarned = true;
    notice('This browser is not saving your text (its storage is full or switched off). Copy anything you want to keep before you close the page.');
  }
  function changed() {
    if (!saveTimer) saveTimer = setTimeout(saveNow, 400);   // typing must never wait for storage
    const value = els.text.value, v = value.trim(), w = v ? v.split(/\s+/).length : 0;
    els.count.textContent = w + (w === 1 ? ' word' : ' words') + ' · ' + value.length + (value.length === 1 ? ' char' : ' chars');
    els.empty.hidden = value !== '';
  }
  /* Where the next phrase goes. A focused text box knows its own cursor. An unfocused one is asked too, except
     after this page has changed the text itself on Safari: there, setting the cursor of an unfocused box would
     pull the focus (and the keyboard) into it, so the position is remembered here instead. */
  function currentSelection() {
    const ta = els.text, n = ta.value.length;
    if (caret && document.activeElement !== ta) return {a: Math.min(caret.a, n), b: Math.min(caret.b, n)};
    const a = typeof ta.selectionStart === 'number' ? ta.selectionStart : n;
    const b = typeof ta.selectionEnd === 'number' ? Math.max(a, ta.selectionEnd) : a;
    return {a: a, b: b};
  }
  function setText(value, pos) {
    const ta = els.text, focused = document.activeElement === ta;
    ta.value = value;
    if (focused || !appleSpeech) {
      caret = null;
      try { ta.setSelectionRange(pos, pos); } catch (e) { /* not selectable right now */ }
    } else caret = {a: pos, b: pos};
    changed();
  }
  els.text.addEventListener('focus', () => { caret = null; });
  els.text.addEventListener('input', changed);
  /* Takes over the text another tab has saved. Not while this tab holds changes of its own that are not saved
     yet: those are written within a moment, and then the other tabs follow this one. */
  function followText() {
    if (MINI) return;
    const value = savedText(synced);
    if (value === synced || els.text.value !== synced) return;
    synced = value;
    // Undo can bring back what this tab itself held. The other tab saves as it is typed in: its text from a
    // moment ago is not worth one of the undo steps each time.
    if (els.text.value && els.text.value !== adopted) pushUndo();
    adopted = value;
    setText(value, value.length);
  }

  function insertFinal(raw, lang, id) {
    if (canTypeOut()) typer.final(raw, lang, id); else typer.reset(id);
    if (MINI) return;   // the mic window only types into other apps; it keeps no text of its own
    const ta = els.text, sel = currentSelection(), note = {};
    let before = ta.value.slice(0, sel.a);
    const after = ta.value.slice(sel.b);
    const process = () => AmirusText.processPhrase(raw, before, {settings: S, lang: lang, after: after, note: note});
    let chunk = process();
    if (!chunk) return;
    // "…যাব" (a pause, so the phrase is closed with ।) and then "কমা": the spoken mark takes the place of the
    // automatic one, as long as nothing else has happened to the text since.
    if (autoMark && autoMark.value === ta.value && sel.a === sel.b && note.mark &&
        before.replace(/[ \t]+$/, '').length === autoMark.at + 1) {
      before = before.slice(0, autoMark.at);
      chunk = process();   // (again: how it is spaced depends on what is in front of it)
    }
    pushUndo();
    setText(before + chunk + after, before.length + chunk.length);
    autoMark = note.auto ? {at: before.length + chunk.replace(/[ \t]+$/, '').length - 1, value: ta.value} : null;
    if (!after.trim()) ta.scrollTop = ta.scrollHeight;
    if (S.autoCopy && navigator.clipboard) navigator.clipboard.writeText(ta.value).catch(noop);
  }

  let toastTimer = 0;
  function hideToast() { els.toast.classList.remove('show'); }
  /* action: {label, run} adds a button to the message, e.g. Undo. */
  function toast(msg, action) {
    els.toastText.textContent = msg;
    els.toastAction.hidden = !action;
    if (action) {
      els.toastAction.textContent = action.label;
      els.toastAction.onclick = () => { hideToast(); action.run(); };
    }
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, action ? 6000 : 1800);
  }
  function notice(msg) {
    els.noticeText.textContent = msg || '';
    els.notice.hidden = !msg;
    render();
  }
  $('noticeClose').onclick = () => notice('');
  function showInterim(text) {
    els.interim.textContent = text;
    paintStrip();
  }
  /* The two-line strip of the small mic windows shows the words being heard. While there are none it carries the
     notice, if there is one: from its first words, which say what happened (the words being heard show their
     last), and with the whole message as a tooltip. */
  function paintStrip() {
    if (!fdoc) return;
    const fi = fdoc.getElementById('fi'), heard = els.interim.textContent;
    const msg = heard || els.notice.hidden ? '' : els.noticeText.textContent;
    fi.classList.toggle('note', !!msg);
    fi.textContent = msg || heard;
    fi.title = msg;
  }

  function undo() {
    if (!undoStack.length) return;
    const last = undoStack.pop();
    els.undo.disabled = !undoStack.length;
    setText(last.value, last.value.length);
    autoMark = last.mark;   // a mark that a pause had added is that again
  }
  els.undo.onclick = undo;
  $('clear').onclick = () => {
    if (!els.text.value) return;
    pushUndo();
    setText('', 0);
    toast('Cleared', {label: 'Undo', run: undo});
  };
  $('copy').onclick = () => {
    const text = els.text.value;
    if (!text) { toast('Nothing to copy'); return; }
    const oldWay = () => {
      const ta = els.text, was = document.activeElement, focused = was === ta, sel = currentSelection();
      let ok = false;
      ta.select();
      try { ok = document.execCommand('copy'); } catch (e) { /* not allowed */ }
      // Put the cursor back where it was (a selection left behind would be replaced by the next phrase), and
      // the focus too: on the Copy button for someone who pressed it from the keyboard.
      try { ta.setSelectionRange(sel.a, sel.b); } catch (e) { /* not selectable right now */ }
      if (!focused) { ta.blur(); if (was && was.focus) was.focus(); }
      toast(ok ? 'Copied' : 'Could not copy. Select the text and copy it yourself.');
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => toast('Copied'), oldWay);
    else oldWay();
  };
  // Phones share (to WhatsApp, Notes, Mail…); computers save a text file.
  const canShare = !!navigator.share && (isAndroid || isIOS);
  $('shareLabel').textContent = canShare ? 'Share' : 'Save';
  $('shareIcon').firstElementChild.setAttribute('href', canShare ? '#i-share' : '#i-save');
  $('share').onclick = () => {
    const text = els.text.value;
    if (!text) { toast('Nothing to ' + (canShare ? 'share' : 'save')); return; }
    if (canShare) {
      navigator.share({text: text}).catch(err => { if (!err || err.name !== 'AbortError') toast('Could not share'); });
      return;
    }
    const d = new Date(), two = n => (n < 10 ? '0' : '') + n;
    const stamp = d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + '-' + two(d.getHours()) + '-' + two(d.getMinutes());
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], {type: 'text/plain;charset=utf-8'}));
    a.download = 'dictation-' + stamp + '.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('Saved as ' + a.download);
  };

  /* ---------- listening ---------- */
  /* Plain words for each way dictation can stop, with the fix that fits this device. */
  function explain(code) {
    const chrome = 'Google Chrome';
    const here = location.host + location.pathname.replace(/index\.html$/, '');
    const fromHomeScreen = 'Voice typing could not start from the Home Screen icon. On iPhone and iPad it usually works in Safari only: open ' + here +
      ' in Safari. For an icon that opens Safari, remove this one and add it again (switch off “Open as Web App” if you see that option).';
    switch (code) {
      case 'unsupported':
        if (iosHomeScreen) return fromHomeScreen;
        if (isIOS) return 'This browser cannot do voice typing on iPhone or iPad. Open this page in Safari.';
        return 'This browser has no speech recognition. Open this page in ' + chrome + (isAndroid ? '.' : ', or in Safari on a Mac.');
      case 'blocked':
        if (isIOS) return 'The microphone is not allowed for this site. In Safari, tap the page menu in the address bar, choose Website Settings and set Microphone to Allow. Then tap the mic again.';
        if (isAndroid) return 'The microphone is blocked. Tap the icon at the left of the address bar, open Permissions and allow Microphone. Then tap the mic again.';
        return 'The microphone is blocked. Click the icon at the left of the address bar and allow Microphone, then press the mic again.';
      case 'service':
        if (iosHomeScreen) return fromHomeScreen;
        if (iosOtherBrowser) return 'On iPhone and iPad, voice typing works in Safari only. Open this page in Safari.';
        if (isIOS) return 'Apple’s speech service would not start. In Settings, check that General › Keyboard › Enable Dictation is on' + (S.lang === 'bn' ? ', and try English: Apple may not offer Bengali dictation on this device.' : '.');
        if (appleSpeech) return 'Apple’s speech service would not start. In System Settings, check that Keyboard › Dictation is on' + (S.lang === 'bn' ? ', and try English: Apple may not offer Bengali dictation on this Mac.' : '.') +
          (standalone ? ' If that does not help, open this page in Safari itself instead of from the Dock.' : '');
        if (isAndroid) return 'The speech service is not available. Check that the Google app is installed and enabled (it provides speech recognition), or open this page in Google Chrome.';
        return 'This browser’s speech service is not available. Open this page in ' + chrome + '.';
      case 'paused':
        return 'Listening stopped. Tap the mic to continue.';
      case 'no-mic':
        return 'No microphone found. Plug one in or check your sound settings.';
      case 'network':
        if (navigator.onLine === false) return 'Speech recognition needs an internet connection. Check your connection and try again.';
        if (isEdge) return 'Microsoft Edge’s speech service could not be reached. Check your internet connection. Some versions of Edge fail here even when the connection is fine: if it keeps happening, open this page in ' + chrome + '.';
        return 'The speech service could not be reached. Check your internet connection and try again.' + (appleSpeech || isAndroid ? '' : ' Browsers such as Brave, Opera and Vivaldi have no speech service of their own: use ' + chrome + '.');
      case 'language': {
        const name = (S.lang === 'bn' ? 'Bengali' : 'English') + ' (' + locale() + ')';
        if (appleSpeech) return 'Apple’s speech service does not offer ' + name + ' on this device. ' + (S.lang === 'bn' ? 'Switch to English, or use Google Chrome on Windows or Android for Bengali.' : 'Try another accent in Settings.');
        return 'This browser does not support ' + name + '. Try Google Chrome, or change the accent in Settings.';
      }
      case 'hidden':
        if (isWindows && S.typeOut) return 'Chrome stops the mic when this page is hidden. Tap the mic here to open the small always-on-top mic window, then switch to your other app.';
        return 'The browser stops the microphone while this page is in the background. Come back to this page and tap the mic.';
      default:
        return 'The speech service keeps stopping. Check your internet connection and that no other app is using the microphone.';
    }
  }

  function paintStatus(el, extra) {
    const key = live + S.lang + extra;
    if (el.painted === key) return;   // untouched text is not announced again by screen readers
    el.painted = key;
    el.textContent = live ? 'Listening · ' : 'Ready';
    if (!live) return;
    const name = el.ownerDocument.createElement('span');
    name.lang = S.lang;
    name.textContent = langName(S.lang);
    el.append(name, extra);
  }
  function paintMic(mic) {
    mic.setAttribute('aria-pressed', String(live));
    mic.setAttribute('aria-label', live ? 'Stop dictation' : 'Start dictation');
  }
  /* Draws the listening state everywhere it shows. */
  function render() {
    root.classList.toggle('listening', live);
    paintMic(els.mic);
    els.status.classList.toggle('on', live);
    paintStatus(els.status, helperUp ? ' · typing into other apps' : '');
    if (!fdoc) return;
    fdoc.documentElement.classList.toggle('listening', live);
    paintMic(fdoc.getElementById('fm'));
    const fs = fdoc.getElementById('fs');
    fs.painted = null;
    if (live || els.notice.hidden) paintStatus(fs, '');
    else fs.textContent = 'Needs attention';
    fdoc.getElementById('fl').textContent = 'Switch to ' + langName(S.lang === 'bn' ? 'en' : 'bn');
    paintStrip();
  }
  function setHearing(on) {
    root.classList.toggle('hearing', on);
    if (fdoc) fdoc.documentElement.classList.toggle('hearing', on);
  }
  function holdScreen(on) {
    if (!on || !S.wake) {
      const lock = wakeLock;
      wakeLock = null;
      if (lock) lock.release().catch(noop);
      return;
    }
    if (wakeLock || !navigator.wakeLock || document.hidden) return;
    navigator.wakeLock.request('screen').then(lock => {
      lock.addEventListener('release', () => { if (wakeLock === lock) wakeLock = null; });
      if (live && S.wake) wakeLock = lock; else lock.release().catch(noop);   // stopped while the request was pending
    }).catch(noop);
  }

  const typer = AmirusLive.createLiveTyper({settings: () => S, send: sendOut});
  const dictation = AmirusSpeech.createDictation({
    // Recognition started from the always-on-top mic window keeps running while this page is covered or in a background tab.
    recognizer: () => (pip && (pip.SpeechRecognition || pip.webkitSpeechRecognition)) || SR,
    config: () => ({locale: locale(), lang: S.lang, keepListening: S.keepListening}),
    // Android Chrome repeats earlier words in continuous mode and Apple's recognizer ends after each phrase anyway.
    singleShot: isAndroid || appleSpeech,
    // Where Apple may not let the recognizer run at all, it can start and then never say anything.
    startTimeout: appleSpeech && (standalone || iosOtherBrowser) ? 8000 : 0,
    hidden: () => document.hidden && !pip,
    hooks: {
      // unfinished: the rest of a phrase from before may still come, and goes on from what was typed of it.
      begin(unfinished) { notice(''); if (!unfinished) typer.begin(); },
      state(on) {
        live = on;
        render();
        if (!on) { showInterim(''); setHearing(false); }
        postState(on ? 'on' : 'off');
        holdScreen(on);
      },
      interim(text, lang, id, waiting) {
        if (text && !waiting && canTypeOut()) typer.interim(text, lang, id);
        showInterim(text);
      },
      final: insertFinal,
      hearing: setHearing,
      reset(id) { typer.reset(id); },
      error(code) {
        notice(explain(code));
        if (MINI) postState('error');   // keeps the mic window up long enough to read
      }
    }
  });

  function setLang(l, instant) {
    if (S.lang === l || CHOICES.lang.indexOf(l) < 0) return;
    els.lang.classList.toggle('instant', !!instant);   // keyboard-triggered switches do not animate
    S.lang = l;
    saveSettings();
    syncSettingsUI();
    dictation.relaunch();
    render();
  }
  const toggleLang = instant => setLang(S.lang === 'bn' ? 'en' : 'bn', instant);
  /* Runs straight from the tap or key press: iPhone refuses a microphone that is asked for any later. */
  function toggleMic(fromClick) {
    if (dictation.listening) { dictation.stop(); return; }
    const start = () => { dictation.start(); };
    // Dictating into another Windows app from this page: the floating mic window keeps recognition alive while
    // the other app has the focus.
    if (fromClick && S.typeOut && helperUp && !pip && 'documentPictureInPicture' in window) openFloat().then(start, start);
    else start();
  }
  els.mic.onclick = () => toggleMic(true);
  function onKey(e) {
    const mic = e.ctrlKey && e.code === 'Space', lang = e.ctrlKey && e.shiftKey && e.code === 'KeyL';
    if (!mic && !lang) return;
    e.preventDefault();
    if (e.repeat) return;   // a key that is held down repeats: only the press itself counts
    if (mic) toggleMic(true); else toggleLang(true);
  }
  document.addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { saveNow(); return; }
    followSettings();                 // a tab the browser put to sleep can have missed what another tab saved
    followText();
    if (live) holdScreen(true);       // the screen lock is dropped whenever the page is hidden
  });
  window.addEventListener('pagehide', saveNow);
  window.addEventListener('pageshow', e => {
    followSettings();
    // A page that the browser builds again from the tab's history gets its switches set back to how they were
    // left, after this script has set them: set them once more.
    syncSettingsUI();
    if (e.persisted) followText();
  });

  /* ---------- Windows: floating mic + helper that types into other apps ---------- */
  const helperPost = (path, body) => fetch(HELPER + path, {method: 'POST', body: body, headers: {'Content-Type': 'text/plain'}});
  let stateChain = Promise.resolve(), sendChain = Promise.resolve();
  /* Tells the helper whether the mic is on ('on', 'off', or 'error' to keep its mic window readable). One at a
     time, so a late 'off' can never overtake the 'error' that follows it. */
  function postState(value) {
    if (!helperUp) return;
    stateChain = stateChain.then(() => helperPost(MINI ? '/state?mini=1' : '/state', value)).catch(noop);
  }
  function sendOut(out) {
    sendChain = sendChain.then(() => helperPost('/type', out)).catch(() => toast('Could not reach the Windows helper'));
  }
  // While another app has the focus, each phrase is typed there by the helper (and still written here).
  function canTypeOut() {
    return helperUp && (MINI || !(document.hasFocus() || (pip && pip.document.hasFocus())));
  }
  function wireFloat(d) {
    fdoc = d;
    d.getElementById('fm').onclick = () => toggleMic(false);
    d.getElementById('fl').onclick = () => toggleLang(false);
    render();
  }
  function openFloat() {
    let asked;
    try { asked = window.documentPictureInPicture.requestWindow({width: 300, height: 124}); }
    catch (e) { return Promise.resolve(); }
    return asked.then(win => {
      pip = win;
      const d = win.document;
      d.documentElement.lang = 'en';
      d.documentElement.setAttribute('data-theme', root.getAttribute('data-theme'));
      // The app's own style sheets, copied over: the service worker does not serve this window, so asking for them
      // would show it bare for a moment, and for good when the connection is down. (A browser extension can have
      // put one of its own into the page, which cannot be read.)
      // A window that has just opened never has its fonts at hand: "optional" would mean it goes without them.
      const own = Array.from(document.styleSheets).filter(sheet => (sheet.href || '').indexOf(location.origin + '/') === 0);
      d.adoptedStyleSheets = own.map(sheet => {
        const twin = new win.CSSStyleSheet({baseURL: sheet.href});
        twin.replaceSync(Array.from(sheet.cssRules, rule => rule.cssText).join('\n').replace(/font-display: optional/g, 'font-display: swap'));
        return twin;
      });
      d.title = 'Amirus Dictator';
      d.body.className = 'pip';
      d.body.append(d.importNode($('floatTpl').content, true));
      d.addEventListener('keydown', onKey);
      win.addEventListener('pagehide', () => {
        pip = null;
        fdoc = null;
        if (dictation.listening) dictation.stop();
      });
      wireFloat(d);
    }, () => { pip = null; });
  }
  function helperStatus() {
    $('helperStatus').textContent = !S.typeOut ? 'Off' : helperUp ? 'Helper connected' : 'Helper not running. Start AmirusDictatorHelper.exe';
    render();
    if (live) postState('on');
  }
  function helperConnect() {
    clearTimeout(helperTimer);
    if (es) { es.close(); es = null; }
    helperUp = false;
    if (!(S.typeOut || MINI) || !isWindows || !window.EventSource) { helperStatus(); return; }
    const source = es = new EventSource(HELPER + '/events' + (MINI ? '?mini=1' : ''));
    source.onopen = () => {
      helperUp = true;
      helperStatus();
      if (!live && !MINI) postState('off');
    };
    source.onmessage = e => {
      if (e.data === 'toggle') toggleMic(false);
      else if (e.data === 'lang') toggleLang(true);
    };
    source.onerror = () => {
      if (es !== source) return;
      source.close();
      es = null;
      helperUp = false;
      helperStatus();
      helperTimer = setTimeout(helperConnect, 5000);
    };
    helperStatus();
  }

  /* ---------- fitting the screen ---------- */
  /* iPhone lays its keyboard over the page instead of resizing it, which would hide the mic. Size the app to the
     part that is really visible, and use the compact layout whenever little height is left (any device). */
  const vv = window.visualViewport;
  function fitViewport() {
    // A pinch zoom shrinks what is visible, not the window. (Safari shrinks window.innerHeight with it; the
    // height of the page's own frame stays.)
    const unzoomed = vv && Math.abs(vv.scale - 1) < 0.01;
    const height = unzoomed ? vv.height : root.clientHeight || window.innerHeight;
    const covered = unzoomed && window.innerHeight - vv.height > 120;
    root.classList.toggle('kb', !!covered);
    if (covered) {
      root.style.setProperty('--app-h', Math.round(vv.height) + 'px');
      if (vv.offsetTop > 0 || window.scrollY > 0) window.scrollTo(0, 0);   // undo the browser's own panning
    } else root.style.removeProperty('--app-h');
    root.classList.toggle('short', !MINI && height < 520);
  }
  if (vv) { vv.addEventListener('resize', fitViewport); vv.addEventListener('scroll', fitViewport); }
  window.addEventListener('resize', fitViewport);

  /* ---------- installing ---------- */
  let installEvent = null;
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();   // offered from Settings instead of a banner
    installEvent = e;
    $('install').hidden = false;
  });
  $('install').onclick = () => {
    if (!installEvent) return;
    installEvent.prompt();
    installEvent = null;
    $('install').hidden = true;
  };
  window.addEventListener('appinstalled', () => { $('install').hidden = true; });

  /* ---------- several tabs ---------- */
  /* The mic window and other tabs share these settings and this text. Follow what they save, so the tab you
     come back to shows the newest copy (see followText and saveNow for how the text stays safe). */
  function followSettings() {
    const saved = store.raw('ad.settings');
    if (saved === syncedSettings) return;
    syncedSettings = saved;
    const lang = S.lang, typeOut = S.typeOut;
    S = cleanSettings(store.get('ad.settings', null));
    applyLook();
    syncSettingsUI();
    // "Type into other apps" was switched in another tab. (The helper's mic window is connected either way, and
    // the helper takes a new connection from it for a newly opened window.)
    if (S.typeOut !== typeOut && !MINI) helperConnect();
    if (S.lang !== lang) dictation.relaunch();
    render();
  }
  window.addEventListener('storage', e => {
    if (e.key === 'ad.settings') followSettings();
    else if (e.key === 'ad.text') followText();
  });

  /* ---------- start ---------- */
  function arrangeCards() {
    // The ways to dictate in other apps that fit this device come first; the rest fold away.
    const here = isIOS ? ['ios'] : isAndroid ? ['android'] : isWindows ? ['windows', 'extension'] : ['extension'];
    document.querySelectorAll('#appsHere .card').forEach(card => {
      if (here.indexOf(card.dataset.platform) < 0) $('appsThere').append(card);
    });
    $('appsElsewhere').hidden = !$('appsThere').children.length;
    $('winSwitches').hidden = !isWindows;
    if (EXTENSION_STORE_URL) {
      $('extStoreLink').href = EXTENSION_STORE_URL;
      $('extStore').hidden = false;
      $('extManual').hidden = true;
    }
    $('rowAutoCopy').hidden = appleSpeech;            // Safari only lets a page copy right after a tap
    $('rowWake').hidden = !('wakeLock' in navigator);
    $('version').textContent = VERSION;
  }

  if (MINI) {
    document.title = 'Amirus Dictator Mic';   // the helper finds its window by this title
    document.body.append(document.importNode($('floatTpl').content, true));
    wireFloat(document);
  } else {
    if (standalone) document.title = 'Amirus Dictator';
    els.text.value = savedText('');   // the cursor lands at the end by itself
    synced = els.text.value;
  }
  arrangeCards();
  applyLook();
  syncSettingsUI();
  changed();
  render();
  fitViewport();
  helperConnect();
  if (!SR) notice(explain('unsupported'));
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(noop);
})();
