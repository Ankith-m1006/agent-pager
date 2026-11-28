// Agent Pager bridge: holds each agent request until a human answers it on the glasses or in Telegram.
// No answer before the deadline = DENY. Nothing here ever approves on its own.
// Zero dependencies: node bridge/server.mjs
import './env.mjs';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { classify, summarize, diffLines } from './risk.mjs';
import { transcribe, sttProvider } from './stt.mjs';
import { startTelegram, telegramOn } from './telegram.mjs';

const PORT = Number(process.env.PAGER_PORT ?? 8787);
const HOST = process.env.PAGER_HOST ?? '127.0.0.1';
const TIMEOUT_SEC = Number(process.env.PAGER_TIMEOUT_SEC ?? 60);
const FAILURE_TIMEOUT_SEC = Number(process.env.PAGER_FAILURE_TIMEOUT_SEC ?? 30);
const DONE_TIMEOUT_SEC = Number(process.env.PAGER_DONE_TIMEOUT_SEC ?? 45);
const MAX_AUDIO = 16000 * 2 * 20; // 20 s of 16 kHz 16-bit mono

/** @type {Map<string, {req: object, resolve: (d: object) => void, timer: NodeJS.Timeout}>} */
const pending = new Map();
const history = []; // last decisions, for the phone-side page and the demo

// A failure or done card is a notice, not a gate: "allow" = seen, plus an optional hint / next task.
// A permission card: a fix always comes back as DENY + the fix text, so the agent retries the right way.
const fixDecision = (r) => (r.kind === 'permission' ? 'deny' : 'allow');
const today = () => new Date().toDateString();
const stats = { day: today(), approved: 0, denied: 0, fixes: 0, timedOut: 0, tasks: 0 };
function count(kind, decision, message, via) {
  if (stats.day !== today()) Object.assign(stats, { day: today(), approved: 0, denied: 0, fixes: 0, timedOut: 0, tasks: 0 });
  if (via === 'closed') return;
  if (kind === 'done') { if (message && via !== 'timeout') stats.tasks++; return; }
  if (via === 'timeout') { if (kind === 'permission') stats.timedOut++; return; }
  if (message) stats.fixes++;
  else if (kind === 'permission') stats[decision === 'allow' ? 'approved' : 'denied']++;
}

function finish(id, decision, message, via) {
  const p = pending.get(id);
  if (!p) return false;
  clearTimeout(p.timer);
  pending.delete(id);
  const out = { id, kind: p.req.kind, decision, message: message ?? null, via, at: Date.now() };
  history.unshift({ ...out, summary: p.req.summary, tool: p.req.tool });
  history.length = Math.min(history.length, 20);
  count(p.req.kind, decision, message, via);
  console.log(`[bridge] ${id.slice(0, 8)} ${p.req.kind} -> ${decision.toUpperCase()} via ${via}${message ? ` ("${message}")` : ''}`);
  p.resolve(out);
  tg.done(p.req, out);
  return true;
}

const tg = startTelegram({
  lookup: (s) => [...pending.values()].find((p) => p.req.id.startsWith(s))?.req,
  decide: finish,
  fixDecision,
});

function json(res, code, body) {
  res.writeHead(code, {
    'content-type': 'application/json',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
  });
  res.end(code === 204 ? undefined : JSON.stringify(body));
}

