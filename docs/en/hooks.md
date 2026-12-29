# Hooks: `guard.js`

**English** · [Español](../es/hooks.md) · [Docs index](README.md)

`~/.claude/hooks/guard.js` is registered in `settings.json` by the installer. It is the part of the crew that does not depend on the model following instructions.

On Linux and macOS it is launched through `hooks/run.sh`, which finds node even when the app was opened from the desktop and nvm, fnm, volta or Homebrew are not in its `PATH`.

**Fails open**: if anything internal fails (bad input, a missing library), it blocks nothing. **Blocking** = exit code 2 plus a message on stderr, which Claude receives as the reason and can act on.

## Modes

| Mode | Event (matcher) | What it does |
|---|---|---|
| `loop` | PreToolUse `Bash\|Grep\|Glob\|Read` | Blocks the same call repeated `GUARD_MAX_REPEAT` times with no file change in between. For crew agents, blocks downloads and global installs (`curl -o`, `wget`, `curl \| sh`, `winget`, `pip install`, `npm -g`, `go install`…) and points to `ensure-tools.js`; it also blocks publishing, deploying and changing the cloud (`docker push`, `npm publish`, `kubectl apply`, `terraform apply`, `az`/`aws`/`gcloud` that create or change…): that is always yours. Applies the [git policy](git-policy.md). For the Tech Leader in the main thread, asks you before anything beyond looking around and running what the project already has ([console](#tech-leader-console)). |
| `reset` | PostToolUse `Edit\|Write\|MultiEdit` | Clears the repeat counters. |
| `spawn-pre` | PreToolUse `Agent\|Task` | Caps parallel subagents (`parallel_max`, or `GUARD_MAX_PARALLEL`). Team and flow gates, below. |
| `spawn-start` | SubagentStart | Turns the reservation into an active slot, remembers the brief's mode, task and test budget, and tells the agent its model, effort and your authorizations (`RUNTIME: …`). |
| `user-prompt` | UserPromptSubmit | Records what you authorize in the chat, below. |
| `spawn-done` | SubagentStop | Frees the slot; logs the transcript for [`usage-report`](tools/usage-report.md). Records the `VERDICT` of `code-reviewer`; if the line is missing, asks for it once. |
| `write-guard` | PreToolUse `Edit\|Write\|MultiEdit\|NotebookEdit` | Tech Leader: writes only `.gdc/plan.json`. Subagents: write zones and test budget, below. |
| `plan-hint` | SessionStart | Clears the session's authorizations (except after auto-compaction). If there is a `.gdc/plan.json`, tells Claude. |
| `ctx` | PostToolUse `Agent\|Task` | Measures the Tech Leader's context; past `GUARD_CTX_LIMIT` or `GUARD_PHASE_AGENTS` it asks to close the phase. |

## Flow gates (`spawn-pre`)

| Agent | Blocked when | Message tells it to |
|---|---|---|
| `unit-tester` | `mode` missing; `mode: write+run` but [`change-detect`](tools/change-detect.md) finds no new or modified functions/methods in the brief's `changed` | Skip `unit-tester` and go on with [`verify.js`](tools/verify.md), which runs the existing tests. Does not count as a retry. |
| `qa` | `surface` is not `ui`, `api` or `both`; `mode` missing | Not invoke `qa` for `surface: none`. |
| `ui-designer` | `mode` is not `propose`, `review` or `apply` | Add the mode. |
| `code-reviewer` | `changed` missing; the task has no valid evidence from [`verify.js`](tools/verify.md) | Run `verify.js` first. Does not count as a retry. |
| `dev-coder`, `devops` | The project's `CLAUDE.md` has no `project_type`, `project_structure` or `project_context` | Ask you. Does not count as a retry. |

For `unit-tester` it also stores the analysis in `.gdc/changes/<task>.json` (used by `test-budget.js`).

## Team gate

Lets several agents work at once only when it is safe: the table is in [Workflow](workflow.md#working-as-a-team). It also blocks a `dev-coder` whose task still has uncommitted `deps` or shares files with one in progress, and `verify.js` while someone is writing. The message starts with `BLOQUEADO (equipo)` and means "not yet": it is not an error and does not count as a retry.

**File ownership** (`write-guard`): a file belongs to the open task that lists it, or to the first one that writes it. An agent on another task gets `lo está usando T-00N`. When several agents of the same type start together, the hook tells them apart by reading the `task_id` in each one's transcript; if it cannot, it does not enforce ownership.

An agent holds its slot until it ends. Claude Code does not always fire SubagentStop (for example, at the turn limit): in that case the hook reads the end notice in the session transcript. If the notice arrived and the slot is still taken, write `liberar T-001` (or `liberar qa` when it has no task). Make sure that agent is no longer working.

Two tasks clash when they name the same file, or when one names a folder that contains what the other names.

## Turns

The hook counts each subagent's turns. With 4 left it warns the agent, and the last one is kept for the report: anything unfinished goes in a `PARTIAL` line. The cap is 15 for `dev-coder`, `debugger` and `code-reviewer`, 20 for `unit-tester` and `ui-designer`, 25 for `qa` and `devops`, and 10 for `documenter`. `level: hard` or `max` doubles it. Each agent's `maxTurns` is higher on purpose: it is the fallback, and it cuts without a report.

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
| `autorizo consola docker build` | The Tech Leader runs that command, with any arguments, without asking |
| `autorizo consola` | Same for any command |
| `revocar` | Removes all of them |
| `liberar T-001` | Frees the slot of an agent that has ended but is still recorded as active |

With a task ID it applies only to that task. They last for this session: `/clear`, a new chat or `--resume` start with none. When an agent needs one it returns `REQUEST: mode`, and the Tech Leader gives you the exact phrase. `aprobar T-003` is for commits: see [Git policy](git-policy.md#approving). `aprobar comandos` saves the project commands that [`init.js`](tools/init.md) proposed.

## Tech Leader console

With `claude --agent tech-leader`:

| Command | What happens |
|---|---|
| Look: `ls`, `cat`, `grep`, `find`, `git log`, `docker ps`, `--version`… | Runs |
| Run what the project has: `npm run X`, `npm test`, `npm ci`, `node file.js`, the commands in `CLAUDE.md`, the crew's tools | Runs |
| Anything else: `npm install <package>`, `node -e`, `npx` of a package you do not have, `docker run`, `rm`, writing a file with `>`, `sudo`, a script outside the project, an `npm run` that deploys or never ends (`dev`, `start`) | Claude Code asks you, with the reason |
| Git that writes, push, publish, deploy, global installs | Blocked, even with permission |

- "Runs" means this hook does not stop it. Claude Code may still ask, according to your own [permissions](configuration.md#4-permissions).
- To stop being asked: `autorizo consola <command>` for this session, or a [rule](tools/rules.md) for this project: `node ~/.claude/tools/rules.js --allow-cmd tech-leader "dotnet *"` and then `aprobar reglas`. Writing files and `sudo` are always asked, except with `autorizo consola` alone.
- In `bypassPermissions` and `dontAsk` modes the question may never reach you, so the hook blocks and the Tech Leader gives you the phrase to type.
- In [unattended runs](tools/gdc-run.md) nobody can answer: it blocks and leaves the command in your pending list.
- With `/pipeline` your normal session acts as Tech Leader: this table is an instruction, not a hook limit, and Claude Code's permissions apply.

## Project rules

Before applying its own limits, `guard.js` looks at the project's hook (`.gdc/hook.js`), then its rules (`.gdc/config.json`), and then your global rules (`~/.claude/gdc.json`). The first one with an opinion decides, so the project takes priority. The message says which level blocked: `regla de este proyecto` or `regla global`. Details: [rules](tools/rules.md).

An agent cannot write those files. `aprobar reglas` in the chat approves what loosens a limit.

## Write zones and test budget (`write-guard`)

| Agent | May write | Never |
|---|---|---|
| `dev-coder`, `debugger` | Anything except tests and docs | Unit tests, e2e/API tests, docs |
| `unit-tester` | Unit tests (`unit_test_globs`); nothing in `run` mode | Product code, e2e/API tests |
| `qa` | e2e/API tests (`e2e_globs`) and `playwright.config.*`; nothing in `run` mode | Product code, unit tests |
| `ui-designer` | Only in `apply`: UI files (`ui_globs`) and `design_tokens` | Logic, tests, docs |
| `code-reviewer` | Nothing | — |
| `documenter` | Not restricted by the hook (its prompt limits it to docs and comments) | — |
| `devops` | Pipelines, containers and local command files (`ops_globs`) | Product code, tests, docs |

**No Go**: no crew agent can create `.go` files or a `go.mod` in a project that has none.

**Test budget**: each Edit/Write/MultiEdit is measured as "test cases after minus before" (`it(`, `test(`, `testWidgets(`, `[Fact]`, `[Theory]`, `[Test]`, `def test_`, `TEST(`, `TEST_F(`, `func Test`, `#[test]`, `@Test`, RSpec, PHPUnit, XCTest, ExUnit…). Once the running total for that agent would pass its budget (`unit-tester`: from `change-detect`, 3 per symbol, max 10; `qa`: `e2e_budget_max`, 8), the write is blocked.

## Limits

- Zones cover Edit/Write/MultiEdit/NotebookEdit. A file written from Bash (`echo >`, `sed -i`) is not covered.
- Symbol detection is regex-based (see [`change-detect`](tools/change-detect.md)): unusual syntax can be misread.

## Variables

`GUARD_MAX_REPEAT`, `GUARD_MAX_PARALLEL`, `GUARD_TTL`, `GUARD_PENDING_TTL`, `GUARD_CTX_LIMIT`, `GUARD_PHASE_AGENTS`: see [Configuration](configuration.md#2-environment-variables).

## Code

`payload/hooks/guard.js` plus the shared library in `payload/tools/lib/` (`project.js`, `changes.js`, `git-policy.js`, `plan.js`, `verify.js`, `commit.js`, `commit-msg.js`, `setup.js`, `detect.js`, `ops.js`, `rules.js`). Tests: `test/tools.test.js`.
