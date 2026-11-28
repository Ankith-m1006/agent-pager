// Claude Code PostToolUseFailure hook for the Agent Pager demo project ONLY.
// A failed step shows up on the glasses. TAP = dismiss; HOLD = speak or pick a hint, which goes back
// to Claude as extra context for its next try. This hook can never block or approve anything.
const BRIDGE = process.env.PAGER_BRIDGE ?? 'http://127.0.0.1:8787';

function done(hint) {
  if (hint) {
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PostToolUseFailure',
        additionalContext: `The user saw this failure on their Agent Pager glasses and said: "${hint}". Follow that on the next try.`,
      },
    }));
  }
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
        hook_event_name: 'PostToolUseFailure',
        tool_name: ev.tool_name,
        tool_input: ev.tool_input,
        error: ev.error,
        cwd: ev.cwd,
        session_id: ev.session_id,
      }),
    });
    const d = await res.json();
    done(res.ok && d.via !== 'timeout' && d.via !== 'closed' ? d.message : undefined);
  } catch {
    done(); // bridge down: say nothing, the agent sees its own error as usual
  }
});
