# Tools

**English** · [Español](../../es/tools/README.md) · [Docs index](../README.md)

All tools live in `~/.claude/tools/` after installing. They are Node scripts with **no npm dependencies** (only `node:` built-ins), work on Windows, macOS and Linux, print short output (counts and `path:line`, never raw logs) and use clear exit codes.

| Tool | Purpose | Used by |
|---|---|---|
| [`ensure-tools.js`](ensure-tools.md) | Installs/updates Opengrep, osv-scanner and gitleaks from official GitHub releases | You, `sec-review` |
| [`diff-findings.js`](diff-findings.md) | Keeps only findings on added/changed lines (SARIF, osv-scanner JSON, linter lines) | `dev-coder`, `sec-review`, `debugger`, `ui-designer` |
| [`change-detect.js`](change-detect.md) | New and modified functions/methods in the diff; whether tests are needed; test budget; surface | `guard.js`, `unit-tester`, you |
| [`test-budget.js`](test-budget.md) | Test cases added in the diff vs the budget | You, CI |
| [`changed-coverage.js`](changed-coverage.md) | Changed lines that no test executes | `unit-tester` |
| [`git-hooks.js`](git-hooks.md) | Project `pre-commit`/`pre-push` that reject commits and pushes from Claude Code | You |
| [`gdc-run.js`](gdc-run.md) | Runs a plan phase by phase, each in a fresh Claude Code session | You |
| [`usage-report.js`](usage-report.md) | Tokens and estimated cost per agent and model | You |
| [Templates](templates.md) | Project `CLAUDE.md` per stack | You |

Shared code lives in `tools/lib/`: `project.js` (project config, globs, diff), `changes.js` (symbols and test counting), `git-policy.js` (command analysis), `coverage.js` (coverage readers). `guard.js` uses the same library.

Every script prints its usage with `--help`.
