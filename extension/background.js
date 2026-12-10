/* Amirus Dictator extension: the background service worker.

   It connects three parts that cannot talk to each other directly:
     the toolbar button, shortcut and right-click menu      (start, stop, switch language)
     offscreen.html                                          (the hidden page that listens, see offscreen.js)
     content.js inside the page being typed into             (shows the mic bar and inserts the words)

   Nothing is injected into a page until the user starts dictation there (the activeTab permission).
   Chrome may stop this worker whenever it is idle, so the state lives in chrome.storage.session. */
'use strict';
importScripts('shared.js');

const Ext = self.AmirusExt;
const IDLE_ICON = {16: 'icons/icon-16.png', 32: 'icons/icon-32.png', 48: 'icons/icon-48.png'};
const LIVE_ICON = {16: 'icons/live-16.png', 32: 'icons/live-32.png', 48: 'icons/live-48.png'};
const EVERYWHERE = {origins: ['<all_urls>']};
const WAITING_LIMIT = 30;
const ARRIVE_MS = 10000;   // how long a tab the user has just gone to may take to show its page
const INJECT_MS = 1500;    // how long putting the script into a tab may take before the tab counts as not there yet

const EXPLAIN = {
  unsupported: 'This browser has no speech recognition. Use Google Chrome.',
  service: 'This browser’s speech service is not available. Use Google Chrome.',
  network: 'The speech service could not be reached. Check your internet connection. If the connection is fine, the browser is the cause: Brave, Opera and Vivaldi have no speech service, and the one in Microsoft Edge fails in some versions. Google Chrome works.',
  'no-mic': 'No microphone found. Plug one in or check your sound settings.',
  language: 'This browser does not support that language. Try the other accent in the extension’s settings.',
  hidden: 'The speech service keeps stopping. Check your internet connection and that no other app is using the microphone.',
  unstable: 'The speech service keeps stopping. Check your internet connection and that no other app is using the microphone.',
  paused: 'Listening stopped. Start dictation again.',
  'mic-lost': 'Chrome did not keep the microphone permission. Start dictation again and choose “Allow while visiting the site”.',
  blocked: 'The microphone is blocked outside the browser. Allow it for this browser in your computer’s privacy settings, then try again.',
  failed: 'Dictation could not start. Try again.'
};

/* ---------- state ---------- */
/* phase: 'idle' | 'starting' | 'live'
   tabId, frameId: where the words go (frameId null until a text box reports focus)
   hasTarget: a text box is focused there
   held: the cursor is inside a frame of the page that has not reported a text box
   arriveBy: the user went to a tab that has no page yet (or one that cannot be typed into); when to give up on it
   waiting: phrases heard while no text box was focused
   resumeTab, resumeFrame: where to start once the microphone has been allowed; micTab: the page asking for it
   blockedTabs: tabs that were given the "cannot type here" popup */
const EMPTY = {phase: 'idle', tabId: null, frameId: null, hasTarget: false, held: false, arriveBy: 0, waiting: [],
  resumeTab: null, resumeFrame: null, micTab: null, blockedTabs: []};
let state = null;
async function load() {
  if (!state) state = Object.assign({}, EMPTY, (await chrome.storage.session.get('state')).state);
  return state;
}
const save = () => chrome.storage.session.set({state: state});

/* Events are handled one at a time, in the order they arrive: a phrase must not overtake the focus report
   that says where it goes. */
let chain = Promise.resolve();
function serial(fn) {
  const run = chain.then(load).then(fn);
  chain = run.catch(err => console.warn('Amirus Dictator:', err));
  return run;
}

/* ---------- talking to the other parts ---------- */
function toOffscreen(msg) {
  return chrome.runtime.sendMessage(Object.assign({to: 'offscreen'}, msg)).catch(() => null);
}
/* frameId undefined: every frame of the tab. */
function toTab(tabId, msg, frameId) {
  if (tabId == null) return Promise.resolve(null);
  const options = frameId == null ? undefined : {frameId: frameId};
  return chrome.tabs.sendMessage(tabId, Object.assign({to: 'content'}, msg), options).catch(() => null);
}
const toBar = msg => toTab(state.tabId, msg, 0);   // the mic bar lives in the top frame

