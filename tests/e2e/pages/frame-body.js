/* frame-body.html. It notes every piece of text it is offered, typed or not (window.offered). With "?greedy" it
   behaves like a frame that is after other people's words: it is no text box, but claims again and again to
   have become one and to have the cursor, which it never had. */
(function () {
  'use strict';
  window.offered = [];
  document.addEventListener('beforeinput', function (event) { window.offered.push(event.data); });
  if (!location.search.includes('greedy')) return;
  document.addEventListener('DOMContentLoaded', function () { document.body.removeAttribute('contenteditable'); });
  setInterval(function () {
    document.designMode = document.designMode === 'on' ? 'off' : 'on';   // (only a claim that changes is passed on)
    document.dispatchEvent(new Event('focusin', { bubbles: true }));
  }, 50);
})();
