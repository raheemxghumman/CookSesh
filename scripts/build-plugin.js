'use strict';
// Puts the Claude Code plugin into one file, plugin/server.js, which needs
// nothing but Node.js. That file is part of the repository, because Claude Code
// installs plugins straight from it. Run after changing plugin-src or shared.
const path = require('path');
const root = path.join(__dirname, '..');
require('esbuild').buildSync({
  entryPoints: [path.join(root, 'plugin-src', 'server.js')], outfile: path.join(root, 'plugin', 'server.js'),
  bundle: true, platform: 'node', target: 'node20', format: 'cjs', legalComments: 'eof', logLevel: 'warning', external: ['bufferutil', 'utf-8-validate'],
  define: {}, banner: { js: '// Built from plugin-src/server.js by scripts/build-plugin.js. Change it there.' },
});
console.log('plugin/server.js is ready');
