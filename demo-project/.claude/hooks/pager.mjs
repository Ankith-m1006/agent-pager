// Claude Code PermissionRequest hook for the Agent Pager demo project ONLY.
// Sends the request to the local bridge and waits for a human answer from the glasses.
// Fail closed: any error, timeout or unexpected reply becomes DENY. Nothing here approves by itself.
const BRIDGE = process.env.PAGER_BRIDGE ?? 'http://127.0.0.1:8787';

function out(behavior, message) {
  const decision = behavior === 'allow' ? { behavior: 'allow' } : { behavior: 'deny', message };
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } }));
  process.exit(0);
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
      body: JSON.stringify({
        hook_event_name: ev.hook_event_name,
        tool_name: ev.tool_name,
        tool_input: ev.tool_input,
        cwd: ev.cwd,
        session_id: ev.session_id,
      }),
    });
    const d = await res.json();
    if (res.ok && d.decision === 'allow' && d.via !== 'timeout') return out('allow');
    const why = d.via === 'timeout' || d.via === 'closed'
      ? `Denied: ${d.message ?? 'no answer in time'} Ask the user before retrying.`
      : d.message ? `The user answered on their glasses: ${d.message}` : 'The user denied this on their glasses.';
    return out('deny', why);
  } catch (e) {
    return out('deny', `Agent Pager bridge unreachable, so this was denied (fail closed): ${e?.message ?? e}`);
  }
});
