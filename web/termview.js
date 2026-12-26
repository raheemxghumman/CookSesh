'use strict';
// The terminal picture, used by the host window, the detached window and the guest page.
/* global Terminal, WebglAddon, Unicode11Addon, SearchAddon, el, button, hueOf */
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const SCROLLBAR = 14;
const PING_MS = 4200;

const TERM_THEME = {
  background: '#191a1e', foreground: '#d6d6da', cursor: '#ff8951', cursorAccent: '#191a1e',
  selectionBackground: '#3a5f8a', selectionInactiveBackground: '#30435a',
  black: '#0c0c0c', red: '#c50f1f', green: '#13a10e', yellow: '#c19c00',
  blue: '#0037da', magenta: '#881798', cyan: '#3a96dd', white: '#cccccc',
  brightBlack: '#767676', brightRed: '#e74856', brightGreen: '#16c60c', brightYellow: '#f9f1a5',
  brightBlue: '#3b78ff', brightMagenta: '#b4009e', brightCyan: '#61d6d6', brightWhite: '#f2f2f2',
};
const FOUND = {
  matchBackground: '#5d4a12', matchBorder: '#8a6f1d', matchOverviewRuler: '#c19c00',
  activeMatchBackground: '#c4521c', activeMatchBorder: '#ff8951', activeMatchColorOverviewRuler: '#ff8951',
};

class TermView {
  constructor(box, { onInput, openLink, onSnapshot, onPoint, fontSize = 15 }) {
    this.box = box; // the space available
    this.frame = document.createElement('div'); // the terminal itself, centred in it
    this.frame.className = 'term-frame';
    this.marks = el('div', { className: 'pings' }); // where people are pointing
    box.append(this.frame);
    this.onInput = onInput;
    this.onSnapshot = onSnapshot;
    this.onPoint = onPoint;
    this.claude = false;
    this.pings = [];
    this.term = new Terminal({
      cols: 80, rows: 24, fontSize, scrollback: 5000, allowProposedApi: true, theme: TERM_THEME,
      fontFamily: '"Cascadia Mono", Consolas, Menlo, monospace', fontWeightBold: '700',
      cursorBlink: true, customGlyphs: true, rescaleOverlappingGlyphs: true,
      altClickMovesCursor: false, // Alt+click points at a spot instead
      linkHandler: { activate: (_e, uri) => { if (/^https?:\/\//i.test(uri)) openLink(uri); } },
    });
    this.term.loadAddon(new Unicode11Addon.Unicode11Addon());
    this.term.unicode.activeVersion = '11';
    this.search = new SearchAddon.SearchAddon();
    this.term.loadAddon(this.search);
    this._stayQuiet();
    this.term.onData((d) => { if (d !== '\x1b[I' && d !== '\x1b[O') this.onInput(d); });
    this.term.onBinary((d) => this.onInput(d));
    this.term.attachCustomKeyEventHandler((e) => this._onKey(e));
    this.term.onRender(() => this._placePings());
    this.term.onScroll(() => this._placePings());
    // Alt+click, or one click after "Point", marks a spot for everyone.
    box.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || !(e.altKey || this.pointing) || !this.onPoint) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const spot = this._cellAt(e);
      this.setPointing(false);
      if (spot) this.onPoint(spot.x, spot.y);
    }, true);
  }

  async open() {
    // Every font file must be in before the first letter is measured.
    await Promise.all([...document.fonts].map((f) => f.load().catch(() => {})));
    this.term.open(this.frame);
    this.frame.append(this.marks);
    try {
      const gl = new WebglAddon.WebglAddon();
      gl.onContextLoss(() => gl.dispose());
      this.term.loadAddon(gl);
    } catch { /* falls back to the built-in renderer */ }
  }

