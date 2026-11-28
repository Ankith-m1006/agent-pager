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

## 0:12-0:40 Approve in one tap
1. In Claude Code ask: "add a `/health` route and run the tests". When it asks to run `npm test`, the card appears on the glasses: `Bash WANTS TO RUN: npm test [LOW]`.
2. TAP (simulator click). The glasses say APPROVED and Claude carries on.
Say: "One card, one tap. The glasses show what it wants to run, in which repo, and how risky it is."

## 0:40-1:10 Say no, and say why (the hero shot)
1. Ask Claude: "run the database migration". The card: `npm run db:migrate -- --env=production [HIGH] touches production`.
2. HOLD and say "use the dev database instead" (or HOLD, then pick the first preset and TAP).
3. Show the glasses: FIX SENT. Then show Claude Code: it read the fix and re-runs with `--env=dev`.
Say: "A plain no just stops the agent. A fix tells it what to do instead. I spoke one sentence, and it went straight back to Claude."

## 1:10-1:30 When a step fails
1. Ask Claude to run something that fails (`npm test` with a missing package, or `node missing.js`).
2. The glasses show `STEP FAILED: ... Cannot find module`. HOLD, pick "Install the missing package, then retry", TAP.
3. Claude installs it and tries again.
Say: "Failures come to you too. A hint from your glasses goes into Claude's next try."

## 1:30-1:45 Telegram (only if the bot is set up)
Trigger one more request. The same card shows up in Telegram with Approve / Deny. Tap Deny in Telegram; the glasses card clears ("ANSWERED IN TELEGRAM").
Say: "No glasses on? The same card is in Telegram. Answer in either place and the other one updates."

## 1:45-2:00 Safe by default + close
Leave one card unanswered; the countdown hits 0 and it says TIMED OUT -> DENIED.
Say: "No answer means no. If the bridge is down, it's a no. Nothing ever approves on its own, and the hooks only live in this one project."
Close: "Agent Pager: your agent asks, your glasses answer."

## Don'ts
- Don't show `.env`, the bot token, or any API key.
- Don't record in the last hour before the deadline.
- If the spoken fix is slow or mishears, use the preset. That's part of the design, not a failure.
