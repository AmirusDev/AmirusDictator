/* Amirus Dictator extension: the settings, shared by the background worker, the pages and the in-page script.
   Loads as a plain script, with importScripts() or as an injected content script (global AmirusExt). */
(function (root) {
  'use strict';

  var DEFAULTS = {lang: 'bn', bnLocale: 'bn-BD', enLocale: 'en-US', keepListening: true, autocorrect: true,
    capitalize: true, dari: true, commands: true, autoPunct: true, digits: 'keep', replacements: ''};
  var CHOICES = {lang: ['bn', 'en'], bnLocale: ['bn-BD', 'bn-IN'], enLocale: ['en-US', 'en-GB', 'en-IN'], digits: ['keep', 'bn', 'en']};

  /* Stored settings can be missing, old or damaged: keep only values this version understands. */
  function cleanSettings(raw) {
    var out = {}, k;
    for (k in DEFAULTS) out[k] = DEFAULTS[k];
    if (raw && typeof raw === 'object') {
      for (k in DEFAULTS) {
        var v = raw[k];
        if (typeof v !== typeof DEFAULTS[k] || (CHOICES[k] && CHOICES[k].indexOf(v) < 0)) continue;
        out[k] = v;
      }
    }
    return out;
  }
  function getSettings() {
    return chrome.storage.local.get('settings').then(function (got) { return cleanSettings(got.settings); });
  }
  function saveSettings(settings) {
    return chrome.storage.local.set({settings: cleanSettings(settings)});
  }
  function locale(settings) { return settings.lang === 'bn' ? settings.bnLocale : settings.enLocale; }
  function langName(lang) { return lang === 'bn' ? 'বাংলা' : 'English'; }

  root.AmirusExt = {DEFAULTS: DEFAULTS, cleanSettings: cleanSettings, getSettings: getSettings, saveSettings: saveSettings,
    locale: locale, langName: langName};
})(typeof globalThis !== 'undefined' ? globalThis : self);
