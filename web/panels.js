'use strict';
// The side panels both the host window and the guest page show: Claude's
// replies and changes, shared files, and the talk between Claudes. `actions`
// says what this viewer can do; a guest simply has fewer of them.
/* global $, el, icon, button, avatar, toast */

const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const span_ = (ms) => { const s = Math.round(ms / 1000); return s < 90 ? `${s} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.round(s / 360) / 10} h`; };
const tokens_ = (n) => (n < 1000 ? `${n}` : n < 1e6 ? `${Math.round(n / 1000)}K` : `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)}M`);
const money_ = (t) => `$${t.cost.toFixed(2)}${t.more ? '+' : ''}`;
const when_ = (t) => (t - Date.now() < 20 * 3600_000 ? clock(t) : new Date(t).toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' }));
const size_ = (n) => (n < 1000 ? `${n} B` : n < 1e6 ? `${Math.round(n / 1e3)} KB` : n < 1e9 ? `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB` : `${(n / 1e9).toFixed(1)} GB`);

// Claude writes Markdown. This shows the common parts of it, built piece by
// piece as elements, so nothing in a reply can act as page code.
function markdown(text, openLink) {
  const inline = (s) => s.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\(https?:\/\/[^)\s]+\)|https?:\/\/[^\s<>"'`)]+)/g).filter(Boolean).map((p) => {
    if (/^`[^`]+`$/.test(p)) return el('code', { textContent: p.slice(1, -1) });
    if (/^\*\*.+\*\*$/.test(p)) return el('b', { textContent: p.slice(2, -2) });
    const link = p.match(/^\[(.+)\]\((https?:\/\/.+)\)$/) || (/^https?:\/\//.test(p) && [0, p, p]);
    if (link) return el('a', { href: link[2], textContent: link[1], target: '_blank', rel: 'noopener noreferrer', onclick: (e) => { e.preventDefault(); openLink(link[2]); } });
    return p;
  });
  const out = el('div', { className: 'md' });
  const lines = text.split('\n');
  let list = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const fence = l.match(/^\s*(```|~~~)/);
    if (fence) {
      const code = [];
      while (++i < lines.length && !lines[i].trim().startsWith(fence[1])) code.push(lines[i]);
      out.append(el('pre', { textContent: code.join('\n') }));
      list = null;
    } else if (/^\s*\|.*\|\s*$/.test(l)) {
      const rows = [];
      for (; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) rows.push(lines[i].trim().slice(1, -1).split('|').map((c) => c.trim()));
      i--;
      const real = rows.filter((r) => !r.every((c) => /^:?-+:?$/.test(c)));
      out.append(el('div', { className: 'table' }, el('table', {}, ...real.map((r, n) => el('tr', {}, ...r.map((c) => el(n || real.length === rows.length ? 'td' : 'th', {}, ...inline(c))))))));
      list = null;
    } else if (/^\s*([-*+]|\d+[.)])\s+/.test(l)) {
      const ordered = /^\s*\d/.test(l);
      if (!list || (list.tagName === 'OL') !== ordered) { list = el(ordered ? 'ol' : 'ul'); if (ordered) list.start = parseInt(l.trim(), 10); out.append(list); }
      const item = el('li', {}, ...inline(l.replace(/^\s*([-*+]|\d+[.)])\s+/, '')));
      if (/^\s{2,}/.test(l)) item.className = 'deep';
      list.append(item);
    } else if (!l.trim()) { list = lines[i + 1] && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i + 1]) ? list : null;
    } else if (/^#{1,6}\s/.test(l)) { out.append(el('h4', {}, ...inline(l.replace(/^#+\s+/, '')))); list = null;
    } else if (/^\s*(-{3,}|\*{3,})\s*$/.test(l)) { out.append(el('hr')); list = null;
    } else {
      const part = [l.replace(/^>\s?/, '')];
      while (i + 1 < lines.length && lines[i + 1].trim() && !/^(\s*([-*+]|\d+[.)])\s|#{1,6}\s|\s*(```|~~~)|\s*\|)/.test(lines[i + 1])) part.push(lines[++i].replace(/^>\s?/, ''));
      out.append(el(/^>/.test(l) ? 'blockquote' : 'p', {}, ...inline(part.join('\n'))));
      list = null;
    }
  }
  return out;
}

class Panels {
  // actions: { host, openLink, copy(text), download(file), ... } plus the host's own
  constructor(actions) {
    Object.assign(this, { actions, turns: new Map(), changes: new Map(), talk: new Map(), open: new Set(), state: null, view: 'replies', seenFiles: null, drawn: new Map() });
    document.querySelectorAll('[data-view-of=work]').forEach((b) => b.addEventListener('click', () => this.show(b.value)));
  }
  show(view) { this.view = view; this.work(); }
  clear() { for (const m of [this.turns, this.changes, this.talk, this.open, this.drawn]) m.clear(); this.state = null; this.seenFiles = null; }

