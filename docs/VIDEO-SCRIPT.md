# Agent Pager demo video: shot list (about 2:00, 3:00 max)

Record **Sun 29 Nov, after the DuelLink submission (about 20:30 IST)**. Deadline: Mon 30 Nov 01:29 IST.
Say the lines in your own words. The order and the timings matter more than the wording.

## Setup (10 min before)
- Optional, for the Telegram prize: make the bot (BotFather, `/newbot`), paste the token into `.env` as
  `TELEGRAM_BOT_TOKEN`, run the bridge, send the bot "hi". The bridge prints the chat id; put it in `.env` as `TELEGRAM_CHAT_ID`.
- Optional, for the spoken fix: put a Gemini key in `.env` as `GEMINI_API_KEY`. Without it, HOLD shows presets (still fine).
- Four terminals: `npm run bridge`, `npm run dev`, `npm run sim`, then `cd demo-project && claude`.
- Screen layout: simulator (glasses) big on the left, Claude Code terminal on the right, phone with Telegram
  in your hand or mirrored. Recorder: Win+Alt+R or OBS.
- Close everything that shows keys. Never show `.env`.

---

## 0:00-0:12 The problem
Screen: Claude Code waiting on "Do you want to run this command?" while you're away from the desk.
Say: "Coding agents stop and wait for you all the time. If you're away from the screen, the work just sits there. Or worse, you approve everything without reading it."

## 0:12-0:35 Approve in one tap, and read the change first
1. In Claude Code ask: "add a /health route to server.js". The Edit card shows `edit server.js (+3 -1)` with the changed lines. SWIPE once to show the next page of the diff. TAP.
Say: "One card. I can read the actual change on my glasses, swipe through it, and approve with one tap."

## 0:35-1:00 Say no, and say why (the hero shot)
1. Ask Claude: "run the database migration". The card: `npm run db:migrate -- --env=production [HIGH] touches production`.
2. Show one TAP: it does NOT approve, it asks "TAP AGAIN to approve". Say: "High risk needs two taps." Then 2xTAP back.
3. HOLD and say "use the dev database instead" (or HOLD, pick the first preset, TAP). Glasses: FIX SENT.
   Show Claude Code: it read the fix and re-runs with `--env=dev`.
Say: "A plain no just stops the agent. A fix tells it what to do instead."

## 1:00-1:15 When a step fails
`npm test` fails (express is not installed on purpose). The glasses show `STEP FAILED: ... Cannot find module 'express'`.
HOLD, pick "Install the missing package, then retry", TAP. Claude installs it and tries again.

## 1:15-1:30 Done, and the next task from your glasses
When Claude finishes, the DONE card shows its summary. HOLD and say "add a test for the health route" (or pick the preset "Run the tests and fix anything red").
Claude keeps going. (Do not ask it to commit: demo-project sits inside the Agent Pager repo.)
Say: "When it's done, it tells me, and I give the next task from my glasses. I never touched the keyboard."

## 1:30-1:45 Telegram (only if the bot is set up)
Trigger one more request. The same card shows up in Telegram with Approve / Deny. Tap Deny in Telegram; the glasses card clears ("ANSWERED IN TELEGRAM").
Say: "No glasses on? The same card is in Telegram. Answer in either place and the other one updates."

## 1:45-2:00 Safe by default + close
Show the idle screen tally ("TODAY: 3 approved, 2 fixes, 1 task") and the phone page history for 2 seconds.
Then leave one card unanswered; the countdown hits 0 and it says TIMED OUT -> DENIED.
Say: "No answer means no. If the bridge is down, it's a no. Nothing ever approves on its own, and the hooks only live in this one project."
Close: "Agent Pager: your agent asks, your glasses answer."

## Don'ts
- Don't show `.env`, the bot token, or any API key.
- Don't record in the last hour before the deadline.
- If the spoken fix is slow or mishears, use the preset. That's part of the design, not a failure.
