# usage-report.js

**English** · [Español](../../es/tools/usage-report.md) · [Tools](README.md)

How many tokens each crew agent used.

```bash
node ~/.claude/tools/usage-report.js                 # all recorded sessions
node ~/.claude/tools/usage-report.js --last 3        # last 3 sessions
node ~/.claude/tools/usage-report.js --since 2026-11-20
node ~/.claude/tools/usage-report.js --session <id>
node ~/.claude/tools/usage-report.js --json
```

It reads `~/.claude/tools/usage-log.jsonl` (written by `guard.js` when each subagent finishes) and the Claude Code transcripts (subagents and main session), and adds up input, cache and output tokens per agent and model.

**Cost** is an estimate with API prices per million tokens (`PRICES` table, editable), including each model's own cache-read price and the higher Haiku 5.5 rate for requests over 100k input tokens. On subscription plans it is not what you pay, but it shows the relative weight of agents and models.

Measure 2–3 real tasks before and after each change to the crew, and also note debugger cycles and escalations: saving tokens is pointless if quality drops.
