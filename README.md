# Agent Pager

Your coding agent asks; your glasses answer. When Claude Code needs a human, one card shows up on
Even Realities G2 glasses, and the same card shows up in Telegram. You can run a whole coding session
from your glasses: approve, correct, and hand out the next task, without touching the keyboard.

| Card | What you see | What you do |
|---|---|---|
| **Permission** | `Bash WANTS TO RUN: npm run db:migrate -- --env=production [HIGH] touches production` | TAP approve · 2xTAP deny · HOLD speak a fix |
| **File edit** | `edit server.js (+5 -1)` and the changed lines | SWIPE to page the diff, then TAP / 2xTAP / HOLD |
| **Step failed** | `npm test -> Error: Cannot find module 'express'` | TAP dismiss · HOLD speak a hint |
| **Done** | `CLAUDE FINISHED: Added /health, tests pass` | TAP close · HOLD speak the next task, Claude keeps going |

- **Spoken fix:** HOLD and say "use the dev database instead". Claude gets it as the reason for the deny and retries
  the right way. No speech-to-text key? HOLD opens 3 preset fixes: SWIPE to pick, TAP to send.
- **HIGH risk needs two taps:** production, force push, secrets, `rm -rf`... the first tap only asks "TAP AGAIN to approve".
- **Queue:** several agents or requests at once show `+2 waiting`; they come one at a time, oldest first.
- **Today:** the idle screen keeps a tally (approved, denied, fixes, tasks, timed out); the phone page shows the live card and history.
- **Telegram:** the same cards with Approve / Deny / Close buttons, the diff, and reply-with-text-or-voice for a fix or the next task.
  Answer in either place and the other one updates.
- **Fail closed:** no answer in 60 s = deny; bridge down = deny; a late tap shows "NOT DELIVERED". Nothing ever
  approves on its own. The risk label is a hint for you, never a decision.

## Run (Windows, Git Bash)
```
npm install
cp .env.example .env    # optional: Telegram bot token, Gemini key for speech-to-text
npm run bridge          # terminal 1: local bridge on 127.0.0.1:8787
npm run dev             # terminal 2: glasses app on :5173
npm run sim             # terminal 3: Even Hub simulator (automation API on :9898)
cd demo-project && claude   # terminal 4: permission prompts, failed commands and "done" now go to the glasses
npm test                # bridge + all hooks end to end (17 tests, no keys, no network)
```
Mock mode without the bridge: `npm run sim:mock`.

The hooks (`PermissionRequest`, `PostToolUse` + `PostToolUseFailure`, `Stop`) live only in `demo-project/.claude/settings.json`,
so nothing changes in your other projects. That file also sets `permissions.defaultMode: "default"`: in auto or
bypass mode Claude Code never asks, so there would be nothing to page you about. See DESIGN.md (how it works, safety rules) and RESEARCH.md (SDK facts).
Screens: `docs/screens/`.
