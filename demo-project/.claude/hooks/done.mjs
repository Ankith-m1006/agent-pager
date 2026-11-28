// Claude Code Stop hook for the Agent Pager demo project ONLY.
// When Claude finishes, a DONE card shows what it did. TAP = close (Claude stops as usual).
// HOLD = speak the next task: the hook answers {"decision":"block","reason":<task>}, so Claude keeps
// working on it. A human has to give every next task, so this can never loop on its own.
import { readFileSync } from 'node:fs';

const BRIDGE = process.env.PAGER_BRIDGE ?? 'http://127.0.0.1:8787';

// Last thing Claude said to the user: newer Claude Code passes it directly; older ones only give the transcript.
function lastMessage(ev) {
  if (typeof ev.last_assistant_message === 'string' && ev.last_assistant_message.trim()) return ev.last_assistant_message;
  try {
    const rows = readFileSync(ev.transcript_path, 'utf8').trim().split('\n').reverse();
    for (const row of rows) {
      const j = JSON.parse(row);
      const msg = j.message ?? j;
      if ((j.type ?? msg.role) !== 'assistant') continue;
      const parts = Array.isArray(msg.content) ? msg.content : [{ type: 'text', text: msg.content }];
      const text = parts.filter((p) => p?.type === 'text').map((p) => p.text).join(' ').trim();
      if (text) return text;
    }
  } catch { /* no transcript: generic card */ }
  return 'Finished.';
}

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => (raw += c));
process.stdin.on('end', async () => {
  try {
    const ev = JSON.parse(raw);
    const res = await fetch(`${BRIDGE}/api/request`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ hook_event_name: 'Stop', tool_name: 'Claude', last_message: lastMessage(ev), cwd: ev.cwd, session_id: ev.session_id }),
    });
    const d = await res.json();
    if (res.ok && d.message && d.via !== 'timeout' && d.via !== 'closed') {
      process.stdout.write(JSON.stringify({ decision: 'block', reason: `Next task from the user (said on their Agent Pager glasses): ${d.message}` }));
    }
  } catch { /* bridge down: Claude just stops as usual */ }
  process.exit(0);
});
