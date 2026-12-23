# Gated Dev Crew

**English** · [Español](README.es.md)

**Gated Dev Crew** is a development team for [Claude Code](https://claude.com/claude-code): a **Tech Leader** that plans and delegates, plus specialized agents that implement, test (unit tests on one side, UI and API on the other), take care of design and accessibility, review security, fix and document. Small commits go out under the agent's name; large ones wait for your OK and carry yours.

The rules that matter are enforced in code, not only in prompts: hooks block git writes, keep each agent inside its own files, stop agents from writing tests when no function changed, and cap how many tests they add. Analysis tools report only what the change introduced.

## The crew

| Agent | Role |
|---|---|
| [`tech-leader`](docs/en/agents/tech-leader.md) | Orchestrator. Plans, splits work into tasks and phases, delegates, keeps the plan in `.gdc/plan.json`. Never writes code. |
| [`dev-coder`](docs/en/agents/dev-coder.md) | Implements one task; formats and lints its own lines. |
| [`unit-tester`](docs/en/agents/unit-tester.md) | Unit tests, only for new or modified functions/methods, with a budget per symbol. |
| [`qa`](docs/en/agents/qa.md) | UI tests with Playwright (axe accessibility scan, keyboard) and API tests. Only when the task changes visible UI or API. |
| [`ui-designer`](docs/en/agents/ui-designer.md) | Design criteria and accessibility (WCAG 2.2): proposes screens, reviews UI, fixes UI files. |
| [`debugger`](docs/en/agents/debugger.md) | Minimal root-cause fix, verified by itself. Never touches tests. |
| [`sec-review`](docs/en/agents/sec-review.md) | SAST, secrets, dependency vulnerabilities and lint, filtered to the diff. Read-only. |
| [`documenter`](docs/en/agents/documenter.md) | Updates docs once, at the end of the plan. |

Plus the `/pipeline` skill (the current session acts as Tech Leader), the [`guard.js`](docs/en/hooks.md) hooks, and Node tools with no dependencies: [`ensure-tools`](docs/en/tools/ensure-tools.md), [`diff-findings`](docs/en/tools/diff-findings.md), [`change-detect`](docs/en/tools/change-detect.md), [`test-budget`](docs/en/tools/test-budget.md), [`changed-coverage`](docs/en/tools/changed-coverage.md), [`plan`](docs/en/tools/plan.md), [`commit`](docs/en/tools/commit.md), [`git-hooks`](docs/en/tools/git-hooks.md), [`gdc-run`](docs/en/tools/gdc-run.md) and [`usage-report`](docs/en/tools/usage-report.md).

## How a task flows

```
plan ─► (ui-designer propose) ─► dev-coder ─► unit-tester ─► qa ─► (ui-designer review/apply) ─► sec-review ─► done
                                                   │           │                                    │
                                                   └───────────┴──────► debugger (max 2 cycles) ◄───┘
```

- `unit-tester` writes tests only when `change-detect` sees new or modified functions; otherwise it just runs the existing ones.
- `qa` runs only when the task changes UI or API (`surface: ui|api|both`).
- `ui-designer` runs only when the task touches UI.
- At the end: one security review over the whole change and one documentation pass.
- Commits: one per task, in Conventional Commits. Small ones go out as the agent; large or critical ones stop until you type `aprobar T-00N` and are made with your name. Pushing is always yours. See [Git policy](docs/en/git-policy.md).
- Agents can ask for a stronger model, and you can lift a limit for the current session (`autorizo unit-tester write+run T-003`). See [Hooks](docs/en/hooks.md#temporary-authorizations).

Details: [Workflow](docs/en/workflow.md).

## Requirements

- [Claude Code](https://claude.com/claude-code)
- Node.js 16+ (installer, hooks and tools). Node 18+ to run this repo's tests.

## Install

```bash
git clone https://github.com/<your-user>/gated-dev-crew.git
cd gated-dev-crew
node install.js --dry-run   # optional: preview the changes
node install.js
node ~/.claude/tools/ensure-tools.js   # Opengrep, osv-scanner, gitleaks
```

To update: `node install.js --update`. To verify: `node install.js --check`. Same on Windows, Linux and macOS, without `sudo`.

Restart Claude Code. In each project:

1. Copy a template from `~/.claude/tools/templates/` into the project's `CLAUDE.md` (commands, `a11y`, `commit_policy`…).
2. Optional, recommended: `node ~/.claude/tools/git-hooks.js install` so git itself rejects commits and pushes made from Claude Code.

Then run `claude --agent tech-leader` (CLI), or `/pipeline <task>` in Desktop or any session.

Installer options and what it changes: [Installation](docs/en/installation.md).

## Documentation

| | |
|---|---|
| [Installation](docs/en/installation.md) | Options, what gets installed, backups, uninstall |
| [Workflow](docs/en/workflow.md) | Pipeline, plan and phases, `continuar`/`estado`/`retomar`, unattended runs |
| [Configuration](docs/en/configuration.md) | Project commands and keys, environment variables, permissions, models |
| [Git policy](docs/en/git-policy.md) | `gated` vs `human-only`, approvals, commit format, the three protection layers |
| [Hooks](docs/en/hooks.md) | What `guard.js` enforces and how |
| [Agents](docs/en/agents/README.md) | One page per agent: modes, inputs, outputs, limits |
| [Tools](docs/en/tools/README.md) | One page per tool, plus the project templates |
| [Harness](docs/en/harness.md) | Code-driven orchestrator (alternative to the Tech Leader) |
| [Contributing](docs/en/contributing.md) | Repo layout, conventions, tests, how to add an agent or a tool |

## Notes

- Agent prompts are in English; plans and user-facing messages are in Rioplatense Spanish. The output style is "caveman" (compressed). The [caveman](https://github.com/JuliusBrussee/caveman) plugin is **optional**.
- To customize, edit `payload/` and reinstall. Never edit the installed copies in `~/.claude/`.

## License

MIT
