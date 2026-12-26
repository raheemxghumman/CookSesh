'use strict';
// Sessions opened lately, each reopened with one click.
const crypto = require('crypto');
const MAX = 12;

// Adds or refreshes an entry and returns the new list, newest first.
function remember(list, entry) {
  const same = (e) => e.id === entry.id
    || (entry.sessionId ? e.sessionId === entry.sessionId
      : !e.sessionId && e.cwd === entry.cwd && e.mode === entry.mode);
  return [{ ...entry, at: Date.now() }, ...list.filter((e) => !same(e))].slice(0, MAX);
}
const newEntry = (o) => ({ id: crypto.randomUUID(), cwd: o.cwd, mode: o.mode, bypass: !!o.bypass, sessionId: o.sessionId || null, title: o.title || '', room: o.room || null });
const titleFrom = (prompt) => String(prompt || '').replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 90);

module.exports = { remember, newEntry, titleFrom };
