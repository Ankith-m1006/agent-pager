// End-to-end checks for the bridge + both Claude Code hooks, no glasses needed.
// Run: node --test test/
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { wavFromPcm } from '../bridge/stt.mjs';
import { classify } from '../bridge/risk.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 18787;
const B = `http://127.0.0.1:${PORT}`;
let srv;

before(async () => {
  // PAGER_TEST=1: keys are ignored, so the test never talks to Telegram or a speech-to-text API.
  srv = spawn(process.execPath, [join(root, 'bridge/server.mjs')], {
    env: { ...process.env, PAGER_PORT: String(PORT), PAGER_TIMEOUT_SEC: '2', PAGER_FAILURE_TIMEOUT_SEC: '2', PAGER_DONE_TIMEOUT_SEC: '2',
      PAGER_TEST: '1' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((ok) => srv.stdout.on('data', (d) => String(d).includes('listening') && ok()));
});
after(() => srv.kill());

function runHook(name, event) {
  return new Promise((ok) => {
    const p = spawn(process.execPath, [join(root, 'demo-project/.claude/hooks', name)], { env: { ...process.env, PAGER_BRIDGE: B } });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.on('close', (code) => ok({ code, out: out ? JSON.parse(out) : null }));
    p.stdin.end(JSON.stringify(event));
  });
}
const pendingNow = async () => (await (await fetch(`${B}/api/pending`)).json()).request;
async function waitPending() {
  for (let i = 0; i < 50; i++) { const r = await pendingNow(); if (r) return r; await new Promise((x) => setTimeout(x, 50)); }
  throw new Error('no pending request');
}
const decide = (id, decision, message) => fetch(`${B}/api/decide`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, decision, message, via: 'glasses' }),
});
const perm = { hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'npm run db:migrate -- --env=production' }, cwd: '/x/demo-api' };

test('tap on the glasses approves', async () => {
  const hook = runHook('pager.mjs', perm);
  const r = await waitPending();
  assert.equal(r.risk, 'HIGH');
  assert.equal(r.repo, 'demo-api');
  await decide(r.id, 'allow');
  const { out } = await hook;
  assert.deepEqual(out.hookSpecificOutput.decision, { behavior: 'allow' });
});

test('a fix is a deny that carries the words back to Claude', async () => {
  const hook = runHook('pager.mjs', perm);
  const r = await waitPending();
  await decide(r.id, 'deny', 'Use the dev database, not production.');
  const { out } = await hook;
  assert.equal(out.hookSpecificOutput.decision.behavior, 'deny');
  assert.match(out.hookSpecificOutput.decision.message, /dev database/);
});

test('no answer = deny (fail closed), and a late tap is refused', async () => {
  const hook = runHook('pager.mjs', perm);
  const r = await waitPending();
  const { out } = await hook;
  assert.equal(out.hookSpecificOutput.decision.behavior, 'deny');
  assert.match(out.hookSpecificOutput.decision.message, /no answer|in time/i);
  assert.equal((await decide(r.id, 'allow')).status, 404);
});

test('bridge down = deny', async () => {
  const p = spawn(process.execPath, [join(root, 'demo-project/.claude/hooks/pager.mjs')], { env: { ...process.env, PAGER_BRIDGE: 'http://127.0.0.1:1' } });
  let out = '';
  p.stdout.on('data', (d) => (out += d));
  p.stdin.end(JSON.stringify(perm));
  await new Promise((ok) => p.on('close', ok));
  assert.equal(JSON.parse(out).hookSpecificOutput.decision.behavior, 'deny');
});

test('only allow or deny are accepted', async () => {
  assert.equal((await decide('nope', 'maybe')).status, 400);
});

test('failed step: a hint goes back as additionalContext', async () => {
  const hook = runHook('failure.mjs', { hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'npm test' }, error: "Error: Cannot find module 'express'\n at x", cwd: '/x/demo-api' });
  const r = await waitPending();
  assert.equal(r.kind, 'failure');
  assert.match(r.summary, /Cannot find module 'express'/);
  await decide(r.id, 'allow', 'Install the missing package, then retry.');
  const { out } = await hook;
  assert.equal(out.hookSpecificOutput.hookEventName, 'PostToolUseFailure');
  assert.match(out.hookSpecificOutput.additionalContext, /Install the missing package/);
});

test('failed step dismissed or ignored: hook says nothing', async () => {
  const ev = { hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'npm test' }, error: 'boom', cwd: '/x/demo-api' };
  let hook = runHook('failure.mjs', ev);
  const r = await waitPending();
  await decide(r.id, 'allow');
  assert.equal((await hook).out, null);
  hook = runHook('failure.mjs', ev); // timeout path
  assert.equal((await hook).out, null);
});

