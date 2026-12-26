'use strict';
// The host's Claude plan, how much of its limits is left, and what this chat and
// this project have used. Plan: `claude auth status`. Limits: what Claude Code
// hands to its status line. Tokens: Claude Code's own logs, priced as the API
// would (platform.claude.com/docs/en/about-claude/pricing). No login key is read.
const { exec } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Dollars per million tokens: [input, output, cache read]. A cache write costs
// 1.25 times the input for five minutes, twice the input for an hour.
const PRICES = [
  [/(fable|mythos)-5-2/, 8, 40, 0.2], [/(fable|mythos)-5-1/, 10, 50, 0.25], [/(fable|mythos)-5/, 10, 50, 1],
  [/opus-5-[56]/, 4, 20, 0.2], [/opus-(5|4-[5-8])(?!\d)/, 5, 25, 0.5], [/opus-4/, 15, 75, 1.5],
  [/sonnet-5-[56]/, 2, 10, 0.1], [/sonnet-5/, 2, 10, 0.2], [/sonnet-4/, 3, 15, 0.3],
  [/haiku-5-5/, 0.1, 0.5, 0.01], [/haiku-4-5/, 1, 5, 0.1],
];
const FAST = /(fable|mythos)-5-2|opus-5(-[56])?(?!-?\d)/;

// What one answer cost, or null for a model this version has no price for.
function priceOf(model, u) {
  const p = PRICES.find(([re]) => re.test(model));
  if (!p) return null;
  const [, input, output, read] = p;
  const [i, o, r, w] = [u.input_tokens, u.output_tokens, u.cache_read_input_tokens, u.cache_creation_input_tokens].map((n) => n || 0);
  const hour = Math.min(w, u.cache_creation?.ephemeral_1h_input_tokens || 0);
  let dollars = (i * input + o * output + r * read + hour * input * 2 + (w - hour) * input * 1.25) / 1e6;
  if (/haiku-5-5/.test(model) && i + r + w > 100_000) dollars *= 5;
  if (u.speed === 'fast' && FAST.test(model)) dollars *= 2;
  if (u.inference_geo === 'us') dollars *= 1.1;
  return dollars + (u.server_tool_use?.web_search_requests || 0) * 0.01;
}

const claudeDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const json = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const configFile = () => (process.env.CLAUDE_CONFIG_DIR ? path.join(process.env.CLAUDE_CONFIG_DIR, '.claude.json') : path.join(os.homedir(), '.claude.json'));

// ---------- tokens and cost, from the logs ----------

// One project's folder of logs. Only what was added since the last look is read.
class Ledger {
  constructor(dir) { Object.assign(this, { dir, files: new Map() }); }
  async _list() {
    const out = [];
    const walk = async (dir, session, depth) => {
      for (const e of await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [])) {
        const full = path.join(dir, e.name);
        if (e.isFile() && e.name.endsWith('.jsonl')) out.push({ file: full, session: session || e.name.slice(0, -6) });
        else if (e.isDirectory() && depth < 4 && (session ? depth > 1 || e.name === 'subagents' : /^[0-9a-f-]{36}$/.test(e.name))) await walk(full, session || e.name, depth + 1);
      }
    };
    await walk(this.dir, null, 0);
    return out;
  }
  async read() {
    for (const { file, session } of await this._list()) {
      const { size } = await fs.promises.stat(file).catch(() => ({ size: 0 }));
      let f = this.files.get(file);
      if (!f || size < f.pos) this.files.set(file, f = { session, pos: 0, rest: Buffer.alloc(0), answers: new Map() });
      if (size > f.pos) await this._read(file, f, size);
    }
  }
  _read(file, f, size) {
    return new Promise((done) => {
      fs.createReadStream(file, { start: f.pos, end: size - 1, highWaterMark: 1 << 18 }).on('data', (d) => {
        f.pos += d.length;
        const all = f.rest.length ? Buffer.concat([f.rest, d]) : d;
        let from = 0;
        for (let end; (end = all.indexOf(10, from)) >= 0; from = end + 1) this._line(f, all.subarray(from, end));
        f.rest = Buffer.from(all.subarray(from));
      }).on('close', done).on('error', done);
    });
  }
  _line(f, line) {
    if (!line.includes('"usage"') || !line.includes('"assistant"')) return;
    let j;
    try { j = JSON.parse(line.toString('utf8')); } catch { return; }
    const m = j.message;
    if (j.type !== 'assistant' || !m?.usage || !m.id || m.model === '<synthetic>') return;
    const u = m.usage;
    // The same answer is written several times while it grows, and again in a copied chat.
    f.answers.set(m.id, {
      cost: priceOf(m.model || '', u), at: Date.parse(j.timestamp) || 0,
      input: (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0), output: u.output_tokens || 0, cached: u.cache_read_input_tokens || 0,
    });
  }
  // The total of one chat with its subagents, or of the whole project.
  total(session = null) {
    const seen = new Set();
    const sum = { cost: 0, input: 0, output: 0, cached: 0, since: 0, more: false };
    for (const f of this.files.values()) {
      if (session && f.session !== session) continue;
      for (const [id, a] of f.answers) {
        if (seen.has(id)) continue;
        seen.add(id);
        if (a.cost === null) sum.more = true; // a model without a known price: the real figure is higher
        sum.cost += a.cost || 0;
        for (const k of ['input', 'output', 'cached']) sum[k] += a[k];
        if (a.at && (!sum.since || a.at < sum.since)) sum.since = a.at;
      }
    }
    return sum;
  }
}

