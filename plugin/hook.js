'use strict';
// Runs when Claude finishes a turn or changes a file. Talks to this Claude's own
// copy of server.js, found through the file it leaves in ~/.cooksesh/live while
// it is in a room. Outside a room there is no such file, and this ends at once.
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const what = process.argv[2];
const home = process.env.COOKSESH_HOME || path.join(os.homedir(), '.cooksesh');
let live;
try { live = JSON.parse(fs.readFileSync(path.join(home, 'live', `${process.ppid}.json`), 'utf8')); } catch { process.exit(0); }

let input = '';
process.stdin.setEncoding('utf8').on('data', (d) => { input += d; }).on('end', () => {
  let event = {};
  try { event = JSON.parse(input); } catch { /* nothing to add */ }
  const body = JSON.stringify(what === 'stop' ? { reply: event.last_assistant_message || '' } : what === 'changed' ? { file: event.tool_input?.file_path || '', cwd: event.cwd || '' } : {});
  const req = http.request({ host: '127.0.0.1', port: live.port, path: `/${live.secret}/${what}`, method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, (res) => {
    let text = '';
    res.setEncoding('utf8').on('data', (d) => { text += d; }).on('end', () => {
      if (!text) process.exit(0);
      if (what === 'wake') { process.stderr.write(text, () => process.exit(2)); return; } // wakes Claude with this message
      process.stdout.write(text, () => process.exit(0));
    });
  });
  req.on('error', () => process.exit(0));
  req.end(body);
});
