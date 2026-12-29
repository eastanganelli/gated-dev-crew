# plan.js

**English** · [Español](../../es/tools/plan.md) · [Tools](README.md)

Reads and updates `.gdc/plan.json` so the Tech Leader never has to read or rewrite the whole file.

The file is for Claude, not for people: one line per open task, empty fields omitted. A committed task is deleted (git log keeps it) and the plan is deleted when it closes. The only leftover is `.gdc/last.json`, one line that is overwritten each time. Anything you need to know is said in the chat.

```bash
node ~/.claude/tools/plan.js status                  # board: in progress, in review, ready, waiting, blocked (what "estado" shows)
node ~/.claude/tools/plan.js next                    # what is in progress and what can be launched now, or the closing data (--all: full detail)
node ~/.claude/tools/plan.js check                   # validate a newly written plan and show which tasks go together
node ~/.claude/tools/plan.js set T-001 done changed=src/a.ts:1-9,tests/a.test.ts api=yes
node ~/.claude/tools/plan.js add "fix(api): handle null" files=src/a.ts
node ~/.claude/tools/plan.js drop T-001 | note "…" | human "…" | wait | ok | close
```

`deps=T-001,T-002` lists the tasks that must be committed first. Unknown tasks, cycles and dependencies on a later phase are rejected. Dropping a task removes it from the `deps` of the others.

`check` warns (without rejecting) when a task declares folders or more than 5 files. A folder clashes with everything inside it.

`note` and `human` take up to 600 characters; a longer line is rejected. The last 5 notes are kept, and those that only name closed tasks, which `next` marks `[obsoleta]`, go first.

Task states: `todo`, `doing`, `done` (not committed yet), `review` (waiting for your OK), `blocked`. `done` requires `doing` first: that is when it records which files you already had modified.

The plan files are excluded through `.git/info/exclude`, without touching your `.gitignore`.

## Coming from `plan.md`

```bash
node ~/.claude/tools/plan.js migrate   # converts an unfinished .gdc/plan.md
node ~/.claude/tools/plan.js clean     # deletes plan.md, archive/ and changes/ (your terminal only)
```
