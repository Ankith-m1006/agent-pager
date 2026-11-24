# demo-project

A throwaway project for the Agent Pager demo. Its `.claude/settings.json` adds a
PermissionRequest hook that sends every permission prompt to the local bridge
(`npm run bridge` in the parent folder) and waits for a tap on the glasses.
No answer in 60 s = deny. Run `claude` from THIS folder only.