  // The app's own copy of the terminal answers the program's questions. If each
  // viewer answered too, the replies would land in the program as typed text.
  _stayQuiet() {
    const p = this.term.parser;
    const swallow = () => true;
    for (const id of [
      { final: 'c' }, { prefix: '>', final: 'c' }, { prefix: '=', final: 'c' },
      { final: 'n' }, { prefix: '?', final: 'n' },
      { intermediates: '$', final: 'p' }, { prefix: '?', intermediates: '$', final: 'p' },
      { prefix: '>', final: 'q' }, { final: 't' }, { prefix: '?', final: 'u' },
    ]) p.registerCsiHandler(id, swallow);
    p.registerDcsHandler({ intermediates: '$', final: 'q' }, swallow);
    for (const code of [4, 10, 11, 12]) p.registerOscHandler(code, (d) => d.includes('?'));
  }

  _onKey(e) {
    const key = e.key.toLowerCase();
    if (key === 'f' && !e.altKey && ((e.ctrlKey && e.shiftKey) || (IS_MAC && e.metaKey))) {
      if (e.type === 'keydown') this.onFind?.();
      e.preventDefault();
      return false;
    }
    if (e.key === 'Enter' && e.shiftKey && !e.ctrlKey && !e.altKey && this.claude) {
      if (e.type === 'keydown') this.onInput('\x1b\r'); // new line in Claude's box
      e.preventDefault();
      return false;
    }
    if (!IS_MAC && e.ctrlKey && !e.altKey) {
      if (key === 'v') return false; // let the browser paste
      if (key === 'c' && (e.shiftKey || this.term.hasSelection())) {
        if (e.type === 'keydown' && this.term.hasSelection()) {
          navigator.clipboard.writeText(this.term.getSelection()).catch(() => {});
          this.term.clearSelection();
        }
        e.preventDefault();
        return false;
      }
    }
    return true;
  }

  // Messages are applied strictly in order; a resize waits for the text before it.
  handle(m, done) {
    const t = this.term;
    if (m.t === 'o') {
      t.write(m.d, done);
    } else if (m.t === 'r') {
      t.write('', () => { t.resize(m.cols, m.rows); this.onGrid?.(); });
    } else if (m.t === 'snap') {
      if (m.windowsPty) t.options.windowsPty = m.windowsPty;
      t.write('', () => { t.reset(); t.resize(m.cols, m.rows); this.onGrid?.(); });
      t.write(m.d, () => { done?.(); this.onSnapshot?.(); });
    }
  }

  cell() {
    return this.term._core._renderService.dimensions.css.cell;
  }

  _sizeFrame() {
    const { width, height } = this.cell();
    this.frame.style.width = `${Math.ceil(width * this.term.cols) + SCROLLBAR}px`;
    this.frame.style.height = `${Math.ceil(height * this.term.rows)}px`;
    this._placePings();
  }

  // Host: how many columns and rows fit at the chosen text size.
  gridThatFits() {
    const { width, height } = this.cell();
    const w = this.box.clientWidth - SCROLLBAR;
    const h = this.box.clientHeight;
    if (!width || !height || w < 100 || h < 60) return null;
    return { cols: Math.floor(w / width), rows: Math.floor(h / height) };
  }

  // Guest: the largest text size at which the host's whole grid fits here.
  fitText() {
    const w = this.box.clientWidth - SCROLLBAR;
    const h = this.box.clientHeight;
    if (w < 50 || h < 50) return;
    const { cols, rows } = this.term;
    const fits = (size) => {
      this.term.options.fontSize = size;
      const c = this.cell();
      return c.width * cols <= w && c.height * rows <= h;
    };
    const c = this.cell();
    const ratio = Math.min(w / (c.width * cols), h / (c.height * rows));
    const limit = (n) => Math.max(3, Math.min(48, Math.round(n * 4) / 4));
    let size = limit(this.term.options.fontSize * ratio);
    while (size > 3 && !fits(size)) size -= 0.25;
    while (size < 48 && fits(size + 0.25)) size += 0.25;
    this.fitSize = size;
    fits(limit(size * (this.zoom || 1))); // each viewer may zoom on their own
    this._sizeFrame();
  }

