# DoraHacks BUIDL: Agent Pager (Heads Up hackathon)

Deadline: **Mon 30 Nov 01:29 IST** (29 Nov 23:59 Dubai). Track: **4, AI Assistants & Work (Claude)**.
Also counts for: **Best Telegram integration** (only if the bot is in the video).

## Ankith's steps, in order (Sun 29 Nov evening)
1. Record the video (docs/VIDEO-SCRIPT.md), upload to YouTube as Unlisted or Public.
2. Make the repo public: type this in Claude Code:
   `! cd C:/Users/ankit/hacktober-2026/hackathons/even-realities-agent-pager && gh repo create Ankith-m1006/agent-pager --public --source . --push`
3. On dorahacks.io/hackathon/even-realities: Submit BUIDL, paste the fields below, pick Track 4, add the repo + video links.
4. Tell me the BUIDL link so I log it.

## Fields (paste; edit in your own words if you like)

**Name:** Agent Pager

**One-liner:** Your coding agent asks; your glasses answer. Approve, deny or speak a fix for Claude Code in one tap.

**Description:**
Coding agents like Claude Code stop and wait for a human many times an hour: "can I run this command?", "this
step failed, what now?". Away from the desk, the work stalls. At the desk, people approve without reading.

Agent Pager puts that moment on the Even Realities G2 as one card: what the agent wants to run, in which repo,
and a risk label (production, force push, secrets...). TAP approves. Double tap denies. HOLD and speak a fix,
like "use the dev database instead", and that sentence goes straight back to Claude as the reason, so it retries
the right way. Failed steps show up too, and a spoken hint goes into Claude's next try.

The same card appears in Telegram with Approve / Deny buttons, and you can reply with text or a voice note.
Answer in either place and the other one updates.

When Claude finishes, a DONE card shows what it did. Hold and say the next task, and Claude keeps working:
a whole session run from your glasses. File edits show the actual changed lines, which you page through with a
swipe before approving. High-risk commands (production, force push, secrets) need a second tap. Several
requests queue up with a "+2 waiting" badge, and the idle screen keeps today's tally.

It is safe by default: no answer in 60 seconds is a deny, an unreachable bridge is a deny, a late tap is refused,
and nothing ever approves on its own. The hooks live only in one project's settings.

**How it's built:**
- Claude Code hooks (`PermissionRequest`, `PostToolUse`/`PostToolUseFailure`, `Stop`) post each event to a small local bridge
  (Node, zero dependencies) that holds the request open until a human answers.
- Glasses app: TypeScript web app on the Even Hub SDK (text containers, touch/ring events, glasses mic).
  Built and tested in the Even Hub simulator.
- Spoken fix: the glasses mic records while you hold; the bridge turns it into text with Gemini
  (the key never reaches the glasses). Three preset fixes work with no network at all.
- Telegram: Bot API long polling, inline buttons, owner chat only.
- 17 end-to-end tests for the bridge and every hook, plus runs against the real Claude Code CLI.

**Read and write:** read = one card with the command and its risk; write = one tap, or one spoken sentence, in seconds.

**Links:** repo https://github.com/Ankith-m1006/agent-pager · video https://youtu.be/MXsUYUA9eac

## Before you submit, check on the page
- Is a public repo required at submission? (We make it public at step 2 anyway.)
- Video length limit and any required tags.
