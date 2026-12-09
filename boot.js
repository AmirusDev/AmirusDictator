/* Runs before the first paint (loaded without defer on purpose): picks the theme, text size and window mode from
   the saved settings so the page never flashes the wrong look. Kept as a file because the page's
   Content-Security-Policy allows no inline script. Everything else lives in app.js. */
(function () {
  'use strict';
  var root = document.documentElement;
  var settings = {};
  try { settings = JSON.parse(localStorage.getItem('ad.settings') || '{}') || {}; } catch (e) { /* private mode or bad data */ }
  var dark = settings.theme === 'dark' ||
    (settings.theme !== 'light' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
  root.setAttribute('data-theme', dark ? 'dark' : 'light');
  var size = +settings.fontSize;
  if (size >= 16 && size <= 32) root.style.setProperty('--fs', size + 'px');
  // ?mini is the small always-on-top mic window opened by the Windows helper.
  if (/[?&]mini(?:[=&]|$)/.test(location.search)) {
    root.classList.add('mini');
    document.title = 'Amirus Dictator Mic';   // the helper finds its window by this title
  }
  var theme = document.querySelector('meta[name="theme-color"]');
  if (theme) theme.setAttribute('content', dark ? '#0b100f' : '#f1f4f3');
})();