async function hasOffscreen() {
  return (await chrome.runtime.getContexts({contextTypes: ['OFFSCREEN_DOCUMENT']})).length > 0;
}
let creating = null;
async function ensureOffscreen() {
  if (await hasOffscreen()) return;
  if (!creating) {
    creating = chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['USER_MEDIA'],
      justification: 'Listens to the microphone and turns speech into text while dictation is on.'
    }).finally(() => { creating = null; });
  }
  await creating;
}
async function closeOffscreen() {
  try { if (await hasOffscreen()) await chrome.offscreen.closeDocument(); } catch (err) { /* already closed */ }
}
let closing = 0;
function closeOffscreenSoon() {
  // Normally the listening page says when its last session has ended; this covers a recognizer that never does.
  // (Only the latest stop counts: the last words of a run that was started and stopped since get their own time.)
  const mine = ++closing;
  setTimeout(() => serial(() => (mine === closing && state.phase === 'idle' ? closeOffscreen() : undefined)), 6000);
}

/* Puts content.js into every frame of the tab that Chrome lets this extension reach, at once: frames that are
   still on their way are not waited for (they get the script when the cursor goes into them, see onFocus, and
   when the page has finished loading, see pageChanged).
   true: the page is there, the script is in it, and it is a web page, which can show the bar. */
async function inject(tabId) {
  const put = chrome.scripting.executeScript({
    target: {tabId: tabId, allFrames: true}, files: ['core/text.js', 'shared.js', 'content.js'], injectImmediately: true
  }).catch(() => {});   // not allowed there. (The extension's own settings page loads the script itself, for its try-it box.)
  // A tab that still waits for its server keeps this call waiting with it, and every other event behind it, Stop
  // included. After a moment such a tab counts as not there yet.
  await Promise.race([put, new Promise(done => setTimeout(done, INJECT_MS))]);
  const pong = await toTab(tabId, {type: 'ping'}, 0);
  return !!(pong && pong.ok);
}
/* The user pointed at a frame (the right-click menu): the words go there if the script is in it. If it is not,
   the frame comes from a site this extension may not touch, and the bar says so. */
async function pointedAt(tabId, frameId) {
  if (frameId == null) return {frameId: null, hasTarget: false, held: false};
  const there = !!(await toTab(tabId, {type: 'ping'}, frameId));
  return {frameId: there ? frameId : null, hasTarget: there, held: !there};
}

/* Shows the current state on the toolbar button and in the page. */
async function paint() {
  const on = state.phase !== 'idle';
  chrome.action.setIcon({path: on ? LIVE_ICON : IDLE_ICON}).catch(() => {});
  chrome.action.setTitle({title: on ? 'Stop dictation' : 'Start dictation'}).catch(() => {});
  // A text box inside a frame from another site can only be reached with the "all websites" permission.
  const held = on && state.held && !(await chrome.permissions.contains(EVERYWHERE));
  await toTab(state.tabId, {type: 'state', phase: state.phase, target: state.hasTarget, held: held, waiting: state.waiting.length});
}

/* ---------- starting and stopping ---------- */
/* Chrome's own pages, the Web Store and other extensions cannot be typed into. Say so in a small popup. */
async function showBlocked(tab) {
  try {
    await chrome.action.setPopup({tabId: tab.id, popup: 'blocked.html'});
    if (state.blockedTabs.indexOf(tab.id) < 0) state.blockedTabs.push(tab.id);
    await save();
    if (chrome.action.openPopup) await chrome.action.openPopup({windowId: tab.windowId});
  } catch (err) { /* older Chrome cannot open it by itself: the next click on the button does */ }
}

/* afterGrant: the user has just allowed the microphone on mic.html. */
async function start(tab, frameId, afterGrant) {
  if (!tab || tab.id == null) return;
  if (!(await inject(tab.id))) { await showBlocked(tab); return; }
  const settings = await Ext.getSettings();
  await ensureOffscreen();
  const answer = await toOffscreen({type: 'start', settings: settings});
  if (answer && answer.needsMic) {
    await closeOffscreen();
    if (afterGrant) {   // allowed a moment ago and already gone again: say so rather than ask in circles
      await toTab(tab.id, {type: 'error', message: EXPLAIN['mic-lost']}, 0);
      return;
    }
    // The hidden page cannot ask for the microphone. Ask in a visible tab, then come back here.
    state.resumeTab = tab.id;
    state.resumeFrame = frameId == null ? null : frameId;
    // (From a private window Chrome opens the tab in an ordinary one, where it cannot be the neighbour of this one.)
    const page = await chrome.tabs.create({url: 'mic.html', openerTabId: tab.id, index: tab.index + 1})
      .catch(() => chrome.tabs.create({url: 'mic.html'}));
    state.micTab = page.id;
    await save();
    return;
  }
  const old = state.tabId;
  if (old != null && old !== tab.id) toTab(old, {type: 'state', phase: 'idle'});
  state.tabId = tab.id;
  Object.assign(state, await pointedAt(tab.id, frameId));
  state.arriveBy = 0;
  state.waiting = [];
  if (!answer || !answer.ok) {
    state.phase = 'idle';
    await save();
    await paint();
    await toBar({type: 'error', message: EXPLAIN[answer && answer.code] || EXPLAIN.failed});
    closeOffscreenSoon();
    return;
  }
  state.phase = 'starting';
  await save();
  await paint();
}

