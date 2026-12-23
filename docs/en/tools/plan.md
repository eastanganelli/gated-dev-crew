# plan.js

**English** · [Español](../../es/tools/plan.md) · [Tools](README.md)

Reads and updates `.gdc/plan.json` so the Tech Leader never has to read or rewrite the whole file.

The file is for Claude, not for people: one line per open task, empty fields omitted. A committed task is deleted (git log keeps it) and the plan is deleted when it closes. The only leftover is `.gdc/last.json`, one line that is overwritten each time. Anything you need to know is said in the chat.

```bash
node ~/.claude/tools/plan.js status                  # short summary (what "estado" shows)
node ~/.claude/tools/plan.js next                    # only the next open task, or the closing data
node ~/.claude/tools/plan.js check                   # validate and normalize a newly written plan
node ~/.claude/tools/plan.js set T-001 done changed=src/a.ts:1-9,tests/a.test.ts api=yes
node ~/.claude/tools/plan.js add "fix(api): handle null" files=src/a.ts
node ~/.claude/tools/plan.js drop T-001 | note "…" | human "…" | wait | ok | close
```

Task states: `todo`, `doing`, `done` (not committed yet), `review` (waiting for your OK), `blocked`. `done` requires `doing` first: that is when it records which files you already had modified.

The plan files are excluded through `.git/info/exclude`, without touching your `.gitignore`.

## Coming from `plan.md`

```bash
node ~/.claude/tools/plan.js migrate   # converts an unfinished .gdc/plan.md
node ~/.claude/tools/plan.js clean     # deletes plan.md, archive/ and changes/ (your terminal only)
```
