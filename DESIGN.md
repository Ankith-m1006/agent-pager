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
1. Only an explicit human action approves: a tap on the glasses (or the Approve button in Telegram, later).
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

## Spoken fix (next)
HOLD (LONG_PRESS_EVENT) -> `audioControl(true, Glasses)`, stream PCM frames to `POST /api/audio/:id`;
RELEASE -> bridge wraps PCM as WAV, transcribes (Gemini free tier or existing OpenAI key; see RESEARCH.md),
glasses show `FIX: "use the dev database instead"  TAP send / 2xTAP cancel`. Send = DENY with
`message: "The user answered on their glasses: use the dev database instead"`, which Claude Code shows to
Claude, so it retries the right way. Fallback: a list of 3 preset fixes (swipe + tap) when STT is off.

## Failing step (next)
`PostToolUseFailure` hook (stdin has `error`) -> bridge `POST /api/notify` -> card "STEP FAILED: npm test ->
Error: Cannot find module 'express'"; TAP = dismiss, HOLD = speak a hint. A hint is returned to Claude
through the next PermissionRequest/`additionalContext` (PostToolUseFailure can only add context, not block).

## Telegram (plan; Ankith creates the bot)
- Ankith: BotFather -> `/newbot` -> paste token into `.env` as `TELEGRAM_BOT_TOKEN`; send the bot one message;
  we read his chat id once via `getUpdates` and store `TELEGRAM_CHAT_ID` (only that chat is accepted).
- Bridge: on new request, `sendMessage` with the card text + inline keyboard [Approve] [Deny] [Reply with fix];
  long-poll `getUpdates` (no public webhook needed); callback -> `finish(id, ...)` with `via: 'telegram'`.
  When decided anywhere, `editMessageText` to show "Approved on glasses" so both channels stay in sync.
  Voice note reply in Telegram -> same STT path -> fix message.
- Zero dependencies (plain `fetch` to api.telegram.org).
