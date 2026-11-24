# Agent Pager

Your coding agent asks; your glasses answer. A Claude Code permission prompt shows up as one card
on Even Realities G2 glasses. Tap to approve, double tap to deny. No answer in 60 s = deny.

## Run (Windows, Git Bash)
```
npm install
npm run bridge          # terminal 1: local bridge on 127.0.0.1:8787
npm run dev             # terminal 2: glasses app on :5173
npm run sim             # terminal 3: Even Hub simulator (automation API on :9898)
cd demo-project && claude   # terminal 4: any permission prompt now goes to the glasses
```
Mock mode without the bridge: `npm run sim:mock`.

See DESIGN.md (how it works, safety rules) and RESEARCH.md (SDK facts).