  // ---------- news from the room ----------

  feed(m) {
    if (!m) return;
    for (const [name, max] of [['turns', 40], ['changes', 80], ['talk', 80]]) {
      if (m.all) this[name].clear();
      for (const x of m[name] || []) this[name].set(x.id, x);
      while (this[name].size > max) this[name].delete(this[name].keys().next().value);
    }
    if (m.all || m.turns || m.changes) this.work();
    if (m.all || m.talk) this.claudes();
  }
  update(state) {
    this.state = state;
    this.files();
    this.claudes();
    this.work();
  }
  lastReply() { return [...this.turns.values()].reverse().find((t) => t.reply)?.reply || ''; }
  copyLast() {
    const text = this.lastReply();
    if (!text) { toast("Claude hasn't finished a reply since you're here."); return; }
    this.actions.copy(text);
    toast("Copied Claude's last reply.");
  }
  // Rebuilds a part only when what it shows has changed, and keeps the reader's place.
  _draw(id, data, build) {
    const node = $(id);
    const key = JSON.stringify(data);
    if (!node || this.drawn.get(id) === key) return;
    this.drawn.set(id, key);
    const pane = node.closest('.pane');
    const at = pane?.scrollTop;
    node.replaceChildren(...build().filter(Boolean));
    if (pane) pane.scrollTop = at;
  }
  _toggle(id, redraw) { if (!this.open.delete(id)) this.open.add(id); redraw(); }

  // ---------- replies and changes ----------

  work() {
    document.querySelectorAll('[data-view-of=work]').forEach((b) => { b.classList.toggle('on', b.value === this.view); b.setAttribute('aria-pressed', b.value === this.view); });
    document.querySelectorAll('[data-for-view]').forEach((n) => { n.hidden = n.dataset.forView !== this.view; });
    this._chip();
    if (this.view === 'usage') { this._draw('work', ['usage', this.state?.usage, this.state?.shareUsage], () => this._usage(this.state?.usage)); return; }
    const list = this.view === 'replies' ? [...this.turns.values()].reverse() : [...this.changes.values()].reverse();
    this._draw('work', [this.view, list, [...this.open], this.state?.shareChanges], () => (this.view === 'replies' ? this._replies(list) : this._changes(list)));
  }
  _empty(name, title, text) { return el('div', { className: 'nobody' }, icon(name), el('strong', { textContent: title }), el('p', { textContent: text })); }
  _replies(list) {
    if (!list.length) return [this._empty('sparkles', 'No replies yet', "Each prompt and Claude's answer to it show up here, ready to copy.")];
    return list.map((t, i) => {
      const long = t.reply.length > 700 && i > 0;
      const open = !long || this.open.has(t.id);
      return el('article', { className: `turn${t.end ? '' : ' now'}` },
        el('div', { className: 'who' }, avatar(t.by), el('span', {}, el('b', { textContent: t.by }), el('small', { textContent: `${clock(t.at)}${t.end ? ` \u00b7 took ${span_(t.end - t.at)}` : ' \u00b7 Claude is on it'}` })),
          t.reply ? button('Copy', 'copy', () => { this.actions.copy(t.reply); toast('Copied.'); }, 'line') : null),
        t.prompt ? el('blockquote', { textContent: t.prompt.length > 400 && !this.open.has(t.id) ? `${t.prompt.slice(0, 400)}\u2026` : t.prompt }) : null,
        t.reply ? markdown(open ? t.reply : `${t.reply.slice(0, 500)}\u2026`, this.actions.openLink) : t.end ? el('p', { className: 'faint', textContent: 'Stopped before it finished.' }) : null,
        long || t.prompt.length > 400 ? button(this.open.has(t.id) ? 'Show less' : 'Show all', this.open.has(t.id) ? 'chevron-up' : 'chevron-down', () => this._toggle(t.id, () => this.work()), 'quiet') : null);
    });
  }
  _changes(list) {
    if (this.state && !this.state.shareChanges && !this.actions.host) return [this._empty('lock', 'Changes are private', "The host isn't sharing what changes in the files.")];
    if (!list.length) return [this._empty('file-diff', 'No changes yet', 'When Claude writes or edits a file, you can read what changed here.')];
    return list.map((c) => {
      const open = this.open.has(c.id);
      return el('article', { className: 'change' },
        el('button', { type: 'button', className: 'change-head', ariaExpanded: open, onclick: () => this._toggle(c.id, () => this.work()) }, icon(open ? 'chevron-up' : 'chevron-down'),
          el('span', { className: 'path', title: c.file }, el('b', { textContent: c.file.split('/').at(-1) }), el('small', { textContent: `${c.file.includes('/') ? `${c.file.split('/').slice(0, -1).join('/')} \u00b7 ` : ''}${c.kind} ${clock(c.at)}` })),
          el('span', { className: 'plus', textContent: `+${c.add}` }), el('span', { className: 'minus', textContent: `\u2212${c.del}` })),
        open ? (c.secret ? el('p', { className: 'faint', textContent: 'This file may hold passwords or keys, so its contents stay hidden.' })
          : el('div', { className: 'diff', tabIndex: 0 }, ...c.hunks.flatMap((h) => [h.at ? el('div', { className: 'at', textContent: `Line ${h.at}` }) : null, ...h.lines.map((l) => el('div', { className: l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : '', textContent: l || ' ' }))]).filter(Boolean),
            c.more ? el('div', { className: 'at', textContent: `${c.more} more lines` }) : '')) : null);
    });
  }

