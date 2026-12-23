# gdc-run.js

**English** · [Español](../../es/tools/gdc-run.md) · [Tools](README.md)

Inside a chat Claude cannot `/clear` or open a new chat by itself. `gdc-run.js` can: it runs each phase of the plan in a new Claude Code session (`claude -p --agent tech-leader`) with a clean context, unattended.

```bash
node ~/.claude/tools/gdc-run.js "add OAuth login"   # plan and run
node ~/.claude/tools/gdc-run.js                     # continue the existing plan
node ~/.claude/tools/gdc-run.js --approve           # approve what is waiting (the plan, or commits: made with your name), and continue
node ~/.claude/tools/gdc-run.js --status            # show status and exit
```

| Option | Default | Effect |
|---|---|---|
| `--max-phases N` | 5 | Max sessions in this run |
| `--max-budget-usd X` | 5 | Spend cap per session (Claude Code's estimate) |
| `--permission-mode M` | `acceptEdits` | Permission mode of each session |
| `--claude <cmd>` | `claude` | Claude Code executable |
| `--dir <folder>` | current folder, or the one with `.gdc/` | Project root |
| `-- <args…>` | — | Extra arguments passed to `claude` as is |

- **Unattended mode**: the Tech Leader never asks. If the plan needs your OK (more than 3 tasks, ambiguity or API change) or a commit needs your review, the runner stops; check `git diff` and run `--approve`. Anything else for you is printed at the end.
- **Stops when**: the plan is complete, blocked or waiting for OK; a session made no progress; `claude` exits with an error; or `--max-phases` is reached.
- **Permissions**: nobody can approve commands in non-interactive mode, so the commands agents run (build, tests, `~/.claude/tools/`) must be in `permissions.allow` (see [Configuration](../configuration.md#4-permissions)), or the agent reports `BLOCKED` and the runner stops for lack of progress. It never uses `bypassPermissions` on its own.
- Commits follow the [Git policy](../git-policy.md) as in a chat.