test('speech-to-text off without a key', async () => {
  const c = await (await fetch(`${B}/api/config`)).json();
  assert.equal(c.stt, false);
  assert.equal((await fetch(`${B}/api/transcribe`, { method: 'POST', body: new Uint8Array(6400) })).status, 503);
});

test('WAV header for 16 kHz mono PCM', () => {
  const w = wavFromPcm(Buffer.alloc(3200));
  assert.equal(w.length, 3244);
  assert.equal(w.toString('ascii', 0, 4), 'RIFF');
  assert.equal(w.readUInt32LE(24), 16000);
});

test('risk labels', () => {
  assert.equal(classify('Bash', { command: 'git push --force origin main' }).level, 'HIGH');
  assert.equal(classify('Bash', { command: 'npm install express' }).level, 'MED');
  assert.equal(classify('Bash', { command: 'ls' }).level, 'LOW');
});

test('done: a spoken next task keeps Claude working (Stop hook blocks with the task)', async () => {
  const hook = runHook('done.mjs', { hook_event_name: 'Stop', last_assistant_message: 'Added a /health route. 2 tests pass.', cwd: '/x/demo-api', stop_hook_active: false });
  const r = await waitPending();
  assert.equal(r.kind, 'done');
  assert.match(r.summary, /health route/);
  await decide(r.id, 'allow', 'Commit this with a clear message.');
  const { out } = await hook;
  assert.equal(out.decision, 'block');
  assert.match(out.reason, /Commit this/);
});

test('done: closed or ignored = Claude stops as usual', async () => {
  const hook = runHook('done.mjs', { hook_event_name: 'Stop', last_assistant_message: 'ok', cwd: '/x/demo-api' });
  const r = await waitPending();
  await decide(r.id, 'allow');
  assert.equal((await hook).out, null);
  assert.equal((await runHook('done.mjs', { hook_event_name: 'Stop', cwd: '/x/demo-api' })).out, null); // timeout
});

test('done: last message read from the transcript when not passed', async () => {
  const { writeFileSync, mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const p = join(mkdtempSync(join(tmpdir(), 'pager-')), 't.jsonl');
  writeFileSync(p, [
    JSON.stringify({ type: 'user', message: { role: 'user', content: 'hi' } }),
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Installed express and fixed the test.' }] } }),
  ].join('\n'));
  const hook = runHook('done.mjs', { hook_event_name: 'Stop', transcript_path: p, cwd: '/x/demo-api' });
  const r = await waitPending();
  assert.match(r.summary, /Installed express/);
  await decide(r.id, 'allow');
  await hook;
});

test('edit cards carry the change as +/- lines', async () => {
  const hook = runHook('pager.mjs', { hook_event_name: 'PermissionRequest', tool_name: 'Edit', cwd: '/x/demo-api',
    tool_input: { file_path: 'C:/x/demo-api/server.js', old_string: "app.get('/', h);", new_string: "app.get('/', h);\napp.get('/health', ok);" } });
  const r = await waitPending();
  assert.equal(r.summary, 'edit server.js (+2 -1)');
  assert.deepEqual(r.detail, ["- app.get('/', h);", "+ app.get('/', h);", "+ app.get('/health', ok);"]);
  await decide(r.id, 'allow');
  await hook;
});

test('today tally counts approvals, fixes, tasks and timeouts', async () => {
  const { stats } = await (await fetch(`${B}/api/history`)).json();
  assert.ok(stats.approved >= 2, 'approved');
  assert.ok(stats.fixes >= 2, 'fixes + hints');
  assert.equal(stats.tasks, 1);
  assert.equal(stats.timedOut, 1);
});

test('PostToolUse: a failing command (no exit code given) is spotted from its output', async () => {
  const out = "test at test\app.test.js:4:1\n✖ app loads (6.9ms)\n  Error: Cannot find module 'express'\n  Require stack:";
  const hook = runHook('failure.mjs', { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'npm test' },
    tool_response: { stdout: out, stderr: '', interrupted: false }, cwd: '/x/demo-api' });
  const r = await waitPending();
  assert.equal(r.summary, "npm test  ->  Error: Cannot find module 'express'");
  await decide(r.id, 'allow', 'Install the missing package, then retry.');
  const res = await hook;
  assert.equal(res.out.hookSpecificOutput.hookEventName, 'PostToolUse');
  assert.match(res.out.hookSpecificOutput.additionalContext, /Install the missing package/);
});

test('PostToolUse: a command that worked shows nothing and returns at once', async () => {
  const t0 = Date.now();
  const res = await runHook('failure.mjs', { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'ls' },
    tool_response: { stdout: 'server.js\npackage.json\nerrors.md', stderr: '', interrupted: false }, cwd: '/x/demo-api' });
  assert.equal(res.out, null);
  assert.ok(Date.now() - t0 < 1500);
  assert.equal(await pendingNow(), null);
});
