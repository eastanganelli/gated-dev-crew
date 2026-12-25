# Tools

**English** · [Español](../../es/tools/README.md) · [Docs index](../README.md)

All tools live in `~/.claude/tools/` after installing. They are Node scripts with **no npm dependencies** (only `node:` built-ins), work on Windows, macOS and Linux, print short output (counts and `path:line`, never raw logs) and use clear exit codes.

| Tool | Purpose | Used by |
|---|---|---|
| [`init.js`](init.md) | Detects, tests and proposes the project's commands, in any language; prepares UI and API tests | You, `tech-leader`, `/gdc-init` |
| [`pipeline.js`](pipeline.md) | Generates, checks and runs in a container the pipelines: local (returns the binary), GitHub, GitLab and Azure | `devops`, `tech-leader`, `verify.js`, you |
| [`rules.js`](rules.md) | Rules per agent: global ones, and the project's, which take priority | You, `tech-leader`, `/gdc-rules` |
| [`ensure-tools.js`](ensure-tools.md) | Installs/updates Opengrep, osv-scanner, gitleaks and actionlint from official GitHub releases | You, `sec-scan.js` |
| [`diff-findings.js`](diff-findings.md) | Keeps only findings on added/changed lines (SARIF, osv-scanner JSON, linter lines) | `dev-coder`, `debugger`, `ui-designer`, `verify.js`, `sec-scan.js` |
| [`change-detect.js`](change-detect.md) | New and modified functions/methods in the diff; whether tests are needed; test budget; surface | `guard.js`, `unit-tester`, you |
| [`test-budget.js`](test-budget.md) | Test cases added in the diff vs the budget | You, CI |
| [`changed-coverage.js`](changed-coverage.md) | Changed lines that no test executes | `unit-tester` |
| [`plan.js`](plan.md) | Reads and updates the plan without loading the whole file | `tech-leader`, you |
| [`verify.js`](verify.md) | Runs a task's build, related tests, lint and security checks without an agent; leaves the evidence `commit.js` requires | `tech-leader`, you |
| [`sec-scan.js`](sec-scan.md) | Unsafe code, secrets and vulnerable dependencies introduced by a change, without an agent | `tech-leader`, `debugger`, you |
| [`commit.js`](commit.md) | Commits one task: small as the agent, large with your OK and your name | `tech-leader`, you |
| [`git-hooks.js`](git-hooks.md) | Project `pre-commit`/`commit-msg`/`pre-push`: commits only through `commit.js`, valid messages, no pushes from Claude Code | You |
| [`gdc-run.js`](gdc-run.md) | Runs a plan phase by phase, each in a fresh Claude Code session | You |
| [`usage-report.js`](usage-report.md) | Tokens and estimated cost per agent and model | You |
| [Templates](templates.md) | Project `CLAUDE.md` per stack | You |

Shared code lives in `tools/lib/`: `project.js` (project config, globs, diff), `changes.js` (symbols and test counting), `plan.js`, `verify.js`, `commit.js`, `commit-msg.js`, `git-policy.js` (command analysis), `scan.js` (security tools), `proc.js` (processes with a time limit), `coverage.js` (coverage readers), `detect.js` (languages), `ops.js` (dependencies, debug, release and image per language), `setup.js` (command proposal), `runner.js` (shortcuts), `pipeline.js` (CI) and `rules.js` (global and project rules). `guard.js` uses the same library.

Every script prints its usage with `--help`.
