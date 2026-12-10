/* shadow.html: text boxes inside shadow roots. The test reaches them through window.parts. */
(function () {
  'use strict';
  function make(host, mode) {
    const root = document.getElementById(host).attachShadow({ mode: mode });
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'A button of the component';
    const box = document.createElement('textarea');
    box.rows = 2;
    box.style.cssText = 'display: block; width: 90%; margin-top: 8px; font: inherit';
    root.append(button, box);
    return { button: button, box: box };
  }
  window.parts = { open: make('open', 'open'), closed: make('closed', 'closed') };
  // Turns into a text box in place: the cursor is already there, so no focus event follows.
  const title = document.getElementById('title');
  title.addEventListener('click', function () { title.contentEditable = 'true'; });
})();
