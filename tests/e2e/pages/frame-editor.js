/* Fills the frame of frame-editor.html: from this site, or with "?other" from "another site" (the same test
   server under its other name, localhost instead of 127.0.0.1). */
(function () {
  'use strict';
  document.getElementById('editor').src = location.search.includes('other')
    ? location.protocol + '//localhost:' + location.port + '/frame-body.html?greedy'
    : 'frame-body.html';
})();
