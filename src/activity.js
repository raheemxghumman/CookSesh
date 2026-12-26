'use strict';
// What Claude has been doing in this session: prompts with their replies, and
// the files it changed. Fed by Claude's own events (hooks.js, or attach.js for
// a chat shared from another window). Guests see turns and changes; the full
// paths of files stay with the host.
const crypto = require('crypto');
const path = require('path');

const KEEP_TURNS = 40;
const KEEP_CHANGES = 80;
const MAX_REPLY = 40_000;
const MAX_LINES = 300; // of one change
const newId = () => crypto.randomBytes(6).toString('base64url');

// Files that usually hold passwords or keys. Their contents are never shown.
const SECRET = /(^|[\\/])(\.env(\..+)?|[^\\/]*\.(pem|key|pfx|p12|keystore|jks|kdbx|ppk)|id_(rsa|dsa|ecdsa|ed25519)[^\\/]*|\.npmrc|\.netrc|\.pgpass|\.git-credentials|credentials(\.[^\\/]+)?|secrets?(\.[^\\/]+)?|[^\\/]*service[-_]?account[^\\/]*\.json)$/i;
const looksSecret = (file) => SECRET.test(file) && !/\.(example|sample|template)$/i.test(file);

const cut = (lines) => (lines.length > MAX_LINES ? lines.slice(0, MAX_LINES) : lines).map((l) => (l.length > 400 ? `${l.slice(0, 400)}\u2026` : l));
const asLines = (sign, text) => (text ? String(text).replace(/\r/g, '').replace(/\n$/, '').split('\n').map((l) => sign + l) : []);

// Claude's description of an edit, in one shape: [{ at, lines: ['+new', '-old', ' same'] }]
function hunksOf(input, result) {
  const raw = Array.isArray(result?.structuredPatch) ? result.structuredPatch : null;
  if (raw?.length) return raw.filter((h) => Array.isArray(h?.lines)).map((h) => ({ at: Number(h.newStart) || 1, lines: h.lines.map(String) }));
  if (typeof input.content === 'string') return [{ at: 1, lines: asLines('+', input.content) }];
  const edits = Array.isArray(input.edits) ? input.edits : [input];
  return edits.filter((e) => typeof e?.new_string === 'string' || typeof e?.old_string === 'string').map((e) => ({ at: 0, lines: [...asLines('-', e.old_string), ...asLines('+', e.new_string)] }));
}

class Activity {
  constructor(cwd, onNews) {
    Object.assign(this, { cwd, onNews, turns: [], changes: [], touched: new Map() }); // touched: full path -> when
  }

  prompt(by, text, at = Date.now()) {
    this._close('');
    const turn = { id: newId(), by, prompt: String(text || '').slice(0, 8000), reply: '', at, end: 0 };
    this.turns = [...this.turns, turn].slice(-KEEP_TURNS);
    this.onNews({ turns: [turn] });
    return turn;
  }
  get open() { const t = this.turns.at(-1); return t && !t.end ? t : null; }
  // The reply to the running prompt. Returns the finished turn.
  reply(text, at = Date.now()) { return this._close(String(text || '').slice(0, MAX_REPLY), at); }
  _close(reply, at = Date.now()) {
    const turn = this.open;
    if (!turn) return null;
    turn.reply = reply;
    turn.end = Math.max(at, turn.at + 1);
    this.onNews({ turns: [turn] });
    return turn;
  }
  get lastReply() { return this.turns.findLast((t) => t.reply)?.reply || ''; }

  _name(file) {
    const rel = path.relative(this.cwd, file);
    return (rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : path.basename(file)).replace(/\\/g, '/');
  }

  tool(name, input = {}, result = {}, at = Date.now()) {
    const news = [];
    const add = (file, kind, hunks) => {
      if (typeof file !== 'string' || !file) return;
      if (kind !== 'deleted') { this.touched.delete(file); this.touched.set(file, at); if (this.touched.size > 200) this.touched.delete(this.touched.keys().next().value); }
      const secret = looksSecret(file);
      const lines = hunks.flatMap((h) => h.lines);
      let left = MAX_LINES;
      const shown = secret ? [] : hunks.map((h) => { const part = cut(h.lines.slice(0, left)); left -= part.length; return { at: h.at, lines: part }; }).filter((h) => h.lines.length);
      news.push({ id: newId(), turn: this.open?.id || '', file: this._name(file), kind, secret, at, add: lines.filter((l) => l[0] === '+').length, del: lines.filter((l) => l[0] === '-').length, hunks: shown, more: secret ? 0 : Math.max(0, lines.length - MAX_LINES) });
    };
    if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(name)) {
      const kind = name === 'Write' && (result?.type === 'create' || result?.type == null) ? 'created' : 'changed';
      add(input.file_path || input.notebook_path || result?.filePath, kind, hunksOf(name === 'NotebookEdit' ? { new_string: input.new_source } : input, result));
    } else if (result?.bashEditDiff && Array.isArray(result.bashEditDiff.files) && !result.bashEditDiff.skipped) {
      for (const f of result.bashEditDiff.files.slice(0, 10)) {
        add(f?.filePath, f?.deleted ? 'deleted' : f?.created ? 'created' : 'changed', (Array.isArray(f?.hunks) ? f.hunks : []).filter((h) => Array.isArray(h?.lines)).map((h) => ({ at: Number(h.newStart) || 1, lines: h.lines.map(String) })));
      }
    }
    if (!news.length) return [];
    this.changes = [...this.changes, ...news].slice(-KEEP_CHANGES);
    this.onNews({ changes: news });
    return news;
  }
}

module.exports = { Activity, looksSecret };
