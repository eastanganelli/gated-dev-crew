# Hooks: `guard.js`

**English** · [Español](../es/hooks.md) · [Docs index](README.md)

`~/.claude/hooks/guard.js` is registered in `settings.json` by the installer. It is the part of the crew that does not depend on the model following instructions.

On Linux and macOS it is launched through `hooks/run.sh`, which finds node even when the app was opened from the desktop and nvm, fnm, volta or Homebrew are not in its `PATH`.

**Fails open**: if anything internal fails (bad input, a missing library), it blocks nothing. **Blocking** = exit code 2 plus a message on stderr, which Claude receives as the reason and can act on.

## Modes

| Mode | Event (matcher) | What it does |
|---|---|---|
| `loop` | PreToolUse `Bash\|Grep\|Glob\|Read` | Blocks the same call repeated `GUARD_MAX_REPEAT` times with no file change in between. For crew agents, blocks downloads and global installs (`curl -o`, `wget`, `curl \| sh`, `winget`, `pip install`, `npm -g`, `go install`…) and points to `ensure-tools.js`. Applies the [git policy](git-policy.md). For the Tech Leader in the main thread, allows only read-only git, `plan.js` and `commit.js` (plus `cd`, `head`, `tail`, `grep`, `wc`, `cat`). |
| `reset` | PostToolUse `Edit\|Write\|MultiEdit` | Clears the repeat counters. |
| `spawn-pre` | PreToolUse `Agent\|Task` | Caps parallel subagents (`GUARD_MAX_PARALLEL`). Flow gates, below. |
| `spawn-start` | SubagentStart | Turns the reservation into an active slot, remembers the brief's mode, task and test budget, and tells the agent its model, effort and your authorizations (`RUNTIME: …`). |
| `user-prompt` | UserPromptSubmit | Records what you authorize in the chat, below. |
| `spawn-done` | SubagentStop | Frees the slot; logs the transcript for [`usage-report`](tools/usage-report.md). |
| `write-guard` | PreToolUse `Edit\|Write\|MultiEdit\|NotebookEdit` | Tech Leader: writes only `.gdc/plan.json`. Subagents: write zones and test budget, below. |
| `plan-hint` | SessionStart | Clears the session's authorizations (except after auto-compaction). If there is a `.gdc/plan.json`, tells Claude. |
| `ctx` | PostToolUse `Agent\|Task` | Measures the Tech Leader's context; past `GUARD_CTX_LIMIT` or `GUARD_PHASE_AGENTS` it asks to close the phase. |

## Flow gates (`spawn-pre`)

| Agent | Blocked when | Message tells it to |
|---|---|---|
| `unit-tester` | `mode` missing; `mode: write+run` but [`change-detect`](tools/change-detect.md) finds no new or modified functions/methods in the brief's `changed` | Relaunch with `mode: run` (or skip it if there is no code). Does not count as a retry. |
| `qa` | `surface` is not `ui`, `api` or `both`; `mode` missing | Not invoke `qa` for `surface: none`. |
| `ui-designer` | `mode` is not `propose`, `review` or `apply` | Add the mode. |

For `unit-tester` it also stores the analysis in `.gdc/changes/<task>.json` (used by `test-budget.js`).

## Power gate

Applies to every crew agent: `level: hard|max` in the brief requires the matching `model`/`effort`, and going above `model_max`/`effort_max` requires your authorization. See [Configuration](configuration.md#power-per-task).

## Temporary authorizations

You type them in the chat, at the start of the message. The model cannot write them for you.

| You type | Effect |
|---|---|
| `autorizo unit-tester write+run T-003` | Lets it edit tests even though no function changed |
| `autorizo qa write+run`, `autorizo ui-designer apply` | Same idea for their modes |
| `autorizo debugger tests` | Adds a write zone: `tests`, `docs`, `codigo` or `ui` |
| `autorizo dev-coder fable max T-003` | Lifts the model and effort ceiling |
| `revocar` | Removes all of them |

With a task ID it applies only to that task. They last for this session: `/clear`, a new chat or `--resume` start with none. When an agent needs one it returns `REQUEST: mode`, and the Tech Leader gives you the exact phrase. `aprobar T-003` is for commits: see [Git policy](git-policy.md#approving).

## Write zones and test budget (`write-guard`)

| Agent | May write | Never |
|---|---|---|
| `dev-coder`, `debugger` | Anything except tests and docs | Unit tests, e2e/API tests, docs |
| `unit-tester` | Unit tests (`unit_test_globs`); nothing in `run` mode | Product code, e2e/API tests |
| `qa` | e2e/API tests (`e2e_globs`) and `playwright.config.*`; nothing in `run` mode | Product code, unit tests |
| `ui-designer` | Only in `apply`: UI files (`ui_globs`) and `design_tokens` | Logic, tests, docs |
| `sec-review` | Nothing | — |
| `documenter` | Not restricted by the hook (its prompt limits it to docs and comments) | — |

**Test budget**: each Edit/Write/MultiEdit is measured as "test cases after minus before" (`it(`, `test(`, `testWidgets(`, `[Fact]`, `[Theory]`, `[Test]`, `def test_`, `TEST(`, `TEST_F(`, `func Test`, `#[test]`, `@Test`…). Once the running total for that agent would pass its budget (`unit-tester`: from `change-detect`, 3 per symbol, max 10; `qa`: `e2e_budget_max`, 8), the write is blocked.

## Limits

- Zones cover Edit/Write/MultiEdit/NotebookEdit. A file written from Bash (`echo >`, `sed -i`) is not covered.
- Symbol detection is regex-based (see [`change-detect`](tools/change-detect.md)): unusual syntax can be misread.

## Variables

`GUARD_MAX_REPEAT`, `GUARD_MAX_PARALLEL`, `GUARD_TTL`, `GUARD_PENDING_TTL`, `GUARD_CTX_LIMIT`, `GUARD_PHASE_AGENTS`: see [Configuration](configuration.md#2-environment-variables). With `GDC_HARNESS=1` (sessions started by the [harness](harness.md)) the hook does nothing: the harness has its own controls.

## Code

`payload/hooks/guard.js` plus the shared library in `payload/tools/lib/` (`project.js`, `changes.js`, `git-policy.js`, `plan.js`, `commit.js`, `commit-msg.js`). Tests: `test/tools.test.js`.
