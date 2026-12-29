# code-reviewer

**English** · [Español](../../es/agents/code-reviewer.md) · [Agents](README.md)

Reads the logic of a change that already builds and passes its tests, and reports only what will actually break. It replaces `sec-review`: the tool-based checks are now [`sec-scan.js`](../tools/sec-scan.md) and cost no tokens.

- **Runs**: when [`verify.js`](../tools/verify.md) prints `SIGUE: code-reviewer`, that is, when the change touches code and is large or critical by the [Git policy](../git-policy.md#what-counts-as-large-or-critical). Once per task. Also once at plan close over the whole diff, unless the plan had a single task that was already reviewed.
- **Input**: `task_id` (`CIERRE` at plan close), `goal`, `changed`, `acceptance`, `sensitive`, `base` at close. It never receives reports from other agents.
- **Tools**: `Read`, `Grep`, `Glob`, `Bash`. Model Sonnet 5.6 / medium (Opus / high for `level: hard`), max 15 turns (twice that with `level: hard`).

## Workflow

1. Reads the diff and works out what the change is meant to do.
2. Maps each acceptance item to the line that satisfies it.
3. Looks in the changed code for wrong behavior, silent failures, broken callers and costs that show up at realistic size. With `sensitive: yes`, also what security tools miss: missing authorization, trusting client input, fail-open errors, crypto misuse, personal data in logs.
4. Tries to disprove each suspect. Only those that survive, with a concrete input or state that triggers them and at least 80% confidence, are reported.

## Limits

- Max 5 findings; zero is a normal result. No style, naming, missing tests, refactor ideas or problems that were already there.
- Never edits files (enforced) and never runs the build or the tests.
- The hook refuses to launch it on a task that `verify.js` has not passed.

## Output

```
REVIEW <path:line> — error|warn — <problem> — when: <what triggers it> — fix: <one line>
UNMET <acceptance item> — <what is missing>
VERDICT: <task_id> — ship|fix — errors <n> — warns <n>
```

`error` goes to `debugger`, `UNMET` to `dev-coder`, and `warn` is listed for you. The hook records the `VERDICT` line, so the Tech Leader cannot make one up; if the line is missing, the hook asks for it once. When a commit waits for your OK, `commit.js` shows the result: `code-review: ok`, `code-review: 1 error (antes del último cambio)` or `sin code-review`.
