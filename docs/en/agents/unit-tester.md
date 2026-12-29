# unit-tester

**English** · [Español](../../es/agents/unit-tester.md) · [Agents](README.md)

Unit tests for one task, and only for what changed. UI and API tests are not its job (that is [`qa`](qa.md)).

- **Runs**: step c, after `dev-coder DONE`. Only for types `feat`, `fix` and `test`.
- **Input**: `task_id`, `mode`, `changed`, `test_cmd`, `acceptance`, optional `cov_cmd`.
- **Tools**: `Read`, `Write`, `Edit`, `Grep`, `Glob`, `Bash`. Model Sonnet 5.6 / medium (Haiku / low in `run`), max 20 turns (twice that with `level: hard`).

## Modes

| Mode | When | Does |
|---|---|---|
| `write+run` | types `feat`, `fix` | Writes a few tests for the new/modified symbols, runs targeted tests |
| `write+run` authorized by you | type `test`, no code change | Fixes, updates or adds tests as asked, without weakening assertions |
| `run` | fallback, only if [`verify.js`](../tools/verify.md) cannot run those tests | Runs affected tests only; never writes files |

The hook runs [`change-detect`](../tools/change-detect.md) on `changed`. With no new or modified functions/methods, `write+run` is refused and the Tech Leader skips it: `verify.js` runs the existing tests.

## Workflow (`write+run`)

1. `change-detect.js --changed "<changed>"` → target symbols and budget. With `cov_cmd`: run it, then [`changed-coverage`](../tools/changed-coverage.md) → only uncovered changed lines need tests.
2. Reads 1–2 existing test files for style; greps for coverage of each target.
3. Writes only three kinds of tests, for target symbols only:
   - **Acceptance**: one per uncovered `acceptance` item (the only place a happy path is allowed).
   - **Edge**: empty/null, limits, off-by-one, overflow, invalid input, dependency failure, concurrency.
   - **Security**: OWASP Top 10:2025 categories that apply to the touched code.
4. Runs `test_cmd`; fixes its own failing test once; a product failure is `PROD BUG` (never weakens the test).

The full suite is run by `verify.js` on the last task of the plan.

## Limits

- **Budget**: 3 tests per new/modified symbol, max 10 per task (`test_budget_per_symbol`, `test_budget_max`). Enforced by the hook. Priority when capped: acceptance > security > edge.
- No tests for unchanged code, getters/setters, already covered happy paths, heavy mocks or mass snapshots. Max 1 new test file per task.
- Writes only unit test files (`unit_test_globs`); never product code. Max 2 test commands per run. Read-only git.

## Output

```
PASS: <task_id> — mode: <mode> — tests: <n> — new: <n>/<budget> (acc, edge, sec) — files: <new test files> — cmd: <command>
FAIL: <test> · kind: test-fail|PROD BUG · at · expected · actual · repro · suspect (guess)
SUMMARY: <task_id> — pass: <n> fail: <n> — handoff: debugger|none
BLOCKED: <task_id> — <reason>
```
