// Agent Pager bridge: holds each agent request until a human answers it on the glasses
// (or Telegram, later). No answer before the deadline = DENY. Nothing here ever approves on its own.
// Zero dependencies: node bridge/server.mjs
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { classify, summarize } from './risk.mjs';

const PORT = Number(process.env.PAGER_PORT ?? 8787);
const HOST = process.env.PAGER_HOST ?? '127.0.0.1';
const TIMEOUT_SEC = Number(process.env.PAGER_TIMEOUT_SEC ?? 60);

/** @type {Map<string, {req: object, resolve: (d: object) => void, timer: NodeJS.Timeout}>} */
const pending = new Map();
const history = []; // last decisions, for the phone-side page and the demo

function finish(id, decision, message, via) {
  const p = pending.get(id);
  if (!p) return false;
  clearTimeout(p.timer);
  pending.delete(id);
  const out = { id, decision, message: message ?? null, via, at: Date.now() };
  history.unshift({ ...out, summary: p.req.summary, tool: p.req.tool });
  history.length = Math.min(history.length, 20);
  console.log(`[bridge] ${id.slice(0, 8)} -> ${decision.toUpperCase()} via ${via}${message ? ` ("${message}")` : ''}`);
  p.resolve(out);
  return true;
}

function json(res, code, body) {
  res.writeHead(code, {
    'content-type': 'application/json',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
  });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 256_000) throw new Error('body too large');
  }
  return raw ? JSON.parse(raw) : {};
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
  if (req.method === 'OPTIONS') return json(res, 204, {});
  try {
    // Called by the Claude Code hook. The HTTP response is held open until a human decides.
    if (req.method === 'POST' && url.pathname === '/api/request') {
      const ev = await readBody(req);
      const id = randomUUID();
      const tool = String(ev.tool_name ?? 'Tool');
      const input = ev.tool_input ?? {};
      const kind = ev.hook_event_name === 'PostToolUseFailure' ? 'failure' : 'permission';
      const risk = classify(tool, input);
      const record = {
        id, kind, tool,
        summary: summarize(tool, input, ev.error),
        repo: String(ev.repo ?? (ev.cwd ?? '').split(/[\\/]/).filter(Boolean).pop() ?? 'repo'),
        risk: risk.level,
        why: risk.why,
        expiresAt: Date.now() + TIMEOUT_SEC * 1000,
        createdAt: Date.now(),
      };
      console.log(`[bridge] new ${kind} ${id.slice(0, 8)} ${tool}: ${record.summary} [${risk.level}]`);
      const decided = new Promise((resolve) => {
        const timer = setTimeout(() => finish(id, 'deny', 'No answer from the glasses in time (fail closed).', 'timeout'), TIMEOUT_SEC * 1000);
        pending.set(id, { req: record, resolve, timer });
      });
      // If the hook process dies (agent cancelled), drop the request.
      res.on('close', () => { if (pending.has(id)) finish(id, 'deny', 'Agent side closed the request.', 'closed'); });
      const out = await decided;
      return json(res, 200, out);
    }

    // Polled by the glasses app: the oldest undecided request.
    if (req.method === 'GET' && url.pathname === '/api/pending') {
      const first = [...pending.values()].sort((a, b) => a.req.createdAt - b.req.createdAt)[0];
      return json(res, 200, { request: first?.req ?? null, queued: pending.size });
    }

    // Answer from the glasses (or Telegram later). Only "allow" or "deny" are accepted.
    if (req.method === 'POST' && url.pathname === '/api/decide') {
      const b = await readBody(req);
      if (b.decision !== 'allow' && b.decision !== 'deny') return json(res, 400, { error: 'decision must be allow or deny' });
      const msg = typeof b.message === 'string' ? b.message.slice(0, 500) : undefined;
      const ok = finish(String(b.id), b.decision, msg, String(b.via ?? 'unknown'));
      return json(res, ok ? 200 : 404, { ok });
    }

    if (req.method === 'GET' && url.pathname === '/api/history') return json(res, 200, { history });
    if (req.method === 'GET' && url.pathname === '/api/ping') return json(res, 200, { ok: true, pending: pending.size });
    return json(res, 404, { error: 'not found' });
  } catch (e) {
    return json(res, 400, { error: String(e?.message ?? e) });
  }
});

server.requestTimeout = 0; // hook requests are held open on purpose
server.listen(PORT, HOST, () => console.log(`[bridge] listening on http://${HOST}:${PORT} (timeout ${TIMEOUT_SEC}s -> DENY)`));
