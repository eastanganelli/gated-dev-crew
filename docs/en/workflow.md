# Workflow

**English** · [Español](../es/workflow.md) · [Docs index](README.md)

## Starting

```bash
claude --agent tech-leader      # CLI: a session with the orchestrator
```

In Desktop or any session: `/pipeline <task>`. Both run the same rules (`payload/shared/tech-leader-core.md`).

The first time in a project, `/gdc-init` leaves its commands ready ([init](tools/init.md)), and `/gdc-devops`, its pipelines ([pipeline](tools/pipeline.md)).

## The pipeline

0. **Know the project.** The first time, or when creating one, the Tech Leader asks you three things together: what type it is, how it is structured and its context. They are saved in `CLAUDE.md` when you type `aprobar comandos`, and it does not ask again. Until then, the hook does not let `dev-coder` or `devops` start.
1. **Plan.** The Tech Leader extracts functional requirements and verifiable acceptance criteria, and writes a task list `T-001…` to `.gdc/plan.json`. One task = one commit. Each task gets:
   - `title` — already in commit format, `feat(api): add login`. Its type decides which agents run
   - `files` and `accept` (acceptance criteria)
   - `level` — how much model and effort it needs ([Configuration](configuration.md#power-per-task))
   - `sensitive: yes|no` — auth, crypto, secrets, external input parsing, deserialization, DB queries with user data, exposed network/file I/O
   - `surface` — `ui`, `api`, `both`, `none`
   - `deps` — tasks that must be committed first ([below](#working-as-a-team))
2. **Checkpoint.** More than 3 tasks, ambiguous requirements, or a public API / data schema change → it shows the plan (≤15 lines) and waits for your OK.
3. **Per task**, in order (different tasks move at the same time):

| Step | Agent | Runs when |
|---|---|---|
| a | `ui-designer` `propose` | `surface` ui/both and type `feat` (new screen or redesign). Its spec goes to dev-coder as `ui_spec`. |
| b | `dev-coder` | Always, except types `test` and `docs`. Goes to `devops` if the task is about pipelines, containers or debug and release commands. |
| c | `unit-tester` | Types `feat`/`fix`/`test` (the hook double-checks with `change-detect`). |
| d | `qa` | Only with `surface` ui/api/both and type `feat`/`fix`. |
| e | `ui-designer` `review` → `apply` | `surface` ui/both and project `a11y` ≠ `none`. Errors are fixed by `apply`. |
| f | [`verify.js`](tools/verify.md) (no agent) | Always. Build, related tests, related e2e/API specs, lint and security; the full unit suite on the last task. Prints the next step (`SIGUE`). Runs again after any fix. |
| g | `code-reviewer` | Code changes that are large or critical, once per task. |
| — | `debugger` | Any FAIL / PROD BUG / security finding. Max 2 cycles per task (debugger + ui-designer apply together), then escalates to you. |
| h | commit | [`commit.js`](tools/commit.md) refuses without valid evidence from `verify.js`. Small change → commits as the agent; large or critical → that task waits until you type `aprobar T-00N` and commits with your name ([Git policy](git-policy.md)). The task then leaves the plan. |

4. **Plan close** (once, last phase): [`sec-scan.js --close`](tools/sec-scan.md) and `code-reviewer` over the whole change; errors go to `debugger`; dependency vulnerabilities are listed for you to decide; found secrets are flagged to rotate; one `documenter` if anything user-visible or API changed; the plan file is deleted and anything pending for you is said in the chat.

## Working as a team

The Tech Leader looks for tasks that can go at the same time and hands each one to its own agent: several `dev-coder` at once is normal. Agents run in the background, and each time one finishes the Tech Leader launches whatever became ready, without waiting for the rest.

**Who decides what can go together.** The Tech Leader declares `deps` when a task uses something another one creates. [`plan.js`](tools/plan.md) works out the rest: two tasks go together only if neither depends on the other, they share no files, and neither changes dependencies. It shows the result when the plan is created:

```
TANDAS (hasta 3 a la vez): T-001 + T-002 → T-003 + T-004 → T-005
ESPERAN: T-003 (depende de T-001) · T-004 (comparte src/api.ts con T-002) · T-005 (cambia dependencias (package.json): va solo)
```

**Who can work at the same time.** Agents share one folder, so the hook only allows combinations that are safe:

| | |
|---|---|
| Several `dev-coder` (and `devops`, `ui-designer` in `apply`) | Yes, on tasks that can go together |
| Several `unit-tester`, plus one `qa` | Yes, once nobody is writing code. Two `qa` would collide on the app's port |
| `code-reviewer`, `ui-designer` in `propose`/`review` | With anyone, except on a task someone is working on |
| `debugger` | Alone: it edits and runs tests |
| `verify.js` | When nobody is writing. It checks the whole batch with a single build and says which task broke it |

- Each file belongs to one task. If an agent tries to write a file another open task is using, the hook stops it and the Tech Leader adds the missing dependency.
- A commit waiting for your OK does not stop the others: tasks that do not depend on it go on.
- A failure in one task does not hold the rest: the healthy ones are committed.
- `parallel_max` sets how many agents work at once (default 3; `1` = one at a time). More agents finish sooner but reach your plan's limits sooner too.

To see who is on what, type `estado`.

## Doing just enough

The crew is built to avoid extra work, and the hooks enforce it:

- No new unit tests without new or modified functions/methods ([`change-detect`](tools/change-detect.md)).
- Existing tests and the build run without an agent ([`verify`](tools/verify.md)).
- Test budget: 3 per symbol, max 10 unit tests per task; max 8 e2e/API tests. Counted per Edit/Write.
- `qa` is never invoked for `surface: none`.
- Agents receive a short brief, never the conversation history, and read only the changed ranges.
- Analysis tools report only findings in changed lines ([`diff-findings`](tools/diff-findings.md)).

## The plan: `.gdc/plan.json`

Written for Claude, not for people: one line per open task, handled only through [`plan.js`](tools/plan.md). A committed task is deleted (the history is in git) and the plan is deleted when it closes. To see it: `estado` in the chat, or `plan.js status`.

```json
{"id":"P-20261223-1","title":"OAuth login","base":"76404e9…","phase":1,"phases":2,"closed":["T-001"],
"tasks":[
{"id":"T-002","title":"feat(ui): add login button","status":"todo","phase":1,"files":["src/Login.tsx"],"accept":["click → /oauth"],"surface":"ui"}
]}
```

## Phases and new chats

- A phase is up to 4 tasks. A phase closes early when the hook warns that the Tech Leader's context passed 80k tokens (`GUARD_CTX_LIMIT`) or it launched 15 subagents in the conversation (`GUARD_PHASE_AGENTS`).
- When a phase closes it asks you to `/clear` and type `continuar`. When a chat opens, a hook tells it there is a plan in progress.
- Chat commands (Spanish, as the Tech Leader speaks it):
  - `continuar` — resume with what was in progress and whatever is ready; a half-done task makes `dev-coder` check the diff before editing.
  - `estado` — board: in progress, in review, ready, waiting, blocked. Nothing runs.
  - `retomar T-00N <info>` — reopen a blocked task with new info.
  - `aprobar T-00N` — approve a commit in review.
  - `aprobar comandos` — save the project commands proposed by [`init.js`](tools/init.md).
  - `aprobar reglas` — approve what a project rule or hook loosens ([rules](tools/rules.md)).
  - `autorizo <agent> <mode|model|zone> [T-00N]` — temporary permission, this session only ([Hooks](hooks.md#temporary-authorizations)).
  - `autorizo consola [command]` — lets the Tech Leader run it without asking ([console](hooks.md#tech-leader-console)).
  - With the skill: `/pipeline continuar`.

## Unattended runs

`gdc-run.js` runs each phase in a fresh Claude Code session. See [gdc-run](tools/gdc-run.md).

## What you get back

At most 10 lines: closed tasks, unit and e2e/API test status, accessibility, security (secret/SAST/SCA/CQ), secrets to rotate, docs, commits (made or suggested), escalations, and the phase line.
