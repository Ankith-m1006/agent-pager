# Agent Pager design

One job: when a coding agent needs a human, put ONE card on the glasses and take the answer back in seconds.

```
Claude Code (demo-project)                 laptop                            phone / simulator
  PermissionRequest hook  --POST /api/request-->  bridge (node, :8787)  <--GET /api/pending (1s)--  glasses app (WebView)
  (held open, waits)                          holds request, 60 s timer         card on G2: tool, command, repo, risk
                         <--{decision}----------  /api/decide  <------------------  TAP / 2xTAP / HOLD+speak
                                                   |  same card -> Telegram bot (inline Approve / Deny buttons)
```

## Rules (safety)
1. Only an explicit human action approves: a tap on the glasses or the Approve button in Telegram (owner chat only).
2. Fail closed everywhere: bridge timeout (60 s) = DENY; bridge unreachable = DENY; bad reply = DENY;
   a late tap after the timeout shows "NOT DELIVERED -> DENIED" on the glasses.
3. The hook lives ONLY in `demo-project/.claude/settings.json`. Nothing in the user's global or other settings.
4. Risk label (`bridge/risk.mjs`) is a hint for the human, never a decision. No auto-approve list.
5. Bridge binds to 127.0.0.1 by default. For real glasses the phone must reach it: set `PAGER_HOST=0.0.0.0`
   on a trusted LAN only, and (next step) require a shared pairing token on `/api/decide`.
6. Tokens/keys only in `.env` (gitignored). Never logged.

## Pieces
- `demo-project/.claude/hooks/pager.mjs`: reads hook JSON from stdin, POSTs to the bridge, prints
  `{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"|"deny","message"?}}}`.
  Hook timeout in settings = 90 s (> bridge 60 s, so the bridge's DENY always lands first).
  Note: exit code 2 is NOT a deny for PermissionRequest; we always print the decision object.
- `bridge/server.mjs` (zero deps): `POST /api/request` (held open), `GET /api/pending`, `POST /api/decide`,
  `GET /api/history`, `GET /api/ping`.
- `src/main.ts`: glasses app. 3 text containers (header / body with event capture / footer countdown).
  TAP = approve (after 350 ms, so a double tap can win), 2xTAP = deny, ignores input for 800 ms after
  a card appears (no accidental approve of a card you have not read).

## Card (576 x 288)
```
AGENT PAGER   demo-api   [HIGH]
Bash WANTS TO RUN:
> npm run db:migrate -- --env=production

Risk HIGH: touches production
TAP ok   2xTAP deny   HOLD speak   41s
```

## Spoken fix (built 28 Nov)
HOLD on a card -> if the bridge has a speech-to-text key, `audioControl(true, Glasses)` and the app buffers the PCM
frames (16 kHz, 16-bit, mono, max 15 s); RELEASE -> one `POST /api/transcribe` (raw PCM) -> the bridge wraps it as
WAV and transcribes (Gemini first, else OpenAI; key only in the bridge). The heard text becomes the first option
in the fix list, above 3 presets. No key = the list opens straight away with the presets.
Fix list: SWIPE up/down to pick, TAP to send (350 ms double-tap guard), 2xTAP back to the card, HOLD to re-record.
Send on a permission card = DENY with `message` = the fix, which Claude Code shows to Claude, so it retries the right way.

## Failing step (built 28 Nov)
`PostToolUseFailure` hook (matcher Bash, timeout 45 s) -> the same `POST /api/request`, kind `failure`, held open
for 30 s (`PAGER_FAILURE_TIMEOUT_SEC`). Card: `STEP FAILED: npm test -> Error: Cannot find module 'express'`.
TAP/2xTAP = dismiss (hook prints nothing). HOLD = hint list (spoken or preset); the hint goes back as
`hookSpecificOutput.additionalContext`. Timeout = nothing said, the agent carries on. This hook can never block or approve.

## Telegram (built 28 Nov; Ankith creates the bot)
- Ankith: BotFather -> `/newbot` -> paste token into `.env` as `TELEGRAM_BOT_TOKEN`; send the bot one message;
  we read his chat id once via `getUpdates` and store `TELEGRAM_CHAT_ID` (only that chat is accepted).
- Keys are read ONLY from this project's .env (bridge/env.mjs drops any shell-wide TELEGRAM_BOT_TOKEN etc.).
  If TELEGRAM_CHAT_ID is empty, the first private message to the bot pairs it and the bridge prints the chat id once.
- Bridge: on new request, `sendMessage` with the card text + inline keyboard [Approve] [Deny] (failure: [Dismiss]);
  reply to the card message with text or a voice note = a fix;
  long-poll `getUpdates` (no public webhook needed); callback -> `finish(id, ...)` with `via: 'telegram'`.
  When decided anywhere, `editMessageText` to show "Approved on glasses" so both channels stay in sync.
  Voice note reply in Telegram -> same STT path -> fix message.
- Zero dependencies (plain `fetch` to api.telegram.org).
