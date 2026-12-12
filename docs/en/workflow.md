# Workflow

**English** · [Español](../es/workflow.md) · [Docs index](README.md)

## Starting

```bash
claude --agent tech-leader      # CLI: a session with the orchestrator
```

In Desktop or any session: `/pipeline <task>`. Both run the same rules (`payload/shared/tech-leader-core.md`).

## The pipeline

1. **Plan.** The Tech Leader extracts functional requirements and verifiable acceptance criteria, and writes a task list `T-001…` to `.gdc/plan.md`. Each task gets:
   - `files` and `acceptance`
   - `sensitive: yes|no` — auth, crypto, secrets, external input parsing, deserialization, DB queries with user data, exposed network/file I/O
   - `change` — `new-fn`, `behavior`, `fix`, `refactor`, `config`, `style`, `docs`
   - `surface` — `ui`, `api`, `both`, `none`
2. **Checkpoint.** More than 3 tasks, ambiguous requirements, or a public API / data schema change → it shows the plan (≤15 lines) and waits for your OK.
3. **Per task**, in order:

| Step | Agent | Runs when |
|---|---|---|
| a | `ui-designer` `propose` | `surface` ui/both and `change` new-fn/behavior (new screen or redesign). Its spec goes to dev-coder as `ui_spec`. |
| b | `dev-coder` | Always. |
| c | `unit-tester` | `write+run` for new-fn/behavior/fix (the hook double-checks with `change-detect`); `run` on Haiku for refactor/config; skipped for style/docs. |
| d | `qa` | Only with `surface` ui/api/both. `write+run` if that surface changed behavior, else `run` on Haiku. |
| e | `ui-designer` `review` → `apply` | `surface` ui/both and project `a11y` ≠ `none`. Errors are fixed by `apply`, then `qa` re-runs. |
| f | `sec-review` | `sensitive: yes`. |
| — | `debugger` | Any FAIL / PROD BUG / security finding. Max 2 cycles per task (debugger + ui-designer apply together), then escalates to you. |
| g | close | `done` + `changed` (code and tests). Commit line for you, or a commit by the orchestrator with `agent-as-dev` ([Git policy](git-policy.md)). |

4. **Plan close** (once, last phase): `sec-review` over all `changed` (SCA only if manifests changed); errors go to `debugger`; dependency vulnerabilities are listed for you to decide; found secrets are flagged to rotate; one `documenter` if anything user-visible or API changed; the plan is archived to `.gdc/archive/<id>.md`.

## Doing just enough

The crew is built to avoid extra work, and the hooks enforce it:

- No new unit tests without new or modified functions/methods ([`change-detect`](tools/change-detect.md)).
- Test budget: 3 per symbol, max 10 unit tests per task; max 8 e2e/API tests. Counted per Edit/Write.
- `qa` is never invoked for `surface: none`.
- Agents receive a short brief, never the conversation history, and read only the changed ranges.
- Analysis tools report only findings in changed lines ([`diff-findings`](tools/diff-findings.md)).

## The plan: `.gdc/plan.md`

```markdown
# Plan P-20261212-1: <title>
estado: en-curso            # en-curso | esperando-ok | bloqueado | completo
fase: 1/2
objetivo: <1–2 lines>

## Tasks
| id | fase | estado | goal | files | changed | change | surface | api | sens | notas |
|---|---|---|---|---|---|---|---|---|---|---|
| T-001 | 1 | pending | … | src/a.ts | | new-fn | api | | no | |

## Decisiones
## Para el humano          # SCA, secrets to rotate, escalations, suggested commits
## Traspaso                # ≤10 lines handover for the next phase
```

Task states: `pending`, `in-progress`, `done`, `blocked`, `escalated`, `skipped`. `blocked`/`escalated` tasks are never retried automatically.

To keep plans out of git, add `.gdc/` to the project's `.gitignore`.

## Phases and new chats

- A phase is up to 4 tasks. A phase closes early when the hook warns that the Tech Leader's context passed 80k tokens (`GUARD_CTX_LIMIT`) or it launched 15 subagents in the conversation (`GUARD_PHASE_AGENTS`).
- When a phase closes it asks you to `/clear` and type `continuar`. When a chat opens, a hook tells it there is a plan in progress.
- Chat commands (Spanish, as the Tech Leader speaks it):
  - `continuar` — resume from the first open task; a half-done task makes `dev-coder` check the diff before editing.
  - `estado` — summary, nothing runs.
  - `retomar T-00N <info>` — reopen a blocked/escalated task with new info.
  - With the skill: `/pipeline continuar`.

## Unattended runs

`gdc-run.js` runs each phase in a fresh Claude Code session. See [gdc-run](tools/gdc-run.md). For a code-driven orchestrator see [Harness](harness.md).

## What you get back

At most 10 lines: closed tasks, unit and e2e/API test status, accessibility, security (secret/SAST/SCA/CQ), secrets to rotate, docs, commits (made or suggested), escalations, and the phase line.
