# Agent Pager

Your coding agent asks; your glasses answer. When Claude Code needs a human, one card shows up on
Even Realities G2 glasses, and the same card shows up in Telegram.

- **Permission card** (`Bash WANTS TO RUN: npm run db:migrate -- --env=production  [HIGH]`):
  TAP = approve, 2xTAP = deny, HOLD = speak a fix ("use the dev database instead"). The fix goes back to
  Claude as the reason for the deny, so it retries the right way.
- **Failed step** (`npm test -> Error: Cannot find module 'express'`): TAP = dismiss, HOLD = speak a hint,
  which Claude gets as extra context for its next try.
- No speech-to-text key? HOLD opens 3 preset fixes: SWIPE to pick, TAP to send.
- **Fail closed:** no answer in 60 s = deny; bridge down = deny; a late tap shows "NOT DELIVERED".
  Nothing ever approves on its own. The risk label is a hint for you, never a decision.
- **Telegram:** the same card with Approve / Deny buttons; reply with text or a voice note to send a fix.
  Answer in either place and the other one updates.

## Run (Windows, Git Bash)
```
npm install
cp .env.example .env    # optional: Telegram bot token, Gemini key for speech-to-text
npm run bridge          # terminal 1: local bridge on 127.0.0.1:8787
npm run dev             # terminal 2: glasses app on :5173
npm run sim             # terminal 3: Even Hub simulator (automation API on :9898)
cd demo-project && claude   # terminal 4: any permission prompt or failed command now goes to the glasses
npm test                # bridge + both hooks end to end (10 tests, no keys, no network)
```
Mock mode without the bridge: `npm run sim:mock`.

The hooks live only in `demo-project/.claude/settings.json`, so nothing changes in your other projects.
See DESIGN.md (how it works, safety rules) and RESEARCH.md (SDK facts). Screens: `docs/screens/`.
