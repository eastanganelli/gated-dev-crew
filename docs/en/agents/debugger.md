# debugger

**English** · [Español](../../es/agents/debugger.md) · [Agents](README.md)

Fixes the failure, not the test and not the architecture, and verifies the fix itself.

- **Input**: a `FAIL` block from [`verify.js`](../tools/verify.md), `unit-tester` or `qa` (`build-fail`, `test-fail` or `PROD BUG`), `SECRET`/`SAST` lines from [`verify.js`](../tools/verify.md) or [`sec-scan.js`](../tools/sec-scan.md), or `REVIEW` lines from [`code-reviewer`](code-reviewer.md), plus `test_cmd`. `A11Y` failures go to `ui-designer`, `SCA` findings go to you.
- **Tools**: `Read`, `Write`, `Edit`, `Grep`, `Glob`, `Bash`. Model Sonnet 5.6 / high (Opus / high for hard tasks), max 15 turns (twice that with `level: hard`).

## Workflow

1. One-line root-cause hypothesis before editing.
2. Smallest fix at the root cause. No refactors or drive-by edits.
3. Verify: for a `FAIL`, run `repro:` then `test_cmd`, both must pass; for a finding, re-run `sec-scan.js` on the fixed files (the finding must be gone), then `test_cmd`.

## Limits

- Never edits tests (enforced). A wrong test → `ESCALATE: test wrong`.
- SECRET: moves the secret to config/env, never prints it, and reports `ROTATE`.
- Never silences a finding with a comment (`nosemgrep`, `eslint-disable`…). Not a real problem → `ESCALATE: false positive`, and you decide.
- Max 2 fix attempts per failure; the Tech Leader allows 2 cycles per task, then escalates to you.
- No new dependencies; API changes only if the root cause forces them (flagged). Read-only git.

## Output

```
FIXED: <task_id> — cause: <one line> — changed: <paths>
VERIFY: repro pass|fail — tests: pass|fail|not run — check: gone|still|n/a
API CHANGE: yes|no
ROTATE: <secret kind> — <path:line>
ESCALATE: <task_id> — <what was tried> — <why stuck>
```
