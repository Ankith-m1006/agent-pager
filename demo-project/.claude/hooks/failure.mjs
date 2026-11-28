// Claude Code failed-step hook for the Agent Pager demo project ONLY.
// Runs on PostToolUseFailure (the tool itself errored) and on PostToolUse for Bash, because a command that
// exits non-zero (a failing `npm test`) is not a tool failure: Claude Code passes only stdout/stderr, no exit
// code, so we spot the failure from the output. A failed step shows on the glasses. TAP = dismiss;
// HOLD = speak or pick a hint, which goes back to Claude as extra context. This hook never blocks or approves.
const BRIDGE = process.env.PAGER_BRIDGE ?? 'http://127.0.0.1:8787';

// Lines that start like an error report, most telling first. Kept strict so normal output (grep hits etc.)
// rarely triggers it. "Error: Cannot find module 'express'" beats "✖ app loads".
const ERROR_LINES = [
  /^\s*[\w.]*(?:Error|Exception)\b.*:/,          // TypeError: ..., Error: Cannot find module ...
  /^\s*(?:npm ERR!|ERR!|error(?:\[\w+\])?:|fatal:|panic:)/i,
  /^\s*(?:FAIL\b|✖|Traceback \(most recent)/,
];

function failureFrom(ev) {
  if (ev.hook_event_name === 'PostToolUseFailure') return String(ev.error ?? 'failed');
  const r = ev.tool_response ?? {};
  if (r.interrupted) return null;
  const lines = `${r.stderr ?? ''}\n${r.stdout ?? ''}`.split(/\r?\n/);
  for (const re of ERROR_LINES) {
    const line = lines.find((l) => re.test(l));
    if (line) return line.trim();
  }
  return null;
}

function done(event, hint) {
  if (hint) {
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: event,
        additionalContext: `The user saw this failure on their Agent Pager glasses and said: "${hint}". Follow that on the next try.`,
      },
    }));
  }
  process.exit(0);
}

{
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => (raw += c));
  process.stdin.on('end', async () => {
    let event = 'PostToolUseFailure';
    try {
      const ev = JSON.parse(raw);
      event = ev.hook_event_name ?? event;
      const error = failureFrom(ev);
      if (!error) return done(event); // the step worked: nothing to show
      const res = await fetch(`${BRIDGE}/api/request`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          hook_event_name: 'PostToolUseFailure',
          tool_name: ev.tool_name,
          tool_input: ev.tool_input,
          error,
          cwd: ev.cwd,
          session_id: ev.session_id,
        }),
      });
      const d = await res.json();
      done(event, res.ok && d.via !== 'timeout' && d.via !== 'closed' ? d.message : undefined);
    } catch {
      done(event); // bridge down: say nothing, the agent sees its own output as usual
    }
  });
}
