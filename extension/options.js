/* Amirus Dictator extension: the settings page. It also opens after installing, as the welcome page.
   content.js is loaded here too, so the practice box is typed into exactly like a text box on a website. */
(function () {
  'use strict';
  const Ext = self.AmirusExt;
  const $ = id => document.getElementById(id);
  const EVERYWHERE = {origins: ['<all_urls>']};

  /* ---------- settings ---------- */
  let settings = Ext.cleanSettings(null);
  let saveTimer = 0;

  function show() {
    document.querySelectorAll('[data-key]').forEach(el => {
      const value = settings[el.dataset.key];
      if (el.type === 'checkbox') el.checked = !!value;
      else if (el.type === 'radio') el.checked = el.value === value;
      else if (el.tagName === 'SELECT' || el !== document.activeElement) el.value = value;   // never under the user's typing
    });
    $('lang').dataset.index = settings.lang === 'en' ? '1' : '0';
    document.querySelectorAll('[data-needs]').forEach(el => {
      const off = !settings[el.dataset.needs];
      el.disabled = off;
      el.closest('.row').classList.toggle('off', off);
    });
  }
  function save() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    Ext.saveSettings(settings).catch(() => {});
  }
  function onInput(e) {
    const el = e.target, key = el.dataset ? el.dataset.key : '';
    if (!key || (el.type === 'radio' && !el.checked)) return;
    settings[key] = el.type === 'checkbox' ? el.checked : el.value;
    show();
    if (el.tagName === 'TEXTAREA' && e.type === 'input') {   // while typing: save when the typing pauses
      clearTimeout(saveTimer);
      saveTimer = setTimeout(save, 300);
    } else save();
  }
  document.addEventListener('input', onInput);
  document.addEventListener('change', onInput);
  window.addEventListener('pagehide', () => { if (saveTimer) save(); });

  /* ---------- the microphone ---------- */
  function paintMic(state) {
    $('stepMic').classList.toggle('done', state === 'granted');
    $('micOk').hidden = state !== 'granted';
    $('allowMic').hidden = state !== 'prompt';
    $('micSettings').hidden = state !== 'denied';
    $('micNote').textContent = state === 'denied'
      ? 'The microphone is blocked for this extension. Open the microphone settings, set Microphone to Allow, then come back to this tab.'
      : state === 'granted' ? 'The extension listens only while dictation is on.'
        : 'Chrome asks once. The extension listens only while dictation is on.';
  }
  $('allowMic').addEventListener('click', () => {
    navigator.mediaDevices.getUserMedia({audio: true}).then(stream => {
      stream.getTracks().forEach(track => track.stop());   // only the permission was needed
      paintMic('granted');
    }, err => {
      if (err && err.name === 'NotFoundError') $('micNote').textContent = 'No microphone was found. Plug one in or check your sound settings, then try again.';
    });
  });
  $('micSettings').addEventListener('click', () => {
    chrome.tabs.create({url: 'chrome://settings/content/siteDetails?site=' + encodeURIComponent(location.origin)});
  });
  if (navigator.permissions && navigator.permissions.query) {
    navigator.permissions.query({name: 'microphone'}).then(status => {
      paintMic(status.state);
      status.addEventListener('change', () => paintMic(status.state));
    }, () => paintMic('prompt'));
  } else paintMic('prompt');

  /* ---------- keyboard shortcuts ---------- */
  function keys(el, shortcut) {
    el.textContent = '';
    shortcut.split('+').forEach((key, i) => {
      if (i) el.append(' ');
      const kbd = document.createElement('kbd');
      kbd.textContent = key;
      el.append(kbd);
    });
  }
  function showShortcuts() {
    chrome.commands.getAll().then(list => {
      const set = {};
      list.forEach(command => { set[command.name] = command.shortcut || ''; });
      const mic = set._execute_action, lang = set['toggle-language'];
      $('useKey').hidden = !mic;
      $('useNoKey').hidden = !!mic;
      $('noKeyHint').hidden = !!mic;
      $('langHint').hidden = !lang;
      if (mic) keys($('keyMic'), mic);
      if (lang) keys($('keyLang'), lang);
    }, () => {});
  }
  $('shortcuts').addEventListener('click', () => { chrome.tabs.create({url: 'chrome://extensions/shortcuts'}); });
  window.addEventListener('focus', showShortcuts);   // back from changing them

  /* ---------- allow on all websites ---------- */
  const follow = $('follow');
  function showFollow() {
    chrome.permissions.contains(EVERYWHERE).then(yes => {
      follow.checked = yes;
      $('followNote').textContent = yes
        ? 'On: dictation goes with you to other tabs, windows and sites, and reaches text boxes that a page shows from another site. The extension still does nothing on a page until dictation is on there.'
        : 'Off: the extension can only touch the page you start dictation on, and dictation stops when you go to another tab, window or site. On: it goes with you, and reaches text boxes that a page shows from another site. Chrome asks you to confirm.';
    }, () => {});
  }
  follow.addEventListener('change', () => {
    // Chrome shows its own box for this; the switch then shows what was decided.
    const job = follow.checked ? chrome.permissions.request(EVERYWHERE) : chrome.permissions.remove(EVERYWHERE);
    job.then(showFollow, showFollow);
  });
  chrome.permissions.onAdded.addListener(showFollow);
  chrome.permissions.onRemoved.addListener(showFollow);

  /* ---------- the practice box ---------- */
  const box = $('tryBox'), tryButton = $('tryToggle');
  let phase = 'idle';
  function paintTry() {
    const on = phase !== 'idle';
    tryButton.textContent = on ? 'Stop dictation' : 'Start dictation';
    tryButton.classList.toggle('live', on);
    $('tryNote').textContent = on ? 'Speak now. Your words appear in the box.' : '';
  }
  tryButton.addEventListener('mousedown', e => e.preventDefault());   // the cursor stays in the box
  tryButton.addEventListener('click', () => {
    if (phase === 'idle') box.focus();
    chrome.runtime.sendMessage({to: 'background', type: 'toggle'}).catch(() => {});
  });

  /* ---------- keeping up with changes made elsewhere ---------- */
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings) {
      const typing = saveTimer ? settings.replacements : null;
      settings = Ext.cleanSettings(changes.settings.newValue);
      if (typing !== null) settings.replacements = typing;   // newer than what was stored
      show();
    } else if (area === 'session' && changes.state) {
      phase = (changes.state.newValue && changes.state.newValue.phase) || 'idle';
      paintTry();
    }
  });

  $('version').textContent = chrome.runtime.getManifest().version;
  Ext.getSettings().then(got => {
    settings = got;
    show();
    requestAnimationFrame(() => $('lang').classList.remove('instant'));   // the thumb slides only after the first paint
  }, show);
  chrome.storage.session.get('state').then(got => {
    phase = (got.state && got.state.phase) || 'idle';
    paintTry();
  }, () => {});
  showShortcuts();
  showFollow();
  paintTry();
})();
