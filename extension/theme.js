/* Follows the device's light or dark setting. A file of its own because extension pages allow no inline script. */
(function () {
  'use strict';
  var dark = window.matchMedia('(prefers-color-scheme: dark)');
  function apply() { document.documentElement.setAttribute('data-theme', dark.matches ? 'dark' : 'light'); }
  apply();
  dark.addEventListener('change', apply);
})();