  // ---------- plan, limits and cost ----------

  _chip() {
    const chip = $('usage-chip');
    const u = this.state?.usage;
    const tight = u && [...u.limits].sort((a, b) => b.used - a.used)[0];
    const text = u ? [tight ? `${100 - tight.used}% left` : '', u.chat ? money_(u.chat) : ''].filter(Boolean).join(' \u00b7 ') : '';
    chip.hidden = !text;
    chip.querySelector('span:last-child').textContent = text;
  }
  _usage(u) {
    const { host } = this.actions;
    if (!host && this.state && !this.state.shareUsage) return [this._empty('lock', 'Usage is private', "The host isn't sharing their plan, limits and cost.")];
    if (!u) return [this._empty('gauge', 'No figures yet', 'The plan, what is left of its limits and the cost show up here once Claude Code runs.')];
    const covered = u.plan && !u.plan.api;
    const row = (name, t, extra) => (t ? el('div', { className: 'spent' }, el('span', {}, el('b', { textContent: name }), el('small', { textContent: extra })), el('strong', { textContent: money_(t) }),
      el('small', { className: 'tokens', textContent: `${tokens_(t.input + t.output + t.cached)} tokens: ${tokens_(t.input)} in, ${tokens_(t.cached)} cached, ${tokens_(t.output)} out` })) : null);
    return [
      u.plan ? el('div', { className: 'plan' }, el('small', { textContent: host ? 'Your Claude plan' : "The host's Claude plan" }), el('strong', { textContent: u.plan.name }), u.plan.price ? el('span', { textContent: `$${u.plan.price} a month` }) : null) : null,
      ...u.limits.map((l) => el('div', { className: `limit${l.used >= 80 ? ' tight' : ''}` }, el('span', {}, el('b', { textContent: l.name === 'Week' ? 'This week' : 'These 5 hours' }), el('strong', { textContent: `${100 - l.used}% left` })),
        el('div', { className: 'meter', role: 'meter', ariaLabel: `${l.name}, used`, ariaValueMin: 0, ariaValueMax: 100, ariaValueNow: l.used }, el('i', { style: `width:${l.used}%` })),
        el('small', { textContent: `${l.used}% used${l.resets ? `, resets ${when_(l.resets)}` : ''}${Date.now() - l.at > 15 * 60_000 ? `. As of ${clock(l.at)}` : ''}` }))),
      u.limits.length || !covered ? null : el('p', { className: 'faint', textContent: 'Claude Code has not reported the limits yet. They come with an answer.' }),
      row('This chat', u.chat, 'with its subagents'), row('This project', u.project, u.project?.since ? `since ${new Date(u.project.since).toLocaleDateString([], { month: 'long', day: 'numeric' })}` : 'all chats'),
      u.chat ? el('p', { className: 'faint', textContent: covered ? 'An estimate at API prices. The plan covers it, so it is not a bill.' : 'An estimate at API prices.' }) : null,
    ];
  }

  // ---------- files and live preview ----------

