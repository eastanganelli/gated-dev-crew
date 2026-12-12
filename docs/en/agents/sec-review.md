# sec-review

**English** · [Español](../../es/agents/sec-review.md) · [Agents](README.md)

Runs deterministic tools over the change and reports only findings the change introduced. Never fixes anything.

- **Runs**: per task when `sensitive: yes` (Sonnet / medium), and once at plan close over all `changed` (Haiku / low).
- **Input**: `changed`, `manifests_changed`, `sensitive`, optional `sast_cmd`, `sca_cmd`, `secrets_cmd`, `lint_cmd`.
- **Tools**: `Read`, `Grep`, `Glob`, `Bash`. Does not load `CLAUDE.md`. Max 12 turns.

## Checks

| Tag | Tool (default) | When |
|---|---|---|
| `SAST` | Opengrep, `--config auto`, SARIF | Always |
| `SECRET` | gitleaks `dir .`, redacted | Always |
| `SCA` | osv-scanner `scan source -r .` | Only if `manifests_changed: yes` |
| `CQ` | `lint_cmd` | If given |
| `REVIEW` | Reading the changed ranges: missing authorization, trusting client input, fail-open errors, crypto misuse, secrets in logs (max 5) | Only if `sensitive: yes` |

Every tool runs through [`diff-findings`](../tools/diff-findings.md) (`--run` for SAST/SECRET/SCA, so a failing tool is reported as `SKIPPED`, never as clean). A missing binary → `ensure-tools.js <tool>` once, else `SKIPPED`.

## Limits

- Never edits files, never runs the project's build, tests or app. Read-only git.
- Max 15 finding lines (SECRET > SAST > SCA > REVIEW > CQ), then `+N more`.

## Routing of findings

SECRET, SAST, REVIEW and CQ errors → `debugger`. SCA → listed for you (package, version, `fix:`). CQ warnings → listed for you. Secrets → `ROTATE` reminder.
