'use strict';
// The host's own terminal: used in the app window and in the detached window.
/* global TermView, findBar, floatUp, el, app */
class HostTerm {
  constructor(box, { claude, fontSize, onFont, attached = false }) {
    // A window that is open elsewhere keeps its own size; the picture is scaled to fit here.
    Object.assign(this, { box, fontSize, onFont, attached, live: false, last: '' });
    box.replaceChildren();
    this.view = new TermView(box, {
      fontSize, onInput: (d) => app.input(d), openLink: (u) => app.openLink(u), onPoint: (x, y) => app.room('hostPing', x, y),
    });
    this.view.claude = claude;
    this.view.onGrid = () => (attached ? this.view.fitText() : this.view._sizeFrame());
    const wrap = box.parentElement;
    wrap.querySelectorAll('.find, .floats').forEach((n) => n.remove()); // from the session before
    this.floats = el('div', { className: 'floats' });
    wrap.append(this.floats);
    this.find = findBar(wrap, this.view);
    this.watch = new ResizeObserver(() => this.refit());
    this.watch.observe(box);
    // Right-click like a command prompt: copy the selection, or paste.
    box.oncontextmenu = async (e) => {
      e.preventDefault();
      const { term } = this.view;
      if (term.hasSelection()) { app.copy(term.getSelection()); term.clearSelection(); } else term.paste(await app.paste());
    };
    this.keys = (e) => {
      if (!e.ctrlKey || e.altKey || !this.live) return;
      const step = { '+': 1, '=': 1, '-': -1 }[e.key];
      if (!step && e.key !== '0') return;
      e.preventDefault();
      e.stopPropagation();
      this.setFont(step ? this.fontSize + step : 15);
    };
    window.addEventListener('keydown', this.keys, true);
  }
  // Resolves with the size the terminal should have here.
  async open() { await this.view.open(); this.onFont?.(this.fontSize); return this.grid(); }
  grid() {
    const g = this.view.gridThatFits() || { cols: 120, rows: 30 };
    this.last = `${g.cols}x${g.rows}`;
    return g;
  }
  handle(m) { const n = m.d?.length || 0; this.view.handle(m, n ? () => app.ack(n) : undefined); }
  refit() {
    if (!this.live) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.attached) { this.view.fitText(); return; }
      const g = this.view.gridThatFits();
      if (!g || !this.live || `${g.cols}x${g.rows}` === this.last) return;
      this.last = `${g.cols}x${g.rows}`;
      app.resize(g.cols, g.rows);
    }, 80);
  }
  setFont(n) {
    if (this.attached) return;
    this.fontSize = Math.max(8, Math.min(32, n));
    app.save({ fontSize: this.fontSize });
    this.onFont?.(this.fontSize);
    this.view.term.options.fontSize = this.fontSize;
    this.view._sizeFrame();
    this.refit();
  }
  point(m) { if (this.live) this.view.point(m); }
  react(m) { if (this.live) floatUp(this.floats, m); }
  focus() { this.view.term.focus(); }
  dispose() { this.live = false; this.watch.disconnect(); window.removeEventListener('keydown', this.keys, true); this.view.term.dispose(); }
}
