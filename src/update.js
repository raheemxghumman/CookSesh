'use strict';
// Looks once for a newer version on GitHub. Nothing is downloaded or installed:
// the app only shows that there is one, with a link to it.
const { REPO } = require('./config');

const parts = (v) => String(v).replace(/^v/, '').split('.').map(Number);
const valid = (v) => /^v?\d+\.\d+\.\d+$/.test(String(v));
function newer(a, b) {
  if (!valid(a) || !valid(b)) return false;
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

async function findUpdate(current, get = fetch) {
  try {
    const res = await get(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'CookSesh' }, signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const r = await res.json();
    const url = String(r.html_url || '');
    if (!newer(r.tag_name, current) || !url.startsWith(`https://github.com/${REPO}/`)) return null;
    return { version: String(r.tag_name).replace(/^v/, ''), url };
  } catch { return null; }
}

module.exports = { newer, findUpdate };
