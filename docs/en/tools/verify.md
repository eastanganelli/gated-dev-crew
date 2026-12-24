# verify.js

**English** · [Español](../../es/tools/verify.md) · [Tools](README.md)

Runs a task's build, tests, lint and security checks as plain processes, without spending agent tokens, and stores the evidence that [`commit.js`](commit.md) requires. An agent saying "tests pass" is not enough to commit.

```bash
node ~/.claude/tools/verify.js T-001             # what the task needs
node ~/.claude/tools/verify.js T-001 T-002       # a batch: one build for all
node ~/.claude/tools/verify.js T-001 --full      # full suites, e2e/API included
node ~/.claude/tools/verify.js T-001 --dry-run   # show the commands without running them
```

The task needs `changed` first: `plan.js set T-001 doing changed=src/a.ts,tests/a.test.ts`.

## What it runs

In this order, stopping at the first failure. The commands come from the project's [configuration](../configuration.md#commands).

| Step | Command | Which files |
|---|---|---|
| build | `build_cmd` | — |
| tests | `test_cmd` | Test files the task touched, plus those named after the changed code (`auth.ts` → `auth.test.ts`, `test_auth.py`, `AuthTests.cs`). With no match, more than 30, or when no other task is left open: the full suite |
| e2e, API | `e2e_cmd`, `api_test_cmd` | Only with that `surface`, and only related specs. No related spec → skipped and reported |
| lint | `lint_cmd` | Changed files, findings on new lines only. Informs, never blocks |
| security | [`sec-scan`](sec-scan.md) | Changed files, new lines only. Secrets on every task, SAST if `sensitive`, dependencies if a manifest changed. A finding does not fail the run, but the commit will ask for your review |

- `{files}` is replaced by the selected files. A placeholder such as `<Clase>` (`dotnet test --filter`) or `<test_dir>` (`pio test -f`) is filled from each test file. For the full suite, that option is removed.
- If the task touched pipelines or containers, it first runs [`pipeline.js --check`](pipeline.md#--check) on them. That failure goes to `devops`.
- Commands with a folder (`test_cmd[api]`) run inside it, and only if the task touched files there. The last task runs those of every folder the plan touched.
- A command with neither `{files}` nor a placeholder (`ctest`, `cargo test`, `make test`) always runs whole.
- `lint_cmd` equal to `build_cmd` runs once.
- `verify_timeout` (540 s) caps the whole run. Raise it only outside Claude Code: its Bash tool stops at 600 s.

## Output

| Output | Exit | Meaning |
|---|---|---|
| `OK T-001 — build ok 3s · tests ok (2 archivos) 5s · lint limpio` | 0 | Verified. `CQ` lines, if any, are lint findings on new lines; `SECRET`, `SAST` and `SCA` lines are security findings. The last line, `SIGUE: …`, is the next step: `debugger`, `code-reviewer` or `commit` |
| `SIN COMANDOS T-001 …` | 0 | No `build_cmd` and nothing to test: the commit will ask for your review |
| `FAIL: T-001 tests` + `kind`, `repro`, `exit`, `log` and the relevant lines | 1 | Goes to `debugger` as is |
| `ERROR: …` | 2 | No plan, no `changed`, or a command with an unfilled placeholder |

The complete log is in `.gdc/changes/T-001.log` until the task is committed.

With several tasks, each gets its own result. A shared failure is reported once, naming the task whose files appear in the output, and `SIN VERIFICAR` lists the ones to run again.

## The evidence

Stored in `.git/gdc-verify.json`: a hash of the task's files plus the commands used. If any of those files or commands changes, it expires and `commit.js` refuses until you verify again. Agents cannot write that file with their editing tools.

It covers the task's files, not the rest of the repo, and related tests are found by name: a test that breaks elsewhere shows up in the full suite of the last task.

Not required for changes that only touch docs, for commits you make from your own terminal, or with `verify: off` in the project's configuration.