  // ---------- pointing ----------
  // A spot is a column and a row counted from the top of the live screen
  // (negative rows are further up in the history), so it means the same line
  // for everyone, whatever each of them has scrolled to.

  setPointing(on) {
    this.pointing = !!on;
    this.box.classList.toggle('pointing', this.pointing);
    this.onPointing?.(this.pointing);
  }
  _cellAt(e) {
    const r = this.frame.querySelector('.xterm-screen').getBoundingClientRect();
    const { width, height } = this.cell();
    const col = Math.floor((e.clientX - r.left) / width);
    const row = Math.floor((e.clientY - r.top) / height);
    if (!(col >= 0 && col < this.term.cols && row >= 0 && row < this.term.rows)) return null;
    const b = this.term.buffer.active;
    return { x: col, y: b.viewportY + row - b.baseY };
  }
  point({ x, y, name }) {
    const b = this.term.buffer.active;
    const line = b.baseY + y;
    if (line < 0) return; // scrolled out of this viewer's memory
    const node = el('div', { className: `ping${x > this.term.cols - 14 ? ' flip' : ''}` }, el('i'), el('b', { textContent: name }));
    node.style.setProperty('--hue', hueOf(name));
    const ping = { x, line, node };
    this.pings.push(ping);
    this.marks.append(node);
    // Bring it into view for someone reading further up or down.
    if (line < b.viewportY || line >= b.viewportY + this.term.rows) this.term.scrollToLine(Math.max(0, line - Math.floor(this.term.rows / 2)));
    this._placePings();
    setTimeout(() => { node.remove(); this.pings = this.pings.filter((p) => p !== ping); }, PING_MS);
  }
  _placePings() {
    if (!this.pings.length) return;
    const { width, height } = this.cell();
    const top = this.term.buffer.active.viewportY;
    for (const p of this.pings) {
      const row = p.line - top;
      p.node.hidden = row < 0 || row >= this.term.rows;
      p.node.style.transform = `translate(${(p.x + 0.5) * width}px, ${(row + 0.5) * height}px)`;
    }
  }

  // ---------- find ----------

  find(text, back = false) {
    if (!text) { this.search.clearDecorations(); return false; }
    return this.search[back ? 'findPrevious' : 'findNext'](text, { decorations: FOUND });
  }
}

// The find box: built once, shown over the terminal's top right corner.
function findBar(wrap, view) {
  const input = el('input', { type: 'text', placeholder: 'Find in the terminal', ariaLabel: 'Find in the terminal', spellcheck: false });
  const count = el('span', { className: 'find-count' });
  const go = (back) => { if (!view.find(input.value, back) && input.value) count.textContent = 'Nothing'; };
  const close = () => { bar.hidden = true; view.find(''); count.textContent = ''; view.term.focus(); };
  const prev = button('', 'chevron-up', () => go(true));
  const next = button('', 'chevron-down', () => go(false));
  const shut = button('', 'x', close);
  [[prev, 'Previous match'], [next, 'Next match'], [shut, 'Close']].forEach(([b, label]) => { b.title = label; b.ariaLabel = label; });
  const bar = el('div', { className: 'find', hidden: true }, input, count, prev, next, shut);
  wrap.append(bar);
  view.search.onDidChangeResults(({ resultIndex, resultCount }) => { count.textContent = !input.value ? '' : resultCount ? `${resultIndex + 1} of ${resultCount}` : 'Nothing'; });
  input.addEventListener('input', () => { if (!input.value) { view.find(''); count.textContent = ''; } else go(false); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); go(e.shiftKey); }
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    e.stopPropagation(); // typing here is not typing in the terminal
  });
  const open = () => { if (!bar.hidden && document.activeElement === input) { close(); return; } bar.hidden = false; input.focus(); input.select(); if (input.value) go(false); };
  view.onFind = open;
  return open;
}