async function stop() {
  if (state.phase === 'idle') return;
  state.phase = 'idle';
  state.arriveBy = 0;
  state.waiting = [];
  await save();
  await toOffscreen({type: 'stop'});   // the phrase in progress still arrives and is typed
  await paint();
  closeOffscreenSoon();
}

function toggle(tab, frameId) {
  return state.phase === 'idle' ? start(tab, frameId) : stop();
}

/* Dictation is already on and the user points at another place (right-click menu, or another tab when the
   extension may follow them): move it there. */
async function retarget(tab, frameId) {
  if (!(await inject(tab.id))) return false;
  await moveTo(tab, frameId, 0);
  return true;
}
async function moveTo(tab, frameId, arriveBy) {
  if (state.tabId !== tab.id) await toTab(state.tabId, {type: 'state', phase: 'idle'});
  state.tabId = tab.id;
  Object.assign(state, await pointedAt(tab.id, frameId));
  state.arriveBy = arriveBy;
  state.waiting = [];
  await save();
  await paint();
}
/* The user went to a tab where nothing can be done right now. It may be a page that is still on its way (a link
   opened in a new tab), so dictation waits there for a moment: pageChanged carries on when the page has come.
   If none comes, the microphone goes off rather than stay on where nothing can be typed. */
async function awaitPage(tab) {
  await moveTo(tab, null, Date.now() + ARRIVE_MS);
  setTimeout(() => serial(async () => {
    if (state.phase !== 'idle' && state.arriveBy && Date.now() >= state.arriveBy) await stop();
  }), ARRIVE_MS + 100);
}
/* The user is on another tab now: they switched tabs, or went to another window. Follow them if they allowed the
   extension on every site; otherwise the microphone goes off rather than keep listening behind their back. */
async function wentTo(tab) {
  if (!(await chrome.permissions.contains(EVERYWHERE))) await stop();
  else if (!(await retarget(tab, null))) await awaitPage(tab);
}
/* Chrome reports a change in the tab dictation is on, and says little about what changed (without the right to
   read addresses, nothing at all). So the page is asked: a copy of the script that knows dictation is on can
   only be the one that was told, in the page that was there before.
   loaded: the tab has finished loading. */
async function pageChanged(tabId, loaded) {
  if (tabId !== state.tabId || state.phase === 'idle') return;
  const pong = await toTab(tabId, {type: 'ping'}, 0);
  if (pong && pong.active) {
    // The same page: only its address changed (pages do that without loading anything), or a frame in it went
    // somewhere else. The text box and the bar are where they were.
    if (loaded && await inject(tabId)) await paint();   // frames that came since get the script, and report
    return;
  }
  // Another page took its place, or the page that was waited for has come. Carry on there if Chrome still
  // allows it; otherwise stop now, and not when the new page has finished loading, which can take long.
  if (await inject(tabId)) {
    state.frameId = null;
    state.hasTarget = false;
    state.held = false;
    state.arriveBy = 0;
    await save();
    await paint();
  } else await stop();
}

async function toggleLanguage() {
  const settings = await Ext.getSettings();
  settings.lang = settings.lang === 'bn' ? 'en' : 'bn';
  await Ext.saveSettings(settings);   // the change reaches everything else through storage.onChanged below
}

/* ---------- what the listening page reports ---------- */
async function typeInto(frameId, phrase) {
  const answer = await toTab(state.tabId, {type: 'final', text: phrase.text, lang: phrase.lang}, frameId);
  return !!(answer && answer.ok);
}
/* Types a phrase into the frame that has the text box, or else into the page itself. Gives the frame that took
   it, or null when no text box has the cursor. */