async function readRaw(req, max) {
  const chunks = [];
  let n = 0;
  for await (const c of req) {
    n += c.length;
    if (n > max) throw new Error('body too large');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}
async function readBody(req) {
  const raw = (await readRaw(req, 256_000)).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
  if (req.method === 'OPTIONS') return json(res, 204, {});
  try {
    // Called by the Claude Code hooks. The HTTP response is held open until a human decides.
    if (req.method === 'POST' && url.pathname === '/api/request') {
      const ev = await readBody(req);
      const id = randomUUID();
      const tool = String(ev.tool_name ?? 'Tool');
      const input = ev.tool_input ?? {};
      const kind = ev.hook_event_name === 'PostToolUseFailure' ? 'failure' : ev.hook_event_name === 'Stop' ? 'done' : 'permission';
      const risk = kind === 'failure' ? { level: 'FAIL', why: 'the agent hit an error' }
        : kind === 'done' ? { level: 'DONE', why: 'the agent finished and is waiting' } : classify(tool, input);
      const secs = { failure: FAILURE_TIMEOUT_SEC, done: DONE_TIMEOUT_SEC, permission: TIMEOUT_SEC }[kind];
      const record = {
        id, kind, tool: kind === 'done' ? 'Claude' : tool,
        summary: kind === 'done'
          ? String(ev.last_message ?? 'Finished.').replace(/\s+/g, ' ').trim().slice(0, 240)
          : summarize(tool, input, kind === 'failure' ? ev.error ?? 'failed' : undefined),
        detail: kind === 'permission' ? diffLines(tool, input) : [],
        repo: String(ev.repo ?? (ev.cwd ?? '').split(/[\\/]/).filter(Boolean).pop() ?? 'repo'),
        risk: risk.level,
        why: risk.why,
        expiresAt: Date.now() + secs * 1000,
        createdAt: Date.now(),
      };
      console.log(`[bridge] new ${kind} ${id.slice(0, 8)} ${tool}: ${record.summary} [${risk.level}]`);
      const decided = new Promise((resolve) => {
        const timer = setTimeout(() => kind !== 'permission'
          ? finish(id, 'allow', undefined, 'timeout') // nobody looked: the agent just carries on / stops
          : finish(id, 'deny', 'No answer from the glasses in time (fail closed).', 'timeout'), secs * 1000);
        pending.set(id, { req: record, resolve, timer });
      });
      tg.post(record);
      // If the hook process dies (agent cancelled), drop the request.
      res.on('close', () => { if (pending.has(id)) finish(id, 'deny', 'Agent side closed the request.', 'closed'); });
      const out = await decided;
      return json(res, 200, out);
    }

    // Polled by the glasses app: the oldest undecided request.
    if (req.method === 'GET' && url.pathname === '/api/pending') {
      const first = [...pending.values()].sort((a, b) => a.req.createdAt - b.req.createdAt)[0];
      return json(res, 200, { request: first?.req ?? null, queued: pending.size, stats });
    }

    // Answer from the glasses. Only "allow" or "deny" are accepted.
    if (req.method === 'POST' && url.pathname === '/api/decide') {
      const b = await readBody(req);
      if (b.decision !== 'allow' && b.decision !== 'deny') return json(res, 400, { error: 'decision must be allow or deny' });
      const msg = typeof b.message === 'string' ? b.message.slice(0, 500) : undefined;
      const ok = finish(String(b.id), b.decision, msg, String(b.via ?? 'unknown'));
      return json(res, ok ? 200 : 404, { ok });
    }

    // Spoken fix: the glasses post the raw mic PCM recorded while the user held the touchpad.
    if (req.method === 'POST' && url.pathname === '/api/transcribe') {
      if (!sttProvider()) return json(res, 503, { error: 'speech-to-text is off' });
      const pcm = await readRaw(req, MAX_AUDIO);
      const t0 = Date.now();
      const text = await transcribe(pcm);
      console.log(`[bridge] heard (${((Date.now() - t0) / 1000).toFixed(1)}s, ${sttProvider()}): "${text}"`);
      return json(res, 200, { text });
    }

    if (req.method === 'GET' && url.pathname === '/api/config') {
      return json(res, 200, { stt: sttProvider() !== null, telegram: telegramOn(), timeoutSec: TIMEOUT_SEC });
    }
    if (req.method === 'GET' && url.pathname === '/api/history') return json(res, 200, { history, stats });
    if (req.method === 'GET' && url.pathname === '/api/ping') return json(res, 200, { ok: true, pending: pending.size });
    return json(res, 404, { error: 'not found' });
  } catch (e) {
    return json(res, 400, { error: String(e?.message ?? e) });
  }
});

server.requestTimeout = 0; // hook requests are held open on purpose
server.listen(PORT, HOST, () => console.log(
  `[bridge] listening on http://${HOST}:${PORT} (timeout ${TIMEOUT_SEC}s -> DENY; stt ${sttProvider() ?? 'off'})`));
