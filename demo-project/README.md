# demo-project

A throwaway project for the Agent Pager demo. Its `.claude/settings.json` adds two hooks:
- PermissionRequest: every permission prompt goes to the local bridge (`npm run bridge` in the parent
  folder) and waits for an answer on the glasses or in Telegram. No answer in 60 s = deny.
- PostToolUseFailure (Bash): a failed command shows on the glasses; a hint goes back to Claude.

Demo moments: `npm test` fails first (express is not installed on purpose); `npm run db:migrate -- --env=production`
gets a HIGH risk card. It is all pretend: nothing touches a real database.
Run `claude` from THIS folder only.
