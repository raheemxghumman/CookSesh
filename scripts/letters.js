'use strict';
// Turns the headline font into 3D letter outlines (shared/letters.json), so
// nothing has to parse a font in the browser. Run again only to change LETTERS.
const fs = require('fs');
const path = require('path');
const woff2 = require('wawoff2');

const LETTERS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ{}<>/;$#_*&=+!?()-.';
const root = path.join(__dirname, '..');

(async () => {
  const opentype = await import('opentype.js');
  const ttf = await woff2.decompress(fs.readFileSync(path.join(root, 'node_modules/@fontsource/bagel-fat-one/files/bagel-fat-one-latin-400-normal.woff2')));
  const face = (opentype.parse ?? opentype.default.parse)(ttf.buffer.slice(ttf.byteOffset, ttf.byteOffset + ttf.length));
  const scale = 100_000 / (face.unitsPerEm * 72); // the format three.js reads
  const round = (n) => Math.round(n * scale);
  const glyphs = {};
  for (const c of LETTERS) {
    const g = face.charToGlyph(c);
    glyphs[c] = {
      ha: round(g.advanceWidth), x_min: round(g.xMin), x_max: round(g.xMax),
      o: g.path.commands.map((p) => [p.type.toLowerCase() === 'c' ? 'b' : p.type.toLowerCase(), p.x, p.y, p.x1, p.y1, p.x2, p.y2]
        .filter((v) => v !== undefined).map((v) => (typeof v === 'number' ? round(v) : v)).join(' ')).join(' '),
    };
  }
  fs.writeFileSync(path.join(root, 'shared', 'letters.json'), JSON.stringify({
    glyphs, familyName: 'Bagel Fat One', ascender: round(face.ascender), descender: round(face.descender), underlinePosition: 0, underlineThickness: 0,
    boundingBox: { xMin: 0, xMax: 1000, yMin: 0, yMax: 1000 }, resolution: 1000, original_font_information: {},
  }));
  console.log(`letters: ${Object.keys(glyphs).length}`);
})();
