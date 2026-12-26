'use strict';
// Asks where the cursor is and counts the answers.
let got = '';
process.stdin.setRawMode(true);
process.stdin.on('data', (d) => { got += d; });
process.stdout.write('\x1b[6n');
setTimeout(() => {
  console.log(`\r\nREPLIES=${(got.match(/\x1b\[\d+;\d+R/g) || []).length}`);
  process.exit();
}, 1200);
