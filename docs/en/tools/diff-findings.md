# diff-findings.js

**English** · [Español](../../es/tools/diff-findings.md) · [Tools](README.md)

Keeps only the findings that fall on added or modified lines, so agents see what the change introduced and not the existing technical debt.

```bash
<tool> | node ~/.claude/tools/diff-findings.js [options]
node ~/.claude/tools/diff-findings.js [options] --run <command> [args…]    # recommended for SAST/SCA/secrets
```

Examples:

```bash
node ~/.claude/tools/diff-findings.js --tag SAST --require-json --run ~/.claude/tools/bin/opengrep scan --config p/python --sarif --quiet src
ruff check --output-format concise src | node ~/.claude/tools/diff-findings.js --tag CQ
```

## Input (auto-detected)

- **SARIF**: opengrep, gitleaks, ESLint with the SARIF formatter, etc.
- **osv-scanner JSON**: vulnerabilities of packages added or changed in lockfiles/manifests of the diff.
- **Linter lines**: `path:line[:col]: message` (clang-tidy, cppcheck, ruff, eslint unix, biome, tsc…), MSBuild/dotnet `path(l,c): warning CA1234: …`, dart/flutter analyze (default and `--format=machine`).

## Options

| Option | Effect |
|---|---|
| `--base <ref>` | Compare against (default `HEAD`). Untracked files count as fully new |
| `--format <f>` | `auto`, `sarif`, `osv`, `lines` |
| `--tag <TAG>` | Prefix for each output line (`SAST`, `SECRET`, `SCA`, `CQ`, `A11Y`…) |
| `--max <n>` | Max findings printed (default 25) |
| `--all` | Do not filter by diff (debugging) |
| `--require-json` | Input must be SARIF or osv JSON; empty or non-JSON input exits 2 instead of "clean" |
| `--ok-exit <list>` | With `--run`: valid exit codes of the tool (default `0,1`) |
| `--clean-exit <list>` | With `--run`: codes meaning "nothing to check" (e.g. 128 for osv-scanner) |
| `--run …` | Everything after it is the command to run (no shell) |

Why `--run`: the script runs the tool and checks its exit code; if it failed (no network, rules not downloaded) it exits 2 instead of reporting clean. With a pipe that error is lost: osv-scanner without network prints empty JSON.

## Output and exit codes

One line per finding: `[TAG ]path:line [rule] message`, then a summary. Exit `0` nothing new, `1` new findings, `2` error (not a git repo, unreadable input, tool failed).
