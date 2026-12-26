'use strict';
// Stands in for Claude Code: the same input box and the same hook events, but
// nothing is sent anywhere. Usage: node fake-claude.js <hook url> <reply ms> [tools url]
// A prompt with "edit" in it reports a changed file; one with "offer" offers it.
const [url, ms, toolsUrl] = process.argv.slice(2);
const tell = (e) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session_id: '0b9d7a52-1111-4222-8333-444455556666', ...e }) });
let text = '';
let menu = false;
function draw() {
  const rule = '\u2500'.repeat(60);
  process.stdout.write(menu ? '\x1b[2J\x1b[HAllow this?\r\n\u276f 1. Yes' : `\x1b[2J\x1b[Hfake\r\n${rule}\r\n\u276f ${text}\r\n${rule}\r\n  hints\x1b[3;${3 + text.length}H`);
}
process.stdin.setRawMode(true);
process.stdin.setEncoding('utf8');
process.stdin.on('data', async (d) => {
  d = d.replace(/\x1b\[20[01]~/g, '');
  if (d === 'M' && !text) { menu = !menu; draw(); return; }
  if (d !== '\r') { text += d.replace(/\r/g, ''); draw(); return; }
  if (menu) { process.stdout.write('\r\nANSWERED THE MENU'); return; }
  const prompt = text;
  text = '';
  draw();
  if (!prompt) return;
  await tell({ hook_event_name: 'UserPromptSubmit', prompt });
  const file = require('path').join(process.cwd(), 'timer.js');
  if (/edit/i.test(prompt)) {
    require('fs').writeFileSync(file, 'const minutes = 9;\n');
    await tell({ hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: file }, tool_response: { structuredPatch: [{ newStart: 1, lines: ['-const minutes = 8;', '+const minutes = 9;', ' ', ' module.exports = { minutes };'] }] } });
  }
  if (/offer/i.test(prompt) && toolsUrl) await fetch(toolsUrl, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'offer_file', arguments: { path: file, why: 'The new timer' } } }) });
  setTimeout(() => tell({ hook_event_name: 'Stop', last_assistant_message: `Done. I changed **timer.js**:\n\n- The pasta timer now runs for \`9 minutes\`\n- It rings twice at the end\n\n\`\`\`js\nconst minutes = 9;\n\`\`\`\n\nYou asked: ${prompt.split('\n')[0].slice(0, 80)}` }), Number(ms));
});
draw();
