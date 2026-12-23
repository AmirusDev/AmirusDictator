/* Asks for the microphone once. The hidden page that listens cannot show Chrome's permission box, so this
   visible page does it; the background worker then closes this tab and starts dictation where the user was. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  let finished = false;

  function done() {
    if (finished) return;
    finished = true;
    $('title').textContent = 'Microphone allowed';
    $('lead').textContent = 'You can close this tab. Click into a text box on any page and press the Amirus Dictator button or its shortcut.';
    $('ask').hidden = $('settings').hidden = true;
    chrome.runtime.sendMessage({to: 'background', type: 'mic-granted'}).catch(() => {});
  }
  function blocked() {
    if (finished) return;
    $('title').textContent = 'The microphone is blocked';
    $('lead').textContent = 'Open the microphone settings, set Microphone to Allow, then come back to this tab.';
    $('ask').hidden = true;
    $('settings').hidden = false;
  }
  function ask() {
    $('ask').hidden = true;
    navigator.mediaDevices.getUserMedia({audio: true}).then(stream => {
      stream.getTracks().forEach(track => track.stop());   // only the permission was needed
      done();
    }, err => {
      if (finished || !$('settings').hidden) return;
      if (err && err.name === 'NotFoundError') {
        $('title').textContent = 'No microphone found';
        $('lead').textContent = 'Plug one in or check your sound settings, then try again.';
      }
      $('ask').textContent = 'Try again';
      $('ask').hidden = false;
    });
  }
  $('ask').addEventListener('click', ask);
  $('settings').addEventListener('click', () => {
    chrome.tabs.create({url: 'chrome://settings/content/siteDetails?site=' + encodeURIComponent(location.origin)});
  });

  // Chrome shows its box straight away. If the microphone was refused for good, the way on is through settings.
  const query = navigator.permissions && navigator.permissions.query
    ? navigator.permissions.query({name: 'microphone'}) : Promise.reject(new Error('no permissions API'));
  query.then(status => {
    status.addEventListener('change', () => {
      if (status.state === 'granted') done();
      else if (status.state === 'denied') blocked();
    });
    if (status.state === 'denied') blocked();
    else ask();
  }, ask);
})();