// ---------- plan and limits ----------

const PLANS = { free: ['Free', 0], pro: ['Pro', 20], max: ['Max', 0], max_5x: ['Max', 100], max_20x: ['Ultra', 200], ultra: ['Ultra', 200], team: ['Team', 0], enterprise: ['Enterprise', 0] };
// price: the monthly list price in dollars, 0 when it is not certain.
function planFrom(status) {
  if (!status?.loggedIn) return null;
  if (status.authMethod !== 'claude.ai' && !status.subscriptionType) return { name: /key/.test(status.authMethod || '') ? 'API key' : 'API', price: 0, api: true };
  const [name, price] = PLANS[status.planTier] || PLANS[status.subscriptionType] || ['', 0];
  return name ? { name, price, api: false } : null;
}
const readPlan = () => new Promise((done) => {
  exec('claude auth status --json', { windowsHide: true, timeout: 20_000 }, (_e, out) => { try { done(planFrom(JSON.parse(out))); } catch { done(null); } });
});

const percent = (n) => (typeof n === 'number' && n >= 0 ? Math.min(100, Math.round(n)) : null);
function limitsFrom(windows, field, at) {
  return [['five_hour', '5 hours'], ['seven_day', 'Week']].flatMap(([key, name]) => {
    const w = windows?.[key];
    const used = percent(w?.[field]);
    const resets = typeof w?.resets_at === 'number' ? w.resets_at * 1000 : Date.parse(w?.resets_at || '') || 0;
    return used === null || (resets && resets < Date.now()) ? [] : [{ name, used, resets, at }];
  });
}
// The last figures Claude Code kept for itself, for a chat whose status line this app does not get.
function keptLimits() {
  const c = json(configFile())?.cachedUsageUtilization;
  return c && Date.now() - c.fetchedAtMs < 12 * 3600_000 ? limitsFrom(c.utilization, 'utilization', c.fetchedAtMs) : [];
}
// Somebody who made their own status line keeps it.
const hasStatusLine = (cwd) => [path.join(claudeDir(), 'settings.json'), path.join(cwd, '.claude', 'settings.json'), path.join(cwd, '.claude', 'settings.local.json')].some((f) => json(f)?.statusLine);

// Puts it all together for one session and calls onChange with it.
class Usage {
  constructor(cwd, onChange, { every = 10_000, plan = readPlan } = {}) {
    Object.assign(this, { cwd, onChange, limits: [], session: null, ledger: null, plan: null, reported: null });
    plan().then((p) => { this.plan = p; this._tell(); });
    this.timer = setInterval(() => this.look(), every);
    this.timer.unref();
  }
  // Which chat this is. Claude Code names its log with every event.
  chat(sessionId, log) {
    if (!sessionId || !log || this.closed) return;
    const dir = path.dirname(log);
    if (this.session !== sessionId) { this.session = sessionId; this.reported = null; }
    if (this.ledger?.dir !== dir) this.ledger = new Ledger(dir);
    clearTimeout(this.soon);
    this.soon = setTimeout(() => this.look(), 400);
  }
  // What Claude Code sends its status line after each answer.
  status(m) {
    if (this.closed) return;
    const limits = limitsFrom(m.rate_limits, 'used_percentage', Date.now());
    if (limits.length) this.limits = limits;
    this.chat(m.session_id, m.transcript_path);
    const cost = m.cost?.total_cost_usd;
    if (typeof cost === 'number') this.reported = { session: m.session_id, cost };
    this._tell();
  }
  async look() {
    if (!this.ledger || this.looking || this.closed) return;
    this.looking = true;
    try { await this.ledger.read(); this.ready = true; } finally { this.looking = false; }
    this._tell();
  }
  view() {
    const chat = this.ready && this.session ? this.ledger.total(this.session) : null;
    const project = this.ready ? this.ledger.total() : null;
    // Claude Code's own figure also counts its small background calls.
    const own = this.reported?.session === this.session ? this.reported.cost : 0;
    if (chat && own > chat.cost) { project.cost += own - chat.cost; chat.cost = own; }
    return { plan: this.plan, limits: this.limits.length ? this.limits.filter((l) => !l.resets || l.resets > Date.now()) : keptLimits(), chat, project };
  }
  _tell() {
    if (this.closed) return;
    const v = this.view();
    const key = JSON.stringify(v);
    if (key !== this.told) { this.told = key; this.onChange(v); }
  }
  close() { this.closed = true; clearInterval(this.timer); clearTimeout(this.soon); }
}

module.exports = { Usage, Ledger, priceOf, planFrom, limitsFrom, hasStatusLine };
