# Gated Dev Crew

**English** · [Español](README.es.md)

**Gated Dev Crew** is a development team for [Claude Code](https://claude.com/claude-code): a **Tech Leader** that plans and delegates, plus specialized agents that implement, test (unit tests on one side, UI and API on the other), take care of design and accessibility, review, fix and document. Several work at the same time, and the project can be in any language. Small commits go out under the agent's name; large ones wait for your OK and carry yours.

The rules that matter are enforced in code, not only in prompts: hooks block git writes, keep each agent inside its own files, stop agents from writing tests when no function changed, and cap how many tests they add. Nothing is committed until the build and tests have really passed on that exact content. Analysis tools report only what the change introduced.

## The crew

| Agent | Role |
|---|---|
| [`tech-leader`](docs/en/agents/tech-leader.md) | Orchestrator. Plans, splits work into tasks and phases, delegates, keeps the plan in `.gdc/plan.json`. Never writes code. |
| [`dev-coder`](docs/en/agents/dev-coder.md) | Implements one task; formats and lints its own lines. |
| [`unit-tester`](docs/en/agents/unit-tester.md) | Unit tests, only for new or modified functions/methods, with a budget per symbol. |
| [`qa`](docs/en/agents/qa.md) | UI tests with Playwright (axe accessibility scan, keyboard) and API tests. Only when the task changes visible UI or API. |
| [`ui-designer`](docs/en/agents/ui-designer.md) | Design criteria and accessibility (WCAG 2.2): proposes screens, reviews UI, fixes UI files. |
| [`debugger`](docs/en/agents/debugger.md) | Minimal root-cause fix, verified by itself. Never touches tests. |
| [`code-reviewer`](docs/en/agents/code-reviewer.md) | Reads the logic of large or critical changes, once they pass the tests. Reports only confirmed bugs. Read-only. |
| [`documenter`](docs/en/agents/documenter.md) | Updates docs once, at the end of the plan. |
| [`devops`](docs/en/agents/devops.md) | Shortcuts such as `npm run compile` in any language, local pipeline (builds in a Linux container and returns the binary), debug and release, containers, and GitHub, GitLab and Azure pipelines that also run on your machine. Never publishes or deploys. |

Plus four skills, `/pipeline` (the current session acts as Tech Leader), [`/gdc-init`](docs/en/tools/init.md) (prepares a project in any language), [`/gdc-devops`](docs/en/agents/devops.md) (its pipelines and containers) and [`/gdc-rules`](docs/en/tools/rules.md) (what each agent may do in this project), the [`guard.js`](docs/en/hooks.md) hooks, and Node tools with no dependencies: [`init`](docs/en/tools/init.md), [`pipeline`](docs/en/tools/pipeline.md), [`rules`](docs/en/tools/rules.md), [`ensure-tools`](docs/en/tools/ensure-tools.md), [`diff-findings`](docs/en/tools/diff-findings.md), [`change-detect`](docs/en/tools/change-detect.md), [`test-budget`](docs/en/tools/test-budget.md), [`changed-coverage`](docs/en/tools/changed-coverage.md), [`plan`](docs/en/tools/plan.md), [`verify`](docs/en/tools/verify.md), [`sec-scan`](docs/en/tools/sec-scan.md), [`commit`](docs/en/tools/commit.md), [`git-hooks`](docs/en/tools/git-hooks.md), [`gdc-run`](docs/en/tools/gdc-run.md) and [`usage-report`](docs/en/tools/usage-report.md).

## How a task flows

```
plan ─► (ui-designer propose) ─► dev-coder ─► unit-tester ─► qa ─► (ui-designer review/apply) ─► verify.js ─► (code-reviewer) ─► commit
                                                   │           │                                    │              │
                                                   └───────────┴──────► debugger (max 2 cycles) ◄───┴──────────────┘
```

- Independent tasks go at the same time: several `dev-coder` work in parallel, each on its own files ([team work](docs/en/workflow.md#working-as-a-team)).
- `unit-tester` runs only when `change-detect` sees new or modified functions.
- `qa` runs only when the task adds or changes UI or API behavior (`surface: ui|api|both`).
- [`verify.js`](docs/en/tools/verify.md) runs the build and the existing tests of every task as plain processes, with no agent. Without its evidence, `commit.js` refuses.
- Pipelines, containers and debug or release commands go to `devops` instead of `dev-coder`.
- `ui-designer` runs only when the task touches UI.
- Security needs no agent: [`sec-scan.js`](docs/en/tools/sec-scan.md) looks for secrets before every commit, and for unsafe code and vulnerable dependencies when it applies.
- At the end: one scan and one `code-reviewer` pass over the whole change, and one documentation pass.
- A project can restrict or extend what each agent does, and it takes priority over the global setup ([rules](docs/en/tools/rules.md)).
- Commits: one per task, in Conventional Commits. Small ones go out as the agent; large or critical ones stop until you type `aprobar T-00N` and are made with your name. Pushing is always yours. See [Git policy](docs/en/git-policy.md).
- Agents can ask for a stronger model, and you can lift a limit for the current session (`autorizo unit-tester write+run T-003`). See [Hooks](docs/en/hooks.md#temporary-authorizations).

Details: [Workflow](docs/en/workflow.md).

## Requirements

- [Claude Code](https://claude.com/claude-code)
- Node.js 16+ (installer, hooks and tools). Node 20+ to run this repo's tests and the benchmark.

## Install

```bash
git clone https://github.com/<your-user>/gated-dev-crew.git
cd gated-dev-crew
node install.js --dry-run   # optional: preview the changes
node install.js
node ~/.claude/tools/ensure-tools.js   # Opengrep, osv-scanner, gitleaks, actionlint
```

To update: `node install.js --update`. To verify: `node install.js --check`. Same on Windows, Linux and macOS, without `sudo`.

Restart Claude Code. In each project:

1. Type `/gdc-init`. It asks what the project is (type, structure, context), detects the language, tests the build and test commands and saves them in the project's `CLAUDE.md` when you type `aprobar comandos`. If the app has no UI or API tests, it can prepare them. Details: [init](docs/en/tools/init.md).
2. If it has no CI, `/gdc-devops`: builds the pipeline for your platform and tests it in a container on your machine. Details: [pipeline](docs/en/tools/pipeline.md).
3. Optional, recommended: `node ~/.claude/tools/git-hooks.js install` so git itself rejects commits and pushes made from Claude Code.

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
| [Contributing](docs/en/contributing.md) | Repo layout, conventions, tests, how to add an agent or a tool |
| [Benchmark](docs/en/benchmark.md) | Quality, cost and time of the crew on fixed tasks |
| [Changelog](docs/en/changelog.md) | What changed in each version and how to upgrade |

## Notes

- Agent prompts are in English; plans and user-facing messages are in Rioplatense Spanish. The output style is "caveman" (compressed). The [caveman](https://github.com/JuliusBrussee/caveman) plugin is **optional**.
- To customize, edit `payload/` and reinstall. Never edit the installed copies in `~/.claude/`.

## License

MIT