async function place(phrase) {
  const frame = state.frameId == null ? 0 : state.frameId;
  if (await typeInto(frame, phrase)) return frame;
  if (frame !== 0 && await typeInto(0, phrase)) return 0;
  return null;
}
async function deliver(phrase) {
  if (state.tabId == null) return;
  // What still waits for a text box was said earlier, so it goes in first.
  const queue = state.waiting.concat([phrase]);
  let took = null;
  while (queue.length) {
    const frame = await place(queue[0]);
    if (frame == null) break;
    took = frame;
    queue.shift();
  }
  if (!queue.length) {
    // A text box can get the cursor without its page noticing. Then this is where it shows.
    if (state.waiting.length || !state.hasTarget || state.frameId !== took) {
      state.waiting = [];
      state.frameId = took;
      state.hasTarget = true;
      state.held = false;
      await save();
      if (state.phase !== 'idle') await paint();
    }
    return;
  }
  if (state.phase === 'idle') return;   // dictation is over and there is nowhere to put it
  // No text box has the cursor: keep the words until one does.
  state.waiting = queue.slice(-WAITING_LIMIT);
  state.hasTarget = false;
  await save();
  await paint();
}
async function flushWaiting() {
  while (state.waiting.length) {
    if (!(await typeInto(state.frameId, state.waiting[0]))) break;
    state.waiting.shift();
  }
  await save();
}

async function onSpeech(msg) {
  switch (msg.event) {
    case 'state':
      if (msg.on) {
        if (state.phase === 'idle') { await toOffscreen({type: 'stop'}); return; }   // stopped while it was starting
        state.phase = 'live';
      } else {
        if (state.phase === 'idle') return;
        state.phase = 'idle';   // it stopped by itself: "keep listening" is off, or an error follows
        state.waiting = [];
        closeOffscreenSoon();
      }
      await save();
      await paint();
      break;
    case 'interim': await toBar({type: 'interim', text: msg.text}); break;
    case 'hearing': await toBar({type: 'hearing', on: !!msg.on}); break;
    case 'final': await deliver({text: String(msg.text), lang: msg.lang === 'en' ? 'en' : 'bn'}); break;
    case 'error':
      if (msg.code === 'blocked' && msg.mic !== 'granted') {
        // The microphone permission was taken away: ask again, then carry on where the user was.
        state.resumeTab = state.tabId;
        state.resumeFrame = state.frameId;
        const page = await chrome.tabs.create({url: 'mic.html'});
        state.micTab = page.id;
        await save();
      } else await toBar({type: 'error', message: EXPLAIN[msg.code] || EXPLAIN.unstable});
      break;
    case 'closed':
      if (state.phase === 'idle') await closeOffscreen();
      break;
  }
}

/* A frame says whether a text box has the cursor there. */
async function onFocus(msg, sender) {
  if (!sender.tab || sender.tab.id !== state.tabId || state.phase === 'idle') return;
  const frame = sender.frameId || 0;
  if (msg.editable) {
    // When several frames have a text box, the one that really has the keyboard focus wins.
    if (!msg.focused && state.hasTarget && state.frameId !== frame) return;
    const changed = state.frameId !== frame || !state.hasTarget || state.held;
    const waiting = state.waiting.length;
    state.frameId = frame;
    state.hasTarget = true;
    state.held = false;
    if (waiting) await flushWaiting();   // what was said before a text box had the cursor
    if (changed || waiting) { await save(); await paint(); }
    return;
  }
  let changed = false;
  if (frame === state.frameId && state.hasTarget) { state.hasTarget = false; changed = true; }
  // Is the cursor inside a frame of the page? The top frame knows. (It hears nothing when the cursor goes from
  // one frame straight into another, so it is asked.)
  let holder = !!msg.holder;
  if (frame !== 0) {
    const top = await toTab(state.tabId, {type: 'where'}, 0);
    holder = !!(top && top.holder);
  }
  // A frame with a text box says so itself, unless it has no script: it appeared after dictation started
  // (give it one now), or it comes from a site this extension may not touch.
  const held = holder && !state.hasTarget;
  if (held !== state.held) { state.held = held; changed = true; }
  if (held) { await inject(state.tabId); changed = true; }
  if (changed) { await save(); await paint(); }
}

async function micGranted(sender) {
  const resume = state.resumeTab, frame = state.resumeFrame;
  state.resumeTab = state.resumeFrame = state.micTab = null;
  await save();
  if (sender.tab) await chrome.tabs.remove(sender.tab.id).catch(() => {});
  if (resume == null) return;
  try {
    const tab = await chrome.tabs.update(resume, {active: true});
    await chrome.windows.update(tab.windowId, {focused: true}).catch(() => {});   // the question may have been asked in another window
    await start(tab, frame, true);
  } catch (err) { /* that tab is gone */ }
}