  files() {
    const s = this.state;
    if (!s) return;
    const { actions } = this;
    this._draw('files', [s.files, s.preview], () => [
      ...(s.preview && !actions.host ? [el('div', { className: 'ask-card' }, el('b', { textContent: 'Live preview' }), el('small', { textContent: `The page running on the host's computer, port ${s.preview.port}.` }), button('Open the preview', 'external-link', () => actions.openLink(s.preview.url), 'primary'))] : []),
      ...s.files.map((f) => el('div', { className: 'file' }, icon('file'), el('span', { className: 'path', title: f.name }, el('b', { textContent: f.name }), el('small', { textContent: `${size_(f.size)} \u00b7 ${clock(f.at)}` })),
        actions.host ? el('button', { type: 'button', className: 'remove', title: `Stop sharing ${f.name}`, ariaLabel: `Stop sharing ${f.name}`, onclick: () => actions.removeFile(f.id) }, icon('x')) : button('Download', 'download', () => actions.download(f), 'line'))),
      s.files.length || (s.preview && !actions.host) ? null : this._empty('folder', 'Nothing shared yet', actions.host ? 'Add a file and your guests can download it. They only ever see what you add.' : 'Files the host shares show up here to download.'),
    ]);
    const ids = s.files.map((f) => f.id + f.at);
    const fresh = this.seenFiles && ids.some((id) => !this.seenFiles.has(id));
    this.seenFiles = new Set(ids);
    if (fresh && !actions.host) { actions.badge?.('files'); toast(`${s.files[0].name} is ready to download.`); }
  }

  // ---------- Claude to Claude ----------

  claudes() {
    const s = this.state;
    if (!s) return;
    const { actions } = this;
    const { list, paused, held } = s.claudes;
    const talk = [...this.talk.values()];
    const review = actions.host ? talk.filter((m) => m.state === 'review') : [];
    actions.review?.(review.length + (held ? 1 : 0));
    this._draw('claudes', [list, paused, held, review.map((m) => m.id)], () => [
      ...(held ? [el('div', { className: 'ask-card' }, el('b', { textContent: 'The Claudes have talked for a while' }), el('small', { textContent: actions.host ? 'Have a look below. They wait until you let them go on.' : 'They wait until the host lets them go on.' }), actions.host ? button('Let them go on', 'play', () => actions.room('claudesGoOn'), 'primary') : null)] : []),
      ...review.map((m) => el('div', { className: 'ask-card' }, el('b', { textContent: `${m.fromName} asks your Claude` }), el('blockquote', { textContent: m.text, tabIndex: 0 }),
        el('div', { className: 'row' }, button('Pass it on', 'check', () => actions.room('decideMessage', m.id, true), 'primary'), button('Refuse', null, () => actions.room('decideMessage', m.id, false), 'line')))),
      ...list.map((c) => el('div', { className: `person${c.connected ? '' : ' away'}` },
        el('div', { className: 'who' }, el('span', { className: 'avatar bot' }, icon('bot')), el('span', {}, el('b', { textContent: c.name }), el('small', { textContent: c.connected ? c.task || (c.host ? 'In this terminal' : 'Connected') : c.host ? 'Not running' : 'Reconnecting' })),
          actions.host && !c.host ? el('button', { type: 'button', className: 'remove', title: `Disconnect ${c.name}`, ariaLabel: `Disconnect ${c.name}`, onclick: () => actions.room('removeClaude', c.id) }, icon('log-out')) : null),
        c.files.length ? el('small', { className: 'in-files', textContent: `In ${c.files.join(', ')}` }) : null,
        actions.host && !c.host ? el('label', { className: 'switch' }, el('span', {}, 'Pass on without asking me'), el('input', { type: 'checkbox', role: 'switch', checked: c.auto, onchange: (e) => actions.room('setClaudeAuto', c.id, e.target.checked) })) : null)),
      actions.host && list.length > 1 ? button(paused ? 'Let the Claudes talk' : 'Pause the talk', paused ? 'play' : 'pause', () => actions.room('setClaudesPaused', !paused), 'line') : null,
    ]);
    $('connect-claude').open = $('connect-claude').open && list.length < 2;
    this._draw('talk', [talk, list.length], () => (talk.length ? [el('h3', { className: 'label', textContent: 'What they said' }), ...talk.map((m) => el('div', { className: `said${m.from === 'host' ? ' from-host' : ''}` },
      el('small', {}, el('b', { textContent: m.fromName }), ` to ${m.toName} \u00b7 ${clock(m.at)}${{ review: ' \u00b7 waits for the host', held: ' \u00b7 on hold', sent: ' \u00b7 on its way', refused: ' \u00b7 not passed on' }[m.state] || ''}`), markdown(m.text, actions.openLink)))] : []));
    this._draw('notes', [s.notes], () => (s.notes.length ? s.notes.map((n) => el('div', { className: 'note' }, el('p', { textContent: n.text }), el('small', { textContent: n.by }),
      actions.host ? el('button', { type: 'button', className: 'remove', title: 'Take this note off the board', ariaLabel: 'Take this note off the board', onclick: () => actions.room('dropNote', n.id) }, icon('x')) : null)) : [el('p', { className: 'faint', textContent: 'Decisions and agreements, for every person and Claude in the room.' })]));
  }
}
