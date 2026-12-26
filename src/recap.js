'use strict';
// The session as one document: prompts, replies, changed files, notes and chat.
const when = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const took = (ms) => { const s = Math.round(ms / 1000); return s < 90 ? `${s} s` : `${Math.round(s / 60)} min`; };
// Replies are Markdown with headings of their own; keep them below ours.
const lower = (md) => { let code = false; return md.split('\n').map((l) => { if (/^\s*(```|~~~)/.test(l)) code = !code; return !code && /^#{1,4} /.test(l) ? `###${l}` : l; }).join('\n'); };
const quote = (t) => t.split('\n').map((l) => `> ${l}`).join('\n');

function recap({ title, startedAt, people, turns, changes, files, notes, talk, chat }) {
  const out = [`# ${title}`, '', `CookSesh on ${new Date(startedAt).toLocaleString([], { dateStyle: 'long', timeStyle: 'short' })}, with ${people.join(', ')}.`, ''];
  const byFile = new Map();
  for (const c of changes) { const f = byFile.get(c.file) || { add: 0, del: 0, kind: c.kind }; f.add += c.add; f.del += c.del; if (c.kind === 'deleted') f.kind = c.kind; byFile.set(c.file, f); }
  if (byFile.size) out.push('## Files Claude changed', '', ...[...byFile].map(([f, c]) => `- \`${f}\`: ${c.kind}, ${c.add} lines added, ${c.del} removed`), '');
  if (files.length) out.push('## Shared files', '', ...files.map((f) => `- ${f.name} (${f.by})`), '');
  if (notes.length) out.push('## Notes', '', ...notes.map((n) => `- ${n.text.replace(/\n/g, '\n  ')} (${n.by})`), '');
  if (turns.length) {
    out.push('## Prompts and replies', '');
    for (const t of turns) out.push(`### ${t.by}, ${when(t.at)}`, '', quote(t.prompt || '(no text)'), '', t.reply ? lower(t.reply) : '_No reply was recorded._', '', ...(t.end ? [`_Took ${took(t.end - t.at)}._`, ''] : []));
  }
  if (talk.length) out.push('## What the Claudes said to each other', '', ...talk.map((m) => `**${m.fromName} to ${m.toName}, ${when(m.at)}**\n\n${quote(m.text)}\n`), '');
  const said = chat.filter((c) => !c.sys);
  if (said.length) out.push('## Chat', '', ...said.map((c) => `- **${c.name}:** ${c.text.replace(/\n/g, '\n  ')}`), '');
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

module.exports = { recap };