/* ---------- events ---------- */
chrome.action.onClicked.addListener(tab => { serial(() => toggle(tab, null)); });

chrome.commands.onCommand.addListener(command => {
  if (command === 'toggle-language') serial(toggleLanguage);
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== 'dictate' || !tab) return;
  const frame = typeof info.frameId === 'number' ? info.frameId : 0;
  serial(() => state.phase === 'idle' ? start(tab, frame) : retarget(tab, frame));
});

chrome.runtime.onInstalled.addListener(details => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({id: 'dictate', title: 'Dictate here with Amirus Dictator', contexts: ['editable']});
  });
  if (details.reason === 'install') chrome.runtime.openOptionsPage();
});

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || msg.to !== 'background' || sender.id !== chrome.runtime.id) return undefined;
  switch (msg.type) {
    case 'speech':
      // Only the listening page may say what was heard.
      if (!sender.tab && /\/offscreen\.html$/.test(sender.url || '')) serial(() => onSpeech(msg));
      break;
    case 'focus': serial(() => onFocus(msg, sender)); break;
    case 'stop':
      serial(async () => {
        await stop();
        // A bar that was left showing in a page where dictation is not on (any more) is told so.
        if (sender.tab && (state.phase === 'idle' || sender.tab.id !== state.tabId)) await toTab(sender.tab.id, {type: 'state', phase: 'idle'});
      });
      break;
    case 'toggle':
      // The Start button of the practice box on the settings page.
      if (sender.tab && String(sender.url).indexOf(chrome.runtime.getURL('')) === 0) serial(() => toggle(sender.tab, sender.frameId || 0));
      break;
    case 'toggle-language': serial(toggleLanguage); break;
    case 'options': chrome.runtime.openOptionsPage(); break;
    case 'mic-granted': serial(() => micGranted(sender)); break;
    case 'status':
      serial(() => reply({phase: state.phase, tabId: state.tabId}));
      return true;
  }
  return undefined;
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.settings) return;
  serial(async () => {
    if (state.phase === 'idle') return;
    await toOffscreen({type: 'settings', settings: Ext.cleanSettings(changes.settings.newValue)});
    await paint();
  });
});

chrome.tabs.onRemoved.addListener(tabId => {
  serial(async () => {
    const at = state.blockedTabs.indexOf(tabId);
    if (at >= 0) { state.blockedTabs.splice(at, 1); await save(); }
    if (tabId === state.micTab) {   // closed without allowing the microphone
      state.micTab = state.resumeTab = state.resumeFrame = null;
      await save();
    }
    if (tabId === state.tabId) { await stop(); state.tabId = null; await save(); }
  });
});

chrome.tabs.onUpdated.addListener((tabId, change) => {
  // "loading": the tab has gone to another page, or its page has changed its address. "complete": it has finished
  // loading. Other changes (a new title, sound) say nothing about the page.
  if (!change.status) return;
  serial(async () => {
    const at = change.status === 'loading' ? state.blockedTabs.indexOf(tabId) : -1;
    if (at >= 0) {
      state.blockedTabs.splice(at, 1);   // the tab went somewhere else: the button works normally again
      await save();
      await chrome.action.setPopup({tabId: tabId, popup: ''}).catch(() => {});
    }
    await pageChanged(tabId, change.status === 'complete');
  });
});

chrome.tabs.onActivated.addListener(info => {
  serial(async () => {
    if (state.phase === 'idle' || state.tabId == null || info.tabId === state.tabId || info.tabId === state.micTab) return;
    // This may be old news by now: closing a tab makes Chrome show a neighbour for a moment before the tab that
    // was asked for. Only the tab that is in front right now counts.
    const [front] = await chrome.tabs.query({active: true, windowId: info.windowId});
    if (!front || front.id !== info.tabId) return;
    // A tab that comes to the front in another window does not take the user away from the tab they dictate in
    // (the tab that asked for the microphone closes there, for one). Going to that window does: see below.
    const mine = await chrome.tabs.get(state.tabId).catch(() => null);
    if (mine && mine.windowId !== info.windowId) return;
    await wentTo(front);
  });
});

chrome.windows.onFocusChanged.addListener(windowId => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;   // another program, or none: dictation stays where it is
  serial(async () => {
    if (state.phase === 'idle') return;
    const [front] = await chrome.tabs.query({active: true, windowId: windowId});
    if (!front || front.id === state.tabId || front.id === state.micTab) return;
    await wentTo(front);
  });
});
