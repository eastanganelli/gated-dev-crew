# tech-leader

**English** · [Español](../../es/agents/tech-leader.md) · [Agents](README.md)

The orchestrator. It plans, extracts requirements, splits work into tasks and phases, delegates, applies the order gates and keeps the plan in `.gdc/plan.json` so work can be paused and resumed across chats. It never writes code, tests, docs or fixes.

- **Start**: `claude --agent tech-leader`, or `/pipeline <task>` (the skill makes the current session act as Tech Leader with the same rules).
- **Tools**: `Agent` (only the eight crew agents), `Read`, `Grep`, `Glob`, `Write` (only `.gdc/plan.json`, enforced), `Bash` (only read-only git, `plan.js`, `verify.js`, `sec-scan.js`, `init.js`, `pipeline.js`, `rules.js` and `commit.js`, enforced).
- **Model**: `claude-sonnet-5-6`, effort medium, 1 h prompt cache (the main thread waits while subagents run).
- **Rules**: `payload/shared/tech-leader-core.md`, embedded at install time into `tech-leader.md` and the `/pipeline` skill.

## What it asks first

What type of project it is, how it is structured and its context ([workflow](../workflow.md#the-pipeline)). It may suggest what it seems to be, but it never assumes it.

## What it decides

- Per task: `files`, `accept`, `sensitive`, `level`, the `title` (its commit type) and `surface` (`ui`, `api`, `both`, `none`). `deps` says which tasks must wait for others. These drive which agents run and in which mode. See [Workflow](../workflow.md).
- Model and effort per call, by task `level` ([table](../configuration.md#power-per-task)). It also handles `REQUEST: power` (relaunches once with more) and `REQUEST: mode` (asks you, never decides).
- Phases of up to 4 tasks; closes a phase early on the hook's `CONTEXTO:` warning.

## Hard rules (selection)

- Everything that can go at the same time is launched at the same time ([team work](../workflow.md#working-as-a-team)). It waits only when nothing is ready.
- `BLOCKED`/`ESCALATE` → fix the brief and retry once; a second failure escalates to you. A flow block from the hook (`BLOQUEADO (flujo)`) is corrected as the message says and does not count as a retry.
- Trusts subagent reports and never re-reads touched files, except on build and tests: only [`verify.js`](../tools/verify.md) counts.
- Commands and project keys come from the project's `CLAUDE.md`; it never invents them. If they are missing, it detects them with [`init.js`](../tools/init.md) and you approve them.
- Unattended mode (message says "desatendido"): never asks; anything for you is stored with `plan.js human` and printed at the end.
- Git per [Git policy](../git-policy.md).

## Brief

```
task_id: T-001
goal: <one line>
files: [src/x.py]              # editable by dev-coder/debugger
changed: [src/x.py:40-72]      # for testers/reviewers: copied from DONE/FIXED
level: hard|max                # only when it applies
mode: write+run|run            # unit-tester, qa
mode: propose|review|apply     # ui-designer
surface: ui|api|both           # qa, ui-designer
targets: [github, container]   # devops
a11y / platform / design_tokens / ui_spec / findings
sensitive: yes|no  ·  base: <sha>
constraints: [...]  ·  acceptance: [...]
build_cmd / test_cmd / cov_cmd / e2e_cmd / api_test_cmd / a11y_cmd / base_url / fmt_cmd / lint_cmd
cwd: api                       # test_cmd[api]…
context: <max 5 lines, never history>
```

## Output to you

At most 10 lines: closed tasks, tests (unit / e2e-API), accessibility, security, secrets to rotate, docs, commits (made or suggested), escalations, phase line.
