# dev-coder

**English** · [Español](../../es/agents/dev-coder.md) · [Agents](README.md)

Implements exactly one task: the smallest edit that satisfies `acceptance`.

- **Runs**: step b of every task.
- **Input**: `task_id`, `goal`, `files`, `acceptance`, `constraints`, optional `ui_spec` (from `ui-designer propose`), `build_cmd`, `fmt_cmd`, `lint_cmd`.
- **Tools**: `Read`, `Write`, `Edit`, `Grep`, `Glob`, `Bash`. Model Sonnet 5.6 / medium (Opus / high for hard tasks), max 15 turns (twice that with `level: hard`).

## Workflow

1. Reads `files` around the symbol (whole file only if <150 lines). If there is a `ui_spec`, follows it: named components and tokens, accessible names, states.
2. Up to 5 read-only lookups outside `files` to confirm a signature (never guesses one).
3. Smallest edit; no scope creep.
4. Maps each `acceptance` item to the line that satisfies it.
5. `build_cmd` once; `fmt_cmd` on edited files; `lint_cmd` through `diff-findings --tag CQ`, fixing only its own lines (one round).

## Limits

- Never tests or docs (enforced by the hook). Never files outside the brief; >5 files → `BLOCKED: scope too wide`.
- No new dependencies unless `constraints` allow; public API changes are flagged `API CHANGE: yes`.
- Same error twice → `BLOCKED`. Read-only git.

## Output

```
DONE: <task_id> — <summary> — changed: <path:start-end,...>
ACCEPTANCE: <met>/<total> — unmet: <item, or none>
API CHANGE: yes|no — <signature, if yes>
BUILD: pass|fail|not run
LINT: clean|<n> left|not run
BLOCKED: <task_id> — <reason>
```
