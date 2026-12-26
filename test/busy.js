'use strict';
// Draws the way Claude Code does: redraws a coloured block in place, with
// boxes, spinners and wide characters, and adapts when the size changes.
const out = process.stdout;
let n = 0;
let height = 0;
const spin = ['\u00b7', '\u2722', '\u2733', '\u2736', '\u273b', '\u273d'];
function draw() {
  const w = out.columns;
  const line = '\u2500'.repeat(w - 1);
  const rows = [
    `\x1b[38;2;217;119;87m${spin[n % spin.length]} Working\u2026\x1b[0m frame ${n}`,
    '\x1b[48;5;24m  selected row \u2705 \u4f60\u597d  \x1b[0m',
    `\x1b[2m${line}\x1b[0m`, `\u276f typed ${'x'.repeat(n % 30)}`, `\x1b[2m${line}\x1b[0m`,
  ];
  out.write(`\x1b[?2026h\x1b[?25l${height ? `\x1b[${height}A` : ''}\r\x1b[J${rows.join('\r\n')}\r\n\x1b[?25h\x1b[?2026l`);
  height = rows.length;
}
const timer = setInterval(() => {
  draw();
  if (++n > 90) { clearInterval(timer); console.log('FINISHED'); }
}, 40);
