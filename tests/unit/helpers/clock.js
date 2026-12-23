'use strict';
/* A clock the test moves by hand, for core/speech.js (its option `clock`). */
function fakeClock() {
  let now = 1000, nextId = 1;
  const timers = new Map();
  const add = (fn, ms, every) => { const id = nextId++; timers.set(id, { fn, at: now + ms, every }); return id; };
  return {
    now: () => now,
    setTimeout: (fn, ms) => add(fn, ms, 0),
    clearTimeout: id => timers.delete(id),
    setInterval: (fn, ms) => add(fn, ms, ms),
    clearInterval: id => timers.delete(id),
    pending: () => timers.size,
    advance(ms) {
      const end = now + ms;
      for (;;) {
        let due = null, dueId = 0;
        for (const [id, t] of timers) if (t.at <= end && (!due || t.at < due.at)) { due = t; dueId = id; }
        if (!due) break;
        now = due.at;
        if (due.every) due.at += due.every; else timers.delete(dueId);
        due.fn();
      }
      now = end;
    },
  };
}

module.exports = { fakeClock };
